import { describe, it, expect } from 'vitest';
import { en } from '../i18n/en';
import { gu } from '../i18n/gu';
import { hi } from '../i18n/hi';
import { translate } from '../i18n';
import { receiptLines, ascii, columns } from '../printing/receipt';
import { buildReceipt, EscPos } from '../printing/escpos';
import { toCsv, toJson, reportFileName } from '../exports';
import { cartTotal, validExtra } from '../pages/OrderEntry';
import { nextTableLabel, rotPt, unrotPt } from '../components/FloorPlan';
import { presetRange, inr, addDays } from '../utils/format';
import { summarize, bizNow, checkShifts, nextShift, oldShiftTimes, shiftOf, soldOn, daySummary, applyToDay } from '../../../functions/src/orders';
import { istRange } from '../../../functions/src/time';
import { priceFor, keysToFree, keysToMerge, slotKey, slotsAt, type Order, type Settings, type TableBusy } from '../types';

const order: Order = {
  id: 'abc', billNo: '261115-007', date: '2026-11-15', time: '13:05:09', waiterId: 'ramesh', waiterName: 'Ramesh',
  tableId: 't1', tableLabel: 'T1', status: 'billed', createdAt: '', total: 285, priceCategory: 'nonac',
  items: [
    { menuItemId: 'thali-full', name: 'Gujarati Thali – Full', type: 'fixed', isThali: true, quantity: 2, unitPrice: 130, amount: 260, description: '' },
    { menuItemId: 'extra', name: 'Extra', type: 'custom', isThali: false, quantity: 1, unitPrice: 25, amount: 25, description: '=cmd|"calc"' },
  ],
};
const settings: Settings = { hotelName: 'Shree Ram Bharose Hindu Hotel', address: 'Highway, Gujarat', phone: '98xxxxxx', gstin: '', footer: 'Thank you! Please visit again.', paperWidth: 58 };

describe('i18n', () => {
  const keys = Object.keys(en) as (keyof typeof en)[];
  it.each([['gu', gu], ['hi', hi]] as const)('%s has every key, non-empty, same placeholders', (_l, dict) => {
    for (const k of keys) {
      expect(dict[k], k).toBeTruthy();
      const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
      expect(ph(dict[k]), k).toBe(ph(en[k]));
    }
    expect(Object.keys(dict).sort()).toEqual([...keys].sort());
  });
  it('gu/hi strings are in their own scripts', () => {
    expect(gu['nav.tables']).toMatch(/[઀-૿]/);
    expect(hi['nav.tables']).toMatch(/[ऀ-ॿ]/);
  });
  it('interpolates', () => expect(translate('en', 'order.saved', { bill: '001' })).toBe('Order saved. Bill No. 001'));
});

describe('receipt', () => {
  it('fits the paper width and is printable ASCII (always English)', () => {
    for (const w of [58, 80] as const) for (const o of [order, { ...order, waiterName: 'Waiter With A Very Long Display Name 123', tableLabel: 'TERRACE-12', priceCategory: 'ac' as const }]) {
      const lines = receiptLines(o, { ...settings, paperWidth: w });
      for (const l of lines) {
        expect(l.text.length).toBeLessThanOrEqual(columns(w));
        expect(l.text).toMatch(/^[ -~]*$/);
      }
      const text = lines.map((l) => l.text).join('\n');
      expect(text).toContain('2 x Gujarati Thali - Full');
      expect(text).toMatch(/TOTAL\s+Rs\.285/);
      expect(text).toContain('Order No: 261115-007');
      expect(text.replace(/\n/g, ' ')).toContain(`Order by: ${o.waiterName}`); // who made the order
      if (o.priceCategory) expect(text).toMatch(/Hall: (Non-)?AC Hall/);
      expect(text).not.toMatch(/Qty x Rate|Item\s+Amount/); // no column header row
      expect(text).not.toContain('Ph:');
    }
  });
  it('hotel name only, large; items in tall print', () => {
    const lines = receiptLines(order, { ...settings, address: 'Highway' });
    expect(lines[0]).toMatchObject({ text: 'SHREE RAM BHAROSE HINDU HOTEL', tall: true, bold: true, align: 'center' });
    expect(lines.map((l) => l.text).join()).not.toContain('Highway');
    expect(lines.find((l) => l.text.includes('Gujarati Thali'))?.tall).toBe(true);
  });
  it('admin print sizes: normal / tall / large; large lines fit half the width', () => {
    for (const w of [58, 80] as const) for (const lvl of [1, 2, 3] as const) {
      const lines = receiptLines(order, { ...settings, paperWidth: w, printFont: { name: lvl, order: lvl, items: lvl, total: lvl, payment: lvl } });
      for (const l of lines) expect(l.text.length).toBeLessThanOrEqual(l.big ? columns(w) / 2 : columns(w));
      const item = lines.find((l) => l.text.includes('Gujarati'))!;
      expect([!!item.tall, !!item.big]).toEqual([lvl === 2, lvl === 3]);
      expect(lines.find((l) => l.text.startsWith('TOTAL'))?.big ?? false).toBe(lvl === 3);
    }
    // bad saved values fall back to the default (tall)
    expect(receiptLines(order, { ...settings, printFont: { name: 9, order: 0 } as never })[0]).toMatchObject({ tall: true });
  });
  it('discount, guest, payment, copy and print number are printed', () => {
    const text = (o: Order, copy?: 'desk' | 'customer') => receiptLines(o, settings, copy).map((l) => l.text).join('\n');
    const d = text({ ...order, subtotal: 285, discount: 35, total: 250, payment: 'cash' }, 'customer');
    expect(d).toMatch(/Discount\s+-Rs\.35/); expect(d).toMatch(/TOTAL\s+Rs\.250/); expect(d).toContain('Paid: CASH'); expect(d).toContain('CUSTOMER COPY');
    const g = text({ ...order, subtotal: 285, total: 0, guest: true }, 'desk');
    expect(g).toContain('*** GUEST BILL ***'); expect(g).toMatch(/TOTAL\s+Rs\.0/); expect(g).toContain('DESK COPY');
    expect(text({ ...order, printCount: 2 }, 'desk')).toContain('Print #3');
  });
  it('guest name is printed on a guest bill', () => {
    const txt = receiptLines({ ...order, guest: true, guestName: 'Sharma ji', total: 0, subtotal: 285 }, settings).map((l) => l.text).join('\n');
    expect(txt).toContain('Guest: Sharma ji');
  });
  it('rotating the plan view and tapping back always lands on the saved block', () => {
    for (const r of [0, 1, 2, 3] as const) for (let x = 0; x < 7; x++) for (let y = 0; y < 5; y++) {
      const [dx, dy] = rotPt(x, y, 7, 5, r);
      expect(unrotPt(dx, dy, 7, 5, r)).toEqual([x, y]);
      expect(dx).toBeLessThan(r % 2 ? 5 : 7); expect(dy).toBeLessThan(r % 2 ? 7 : 5);
    }
  });
  it('table numbers are T1, T2, … unique across halls', () => {
    expect(nextTableLabel([])).toBe('T1');
    expect(nextTableLabel(['T1', 't2', 'T4'])).toBe('T3');
  });
  it('marks provisional bills', () => {
    expect(receiptLines({ ...order, billNo: 'PROVISIONAL' }, settings).map((l) => l.text).join()).toContain('PROVISIONAL - NOT SAVED');
  });
  it('ascii replaces rupee and dashes', () => expect(ascii('₹ – ગુ')).toBe('Rs. - '));
});

describe('ESC/POS', () => {
  it('starts with init, ends with cut, encodes text', () => {
    const b = buildReceipt([{ text: 'HI', bold: true, align: 'center' }]);
    expect([...b.slice(0, 2)]).toEqual([0x1b, 0x40]);
    expect([...b.slice(-4)]).toEqual([0x1d, 0x56, 0x42, 0x00]);
    expect(String.fromCharCode(...b)).toContain('HI\n');
  });
  it('tall lines use double height (GS ! 1); an empty slip is refused', () => {
    expect([...new EscPos().size('tall').encode()]).toEqual([0x1d, 0x21, 0x01]);
    expect(() => buildReceipt([{ text: '   ' }])).toThrow();
  });
});

describe('exports', () => {
  it('CSV: one row per item, quoted, formula-injection safe, BOM for Excel', () => {
    const csv = toCsv([order]);
    expect(csv.startsWith('﻿')).toBe(true);
    const rows = csv.slice(1).split('\r\n');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain('Order ID,Bill No,Date,Shift,Time,Waiter,Item');
    expect(rows[2]).toContain(`"'=cmd|""calc"""`);
  });
  it('JSON matches the backup shape', () => {
    const j = JSON.parse(toJson([order], '2026-11-15', '2026-11-15'));
    expect(j).toMatchObject({ hotel: 'Shree Ram Bharose Hindu Hotel', fromDate: '2026-11-15', toDate: '2026-11-15' });
    expect(j.transactions[0]).toMatchObject({ orderId: 'abc', totalAmount: 285 });
    expect(j.transactions[0]).toMatchObject({ hall: 'Non-AC Hall', parcel: false });
    expect(j.transactions[0].items[0]).toEqual({ menuItemId: 'thali-full', name: 'Gujarati Thali – Full', quantity: 2, price: 130, amount: 260, description: '' });
  });
  it('meaningful file names', () => {
    expect(reportFileName('Report', '2026-11-15', '2026-11-15', 'pdf')).toBe('Shree_Ram_Bharose_Hotel_Report_2026-11-15.pdf');
    expect(reportFileName('Report', '2026-11-01', '2026-11-15', 'csv')).toBe('Shree_Ram_Bharose_Hotel_Report_2026-11-01_to_2026-11-15.csv');
  });
});

describe('order entry math & filters', () => {
  it('cart total in paise', () => {
    expect(cartTotal([
      { key: 'a', menuItemId: 'x', name: 'x', type: 'fixed', isThali: true, quantity: 3, unitPrice: 0.1 },
      { key: 'b', menuItemId: 'y', name: 'y', type: 'custom', isThali: false, quantity: 1, unitPrice: 0.2 },
    ])).toBe(0.5);
  });
  it.each([['25', 25], ['25.5', 25.5], ['0', null], ['1.234', null], ['abc', null], ['100001', null], ['', null]])('extra amount %s → %s', (v, r) => {
    expect(validExtra(v)).toBe(r);
  });
  it('AC price falls back to Non-AC price', () => {
    expect(priceFor({ price: 130, acPrice: 150 }, 'ac')).toBe(150);
    expect(priceFor({ price: 130, acPrice: null }, 'ac')).toBe(130);
    expect(priceFor({ price: 130, acPrice: 150 }, 'nonac')).toBe(130);
  });
  it('date presets', () => {
    expect(presetRange('today', '2026-11-15')).toEqual({ from: '2026-11-15', to: '2026-11-15' });
    expect(presetRange('yesterday', '2026-11-01')).toEqual({ from: '2026-10-31', to: '2026-10-31' });
    expect(presetRange('last7', '2026-11-15')).toEqual({ from: '2026-11-09', to: '2026-11-15' });
    expect(presetRange('week', '2026-11-15')).toEqual({ from: '2026-11-09', to: '2026-11-15' }); // Sunday → Monday start
    expect(presetRange('week', '2026-11-16')).toEqual({ from: '2026-11-16', to: '2026-11-16' });
    expect(presetRange('month', '2026-11-15').from).toBe('2026-11-01');
    expect(presetRange('quarter', '2026-11-15').from).toBe('2026-10-01');
    expect(presetRange('quarter', '2026-03-31').from).toBe('2026-01-01');
    expect(presetRange('year', '2026-11-15').from).toBe('2026-01-01');
    expect(presetRange('last30', '2026-11-15').from).toBe(addDays('2026-11-15', -29));
  });
  it('formats INR with Indian grouping', () => expect(inr(123456.5)).toBe('₹1,23,456.5'));
});

import { billNumber } from '../../../functions/src/orders';
describe('bill number', () => {
  it('has its shift in front, two digits at least', () => expect([billNumber(1, 1), billNumber(12, 2), billNumber(100, 3)]).toEqual(['S1-01', 'S2-12', 'S3-100']));
});

describe('split tables', () => {
  it('lists every part of one table, A first, and keys parts B+ as <id>__<letter>', () => {
    const b = (orderNo: number): TableBusy => ({ orderId: `o${orderNo}`, orderNo, waiterId: 'w', waiterName: 'W', since: null });
    const status = { [slotKey('t1', 'C')]: b(3), t1: b(1), t10: b(9), [slotKey('t1', 'B')]: b(2) };
    expect(slotKey('t1', 'A')).toBe('t1');
    expect(slotsAt(status, 't1').map((s) => `${s.seat}${s.orderNo}`)).toEqual(['A1', 'B2', 'C3']); // t10 is another table
    expect(slotsAt(status, 't2')).toEqual([]);
  });
});

describe('parcel bills', () => {
  it('are counted separately and stay inside total and gross', () => {
    const base = { id: 'x', billNo: '1', date: '2026-12-02', time: '12:00', waiterId: 'w', waiterName: 'W', tableId: '', tableLabel: '', createdAt: '', status: 'billed' as const,
      items: [{ menuItemId: 'm', name: 'Thali', type: 'fixed' as const, isThali: true, quantity: 1, unitPrice: 100, amount: 100, description: '' }] };
    const s = summarize([{ ...base, total: 100, subtotal: 100 }, { ...base, id: 'p', total: 90, subtotal: 100, discount: 10, parcel: true }, { ...base, id: 'c', total: 100, parcel: true, status: 'cancelled' }]);
    expect([s.parcelCount, s.parcelAmount, s.totalAmount, s.grossAmount]).toEqual([1, 90, 190, 200]);
  });
});

describe('tables are freed after a bill (print / cancel / delete / manual free)', () => {
  const e = (orderId: string) => ({ orderId });
  it('single table: printing its bill frees it, other tables stay busy', () => {
    const st = { t1: e('o1'), t2: e('o2') };
    expect(keysToFree(st, 't1', 'o1')).toEqual(['t1']);
  });
  it('split table: printing part B frees only B; A and C stay busy', () => {
    const st = { t1: e('a'), t1__B: e('b'), t1__C: e('c') };
    expect(keysToFree(st, 't1', 'b')).toEqual(['t1__B']);
    expect(keysToFree(st, 't1', 'a')).toEqual(['t1']);
  });
  it('merged bill: printing frees every table of the group, nothing else', () => {
    let st: Record<string, { orderId: string }> = { t1: e('m'), t2: e('x'), t3__B: e('y'), t5: e('other') };
    // merge bill x (t2) and split part y (t3-B) + free table t4 into bill m (t1)
    const keys = keysToMerge(st, 'm', ['x', 'y'], ['t4']);
    expect(keys.sort()).toEqual(['t1', 't2', 't3__B', 't4']);
    st = { ...st, ...Object.fromEntries(keys.map((k) => [k, e('m')])) };
    expect(keysToFree(st, 't1', 'm').sort()).toEqual(['t1', 't2', 't3__B', 't4']);
  });
  it('manual Free: exactly that table / part; an already free table is a no-op', () => {
    const st = { t1: e('a'), t1__B: e('b') };
    expect(keysToFree(st, 't1__B')).toEqual(['t1__B']);
    expect(keysToFree(st, 't9')).toEqual([]);
  });
  it('a freed split part can be taken again by a new split bill (first free letter)', () => {
    const st: Record<string, { orderId: string }> = { t1__B: e('b') }; // part A was printed
    const taken = slotsAt(st as never, 't1').map((s) => s.key);
    expect(['A', 'B', 'C', 'D'].find((l) => !taken.includes(slotKey('t1', l)))).toBe('A');
  });
});

describe('manual Free button', () => {
  const e = (orderId: string) => ({ orderId });
  it('merged bill: Free on any of its tables frees all of them at once', () => {
    const st = { t1: e('m'), t2: e('m'), t3: e('m'), t4: e('other') };
    expect(keysToFree(st, 't2', 'm').sort()).toEqual(['t1', 't2', 't3']);
  });
  it('split table: freeing parts one by one; the table is free only after the last part', () => {
    let st: Record<string, { orderId: string }> = { t1: e('a'), t1__B: e('b'), t1__C: e('c') };
    const free = (key: string, id: string) => { const ks = keysToFree(st, key, id); st = Object.fromEntries(Object.entries(st).filter(([k]) => !ks.includes(k))); };
    free('t1__B', 'b'); expect(slotsAt(st as never, 't1').map((s) => s.seat)).toEqual(['A', 'C']);
    free('t1', 'a'); expect(slotsAt(st as never, 't1').map((s) => s.seat)).toEqual(['C']);
    free('t1__C', 'c'); expect(slotsAt(st as never, 't1')).toEqual([]);
  });
});

describe('free-plan daily reset time (midnight US Pacific, shown in IST)', async () => {
  const { quotaResetText } = await import('../components/ui');
  it('winter: 1:30 PM IST the next day', () => {
    const s = quotaResetText(new Date('2026-12-06T16:00:00.789Z')); // 9:30 PM IST (milliseconds must not push it to 1:31)
    expect(s).toMatch(/1:30\s?pm/i); expect(s).toMatch(/7 Dec/);
  });
  it('US summer time: 12:30 PM IST', () => {
    const s = quotaResetText(new Date('2026-07-01T10:00:00Z')); // 3:30 PM IST
    expect(s).toMatch(/12:30\s?pm/i); expect(s).toMatch(/2 Jul/);
  });
});

describe('shift hours (admin): Shift 2 till 1 AM stays on the previous day', () => {
  const T = checkShifts({ s1: ['10:00', '16:00'], s2: ['18:00', '01:00'] })!; // the setting as older versions saved it
  const at = (iso: string, list = T) => bizNow(new Date(`${iso}+05:30`), list);
  const day = (...xs: [string, string][]) => xs.map(([start, end], i) => ({ id: i + 1, start, end }));
  it('validates times, also for more shifts and shifts after midnight', () => {
    expect(T).toEqual(day(['10:00', '16:00'], ['18:00', '01:00']));
    for (const ok of [day(['10:00', '16:00'], ['18:00', '00:00']), day(['10:00', '16:00'], ['18:00', '01:00'], ['01:00', '02:00']), day(['06:00', '10:00'], ['10:00', '16:00'], ['18:00', '23:00']), day(['10:00', '22:00'])]) expect(checkShifts(ok)).toEqual(ok);
    expect(checkShifts(day(['10:00', '16:00'], ['15:00', '23:00']))).toBeNull(); // overlaps Shift 1
    expect(checkShifts(day(['10:00', '16:00'], ['18:00', '11:00']))).toBeNull(); // runs into tomorrow's Shift 1
    expect(checkShifts(day(['10:00', '16:00'], ['18:00', '02:00'], ['01:00', '03:00']))).toBeNull(); // Shift 3 overlaps Shift 2
    for (const bad of [null, [], [{ id: 1, start: '10:00' }], [...day(['10:00', '16:00']), { id: 1, start: '18:00', end: '20:00' }], { s1: ['10:00'], s2: ['18:00', '01:00'] }]) expect(checkShifts(bad)).toBeNull();
    expect(oldShiftTimes(T)).toEqual({ s1: ['10:00', '16:00'], s2: ['18:00', '01:00'] }); expect(oldShiftTimes(day(['10:00', '22:00']))).toBeUndefined();
  });
  it('29 Dec with three shifts: Shift 2 till 1 AM and Shift 3 from 1 to 2 AM on the 30th all belong to the 29th', () => {
    const D = day(['10:00', '16:00'], ['18:00', '01:00'], ['01:00', '02:00']);
    const cases: [string, string, number, boolean][] = [
      ['2026-12-29T09:59:00', '2026-12-29', 1, false], ['2026-12-29T10:00:00', '2026-12-29', 1, true], ['2026-12-29T15:59:59', '2026-12-29', 1, true],
      ['2026-12-29T16:00:00', '2026-12-29', 2, false], ['2026-12-29T18:00:00', '2026-12-29', 2, true], ['2026-12-30T00:59:59', '2026-12-29', 2, true],
      ['2026-12-30T01:00:00', '2026-12-29', 3, true], ['2026-12-30T01:59:59', '2026-12-29', 3, true], ['2026-12-30T02:00:00', '2026-12-30', 1, false], ['2026-12-30T10:00:00', '2026-12-30', 1, true]];
    for (const [t, date, shift, inShift] of cases) expect(at(t, D), t).toMatchObject({ date, shift, inShift, time: t.slice(11) });
    expect([at('2026-12-29T17:00:00', D).ended, at('2026-12-30T02:30:00', D).ended]).toEqual([{ date: '2026-12-29', shift: 1 }, { date: '2026-12-29', shift: 3 }]);
    expect([nextShift('2026-12-29', 2, D), nextShift('2026-12-29', 3, D)]).toEqual([{ date: '2026-12-29', shift: 3 }, { date: '2026-12-30', shift: 1 }]);
    // the bill keeps its real date and time
    expect(soldOn({ date: '2026-12-29', createdAt: new Date('2026-12-30T01:30:00+05:30').toISOString() })).toBe('2026-12-30'); expect(soldOn({ date: '2026-12-29', createdAt: '' })).toBe('2026-12-29');
  });
  it('every minute of the day: never a finished shift, for any kind of day', () => {
    for (const list of [T, day(['10:00', '16:00'], ['18:00', '23:00']), day(['06:00', '10:00'], ['10:00', '16:00'], ['18:00', '01:00'], ['01:00', '02:00']), day(['10:00', '10:00'])]) {
      let prev = ''; const seen = new Set<string>();
      for (let m = 0; m < 2880; m++) {
        const n = bizNow(new Date(Date.parse('2026-12-29T00:00:00+05:30') + m * 60_000), list), key = `${n.date}#${list.findIndex((s) => s.id === n.shift)}`;
        expect(key >= prev).toBe(true); prev = key; seen.add(key); // only ever forward
        expect(`${n.ended.date}#${list.findIndex((s) => s.id === n.ended.shift)}` < key).toBe(true);
      }
      expect(seen.size).toBeGreaterThanOrEqual(list.length * 2);
    }
  });
  it('9 Dec 6 PM … 10 Dec 12:59 AM = 9 Dec Shift 2', () => {
    for (const t of ['2026-12-09T18:00:00', '2026-12-09T23:59:00', '2026-12-10T00:00:00', '2026-12-10T00:59:00']) {
      expect(at(t)).toMatchObject({ date: '2026-12-09', shift: 2, inShift: true });
    }
    expect(at('2026-12-09T12:00:00')).toMatchObject({ date: '2026-12-09', shift: 1, inShift: true });
  });
  it('outside the shifts: the next one, never the one that ended', () => {
    expect(at('2026-12-10T01:30:00')).toMatchObject({ date: '2026-12-10', shift: 1, inShift: false, ended: { date: '2026-12-09', shift: 2 } });
    expect(at('2026-12-10T17:00:00')).toMatchObject({ date: '2026-12-10', shift: 2, inShift: false, ended: { date: '2026-12-10', shift: 1 } });
    // last shift ends before midnight: from then on it is the next day's first shift
    expect(at('2026-12-09T23:30:00', day(['10:00', '16:00'], ['18:00', '23:00']))).toMatchObject({ date: '2026-12-10', shift: 1, inShift: false, ended: { date: '2026-12-09', shift: 2 } });
  });
  it('old bills without a saved shift: after midnight = Shift 2', () => {
    expect(shiftOf('00:30', T)).toBe(2); expect(shiftOf('16:59', T)).toBe(1); expect(shiftOf('17:00', T)).toBe(2);
  });
  it('a saved shift is what the day totals use (never mixed by the clock time)', () => {
    const o = { id: 'a', billNo: '1', date: '2026-12-09', time: '00:30:00', shift: 2 as const, waiterId: 'w', waiterName: 'W', tableId: '', tableLabel: '', total: 300, items: [{ menuItemId: 'g', name: 'Thali', type: 'fixed' as const, isThali: true, quantity: 2, unitPrice: 150, amount: 300, description: '' }], status: 'confirmed' as const, createdAt: '' };
    expect(daySummary([o]).shifts['2']?.thaliCount).toBe(2);
    expect(daySummary([{ ...o, time: '23:00:00', shift: 1 }]).shifts['1']?.thaliCount).toBe(2);
    expect(applyToDay(undefined, null, o).shifts['2']?.thaliCount).toBe(2);
  });
  it('a day\'s bill list runs from 1 AM to 1 AM', () => {
    const r = istRange('2026-12-09', '2026-12-09', undefined, undefined, 60);
    expect(r.start.toISOString()).toBe('2026-12-08T19:30:00.000Z'); // 9 Dec 1:00 AM IST
    expect(r.end.toISOString()).toBe('2026-12-09T19:30:00.000Z'); // 10 Dec 1:00 AM IST
    const late = istRange('2026-12-09', '2026-12-09', '23:00', '00:30', 60);
    expect(late.end.toISOString()).toBe('2026-12-09T19:01:00.000Z'); // 10 Dec 12:30 AM (+1 min)
    expect(istRange('2026-12-09', '2026-12-09', undefined, undefined, -60).start.toISOString()).toBe('2026-12-08T17:30:00.000Z'); // last shift ends 11 PM: 8 Dec 11 PM IST
  });
});
