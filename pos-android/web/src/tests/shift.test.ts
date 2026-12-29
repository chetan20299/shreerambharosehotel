import { describe, it, expect } from 'vitest';
import { applyToDay, daySummary, expenseShift, mergeBills, mergeKeeper, nextShift, paidSplitOk, splitItems, summarize, withDayExtras, type Order } from '../../../functions/src/orders';
import { DEFAULT_SHIFT_SETUP, SHIFT_ROWS, countsTwice, shiftCalc, shiftSetup } from '../utils/shiftReport';
import { APK_CODE, directDownload, isNewer, nextApkUpdate, versionCodeOf } from '../utils/apkUpdate';
import { appVersion } from '../utils/appUpdate';
import { nextOrderNo, type DaySummary } from '../../../functions/src/orders';
import { orderNumbers } from '../components/ShiftPayments';
import { receiptLines, shiftLines, columns } from '../printing/receipt';
import type { Settings, ShiftReport, ShiftSetup } from '../types';

const thali = (q: number, p = 100) => ({ menuItemId: 'm', name: 'Thali', type: 'fixed' as const, isThali: true, quantity: q, unitPrice: p, amount: q * p, description: '' });
const extra = (a: number, d = '') => ({ menuItemId: 'extra', name: 'Extra', type: 'custom' as const, isThali: false, quantity: 1, unitPrice: a, amount: a, description: d });
const bill = (id: string, x: Partial<Order> = {}): Order => {
  const items = x.items ?? [thali(1)], subtotal = items.reduce((s, i) => s + i.amount, 0);
  return { id, billNo: id, orderNo: Number(id), date: '2026-12-02', time: '12:00:00', shift: 1, waiterId: 'w', waiterName: 'W', tableId: '', tableLabel: '', createdAt: '', status: 'billed',
    priceCategory: 'nonac', items, subtotal, discount: 0, total: subtotal - (x.discount ?? 0), ...x } as Order;
};
const report = (orders: Order[], x: Partial<ShiftReport> = {}) => ({ date: '2026-12-02', shift: 1, summary: summarize(orders), openingCash: 0, expensesTotal: 0, nextOpening: 0, ...x }) as unknown as ShiftReport;
const day = [bill('1', { items: [thali(2), extra(50)], payment: 'cash' }), bill('2', { items: [thali(3, 150), extra(20.5)], priceCategory: 'ac', payment: 'online' }), bill('3', { payment: 'cash' })];

describe('shift report calculation', () => {
  it('extras are separate: halls + extras = everything sold', () => {
    const c = shiftCalc(report(day), DEFAULT_SHIFT_SETUP), v = Object.fromEntries(c.groups.flat().map((x) => [x.key, x.amount]));
    expect(v).toMatchObject({ acCash: 0, acOnline: 450, nonacCash: 300, nonacOnline: 0, extraCash: 50, extraOnline: 20.5, online: 470.5, cash: 350 });
    expect(v.acCash! + v.nonacCash! + v.extraCash!).toBe(v.cash!); expect(v.acOnline! + v.nonacOnline! + v.extraOnline!).toBe(v.online!);
    expect(c.groups[0]!.map((x) => x.thalis)).toEqual([0, 3, 3, 0]); expect(c.splitMissing).toBe(false);
    // discount bigger than the thali part, guest bill: extras never exceed what was billed
    const d = shiftCalc(report([bill('1', { items: [thali(1), extra(50)], discount: 120, payment: 'cash' }), bill('2', { items: [extra(40)], guest: true, total: 0, payment: 'cash' })]), DEFAULT_SHIFT_SETUP);
    expect(d.groups.flat().filter((x) => ['nonacCash', 'extraCash'].includes(x.key)).map((x) => x.amount)).toEqual([0, 30]);
  });
  it('default: cash + opening − expenses − next opening', () => {
    const c = shiftCalc(report(day, { openingCash: 500, expensesTotal: 120.25, nextOpening: 400 }), DEFAULT_SHIFT_SETUP);
    expect([c.sum, c.final]).toEqual([850, 329.75]);
    expect(c.groups.map((g) => g.map((x) => x.op + x.key))).toEqual([['acCash', 'acOnline', 'nonacCash', 'nonacOnline'], ['extraCash', 'extraOnline'], ['+cash', 'online'], ['+opening'], ['-expenses', '-nextOpening'], ['discount', 'guest']]);
    const slip = shiftLines(report(day, { openingCash: 500, expensesTotal: 120.25, nextOpening: 400 }), { hotelName: 'H', footer: '', paperWidth: 58 } as Settings, 'now').map((l) => l.text).join('\n');
    expect(slip).toMatch(/Orders +3\nTotal thalis +6\n-+\nTHALI \(quantity\)\n +AC Cash \(0\) +Rs\.0\n +AC Online \(3\) +Rs\.450\n +Non-AC Cash \(3\) +Rs\.300\n +Non-AC Online \(0\) +Rs\.0\n-+\n +Extra Cash +Rs\.50\n +Extra Online +Rs\.20\.50\n-+\n\+ Total Cash +Rs\.350\n +Total Online +Rs\.470\.50\n-+\n\+ Opening cash +Rs\.500\nTOTAL \(\+\) +Rs\.850\n- Expenses.*120\.25\n- Next shift opening.*400\n-+\nCASH IN HAND.*329\.75/);
  });
  it('admin setup decides what is shown, added and subtracted', () => {
    const s: ShiftSetup = shiftSetup({ shiftReport: { rows: { ...DEFAULT_SHIFT_SETUP.rows, online: { show: true, op: '+' }, extraCash: { show: false, op: '-' }, opening: { show: false, op: '' } }, details: true } } as never);
    const c = shiftCalc(report(day, { openingCash: 500 }), s);
    expect(c.final).toBe(770.5); // a hidden row still counts
    expect(c.groups.flat().map((x) => x.key)).not.toContain('extraCash');
    expect(countsTwice(s)).toBe(false);
    expect(countsTwice({ ...s, rows: { ...s.rows, nonacOnline: { show: true, op: '+' } } })).toBe(true);
  });
  it('broken saved setup → defaults; discount and guest can never enter the sum', () => {
    expect(shiftSetup({ shiftReport: { rows: { cash: { show: 1, op: 'x' } } } } as never)).toEqual(DEFAULT_SHIFT_SETUP);
    expect(Object.keys(shiftSetup(undefined).rows)).toEqual(SHIFT_ROWS);
    expect(shiftSetup({ shiftReport: { rows: { extra: { show: false, op: '' } } } } as never).rows).toMatchObject({ extraCash: { show: false }, extraOnline: { show: false }, acCash: { show: true } });
    const base = shiftCalc(report(day), DEFAULT_SHIFT_SETUP), less = shiftCalc(report(day, { cashAdjust: -0.35 }), DEFAULT_SHIFT_SETUP);
    expect([base.adjust, less.counted, less.adjust]).toEqual([0, base.final, -0.35]); expect(less.final).toBeCloseTo(base.final - 0.35, 5);
    expect(shiftCalc(report(day, { nextOpening: null }), DEFAULT_SHIFT_SETUP).groups[4]).toMatchObject([{ key: 'expenses' }, { key: 'nextOpening', notSet: true }]);
    const s = shiftSetup({ shiftReport: { rows: { guest: { show: true, op: '+' }, discount: { show: false, op: '-' } } } } as never); expect(s.rows).toMatchObject({ guest: { show: true, op: '' }, discount: { show: false, op: '' } });
  });
  it('guest bills and discount are only shown, never counted in cash', () => {
    const more = [...day, bill('4', { items: [thali(5)], guest: true, total: 0, payment: 'cash' }), bill('5', { items: [thali(2)], discount: 30, payment: 'cash' })];
    const c = shiftCalc(report(more), DEFAULT_SHIFT_SETUP);
    expect(c.final).toBe(350 + 170); expect(c.groups[5]).toMatchObject([{ key: 'discount', amount: 30, bills: 1, op: '' }, { key: 'guest', amount: 500, bills: 1, op: '' }]);
    const slip = shiftLines(report(more), { hotelName: 'H', footer: '', paperWidth: 58 } as Settings, 'now').map((l) => l.text).join('\n');
    expect(slip).toMatch(/CASH IN HAND +Rs\.520\n-+\nNOT IN CASH\n +Discount \(1\) +Rs\.30\n +Guest bills \(1\) +Rs\.500\n/);
  });
  it('large amounts: every slip line fits the paper, whole amount on one line', () => {
    const big = [bill('1', { items: [thali(1234, 99.95), extra(98765.5)], payment: 'cash' }), bill('2', { items: [thali(1500, 80)], payment: 'online' }), bill('3', { items: [thali(9, 11111)], guest: true, total: 0 })];
    for (const paperWidth of [58, 80] as const) {
      const r = report(big, { openingCash: 99999.5, expensesTotal: 123456.75, nextOpening: 88888 }), s = { hotelName: 'H', footer: '', paperWidth } as Settings, w = columns(paperWidth), lines = shiftLines(r, s, 'now');
      expect(Math.max(...lines.map((l) => l.text.length * (l.big ? 2 : 1)))).toBeLessThanOrEqual(w);
      for (const [k, v] of [['Total Cash', '222103.80'], ['Expenses', '123456.75'], ['Non-AC Cash (1234)', '123338.30'], ['CASH IN HAND', '109758.55']]) expect(lines.some((l) => l.text.includes(k!) && l.text.endsWith(v!)), `${k} ${v}`).toBe(true);
      for (const total of [1, 2, 3] as const) for (const l of receiptLines(big[0]!, { ...s, printFont: { name: 2, order: 2, items: total, total, payment: 2 } }, 'desk')) expect(l.text.length * (l.big ? 2 : 1)).toBeLessThanOrEqual(w);
      expect(receiptLines(big[0]!, { ...s, printFont: { name: 2, order: 2, items: 2, total: 3, payment: 2 } }).some((l) => /^TOTAL +(Rs\.)?222103\.80$/.test(l.text))).toBe(true);
    }
  });
  it('extras and the print log survive bill changes in the stored day', () => {
    let d = { ...daySummary(day), prints: { '1': [{ at: 'x', by: 'Owner' }] } };
    d = applyToDay(d, day[0]!, { ...day[0]!, items: [thali(2)], subtotal: 200, total: 200 }) as typeof d;
    expect(d.prints['1']).toHaveLength(1);
    expect(d.shifts['1']!.byCategory.find((b) => b.key === 'nonac')!.extra).toBe(0);
    expect(d.shifts['1']!.byCategory.find((b) => b.key === 'ac')!.extra).toBe(20.5);
  });
  it('the cash / online split follows every payment change; days saved without it are noticed', () => {
    const paid = { ...day[0]!, payment: 'online' as const }, d = applyToDay(daySummary(day), day[0]!, paid);
    expect(d.shifts['1']!.byCategory).toEqual(daySummary([paid, day[1]!, day[2]!]).shifts['1']!.byCategory);
    expect(paidSplitOk(d)).toBe(true);
    const old = { ...d, byCategory: d.byCategory.map(({ key, label, orders, amount }) => ({ key, label, orders, amount })) };
    expect(paidSplitOk(old as never)).toBe(false);
  });
  it('expenses count in the chosen shift, older ones by time', () => {
    expect([expenseShift({ time: '20:00', shift: 1 }), expenseShift({ time: '20:00' }), expenseShift({ time: '11:00', shift: 3 }), expenseShift({ time: '11:00', shift: 0 })]).toEqual([1, 2, 3, 1]);
    expect(withDayExtras(daySummary([]), [{ description: 'Milk', amount: 30, time: '20:00', shift: 1 }], []).expensesByShift).toEqual({ '1': 30 });
    expect([nextShift('2026-12-31', 1), nextShift('2026-12-31', 2)]).toEqual([{ date: '2026-12-31', shift: 2 }, { date: '2027-01-01', shift: 1 }]);
  });
  it('several order numbers', () => expect(orderNumbers(' 12 7, 012  x9 7')).toEqual(['12', '7', '9']));
});

describe('merge / split bills', () => {
  it('lowest order number stays, by number not text', () => expect(mergeKeeper([bill('10'), bill('9'), bill('11')]).id).toBe('9'));
  it('adds items, discount and persons; mixed payments become unmarked', () => {
    const m = mergeBills([bill('1', { payment: 'cash', persons: 2, discount: 10 }), bill('2', { items: [thali(2), extra(5)], payment: 'online', persons: 3 })]);
    expect(m).toMatchObject({ subtotal: 305, discount: 10, total: 295, payment: null, persons: 5 });
    expect(m.items.find((i) => i.isThali)!.quantity).toBe(3);
    expect(mergeBills([bill('1', { payment: 'cash' }), bill('2', { payment: 'cash' })]).payment).toBe('cash');
  });
  it.each([[{ priceCategory: 'ac' }], [{ guest: true }], [{ parcel: true }]] as Partial<Order>[][])('refuses %o with a normal bill', (x) => {
    expect(() => mergeBills([bill('1'), bill('2', x)])).toThrow();
  });
  it('split keeps the total and refuses an empty bill', () => {
    const items = [thali(3), extra(25)], s = splitItems(items, [1, 1]);
    expect([s.moved, s.left].map((xs) => xs.reduce((t, i) => t + i.amount, 0))).toEqual([125, 200]);
    for (const bad of [[0, 0], [3, 1], [4, 0], [-1, 0], [1.5, 0]]) expect(() => splitItems(items, bad)).toThrow();
  });
});

describe('Order numbers: every shift starts at 1', () => {
  const sum = (orderCount: number) => ({ orderCount, cancelledCount: 0 }) as DaySummary;
  /** What each app version saves with a new bill. */
  type Day = Partial<DaySummary>;
  const bill = (d: Day, s: 1 | 2): [number, Day] => { const { no, counters } = nextOrderNo(d, s); return [no, { shifts: { ...d.shifts, [s]: sum((d.shifts?.[s]?.orderCount ?? 0) + 1) }, ...counters }]; };
  const oldApp = (d: Day, s: 1 | 2): [number, Day] => { const no = (d.seq ?? 0) + 1; return [no, { shifts: { ...d.shifts, [s]: sum((d.shifts?.[s]?.orderCount ?? 0) + 1) }, seq: no }]; };
  const run = (steps: [typeof bill, 1 | 2][], day: Day = {}) => { const out: Record<1 | 2, number[]> = { 1: [], 2: [] }; for (const [f, s] of steps) { const [n, d] = f(day, s); out[s].push(n); day = d; } return out; };
  it('1, 2, 3 … in each shift, also when bills of both shifts come mixed (offline bills sent late)', () => {
    expect(run([[bill, 1], [bill, 1], [bill, 2], [bill, 1], [bill, 2], [bill, 2]])).toEqual({ 1: [1, 2, 3], 2: [1, 2, 3] });
  });
  it('update in the middle of a shift: that shift goes on, the next one starts at 1', () => {
    const day = { seq: 12, shifts: { 1: sum(12) } } as Day;
    expect(run([[bill, 1], [bill, 2], [bill, 2]], day)).toEqual({ 1: [13], 2: [1, 2] });
  });
  it('a third shift has its own numbers; a shift added in the middle of the day starts at 1', () => {
    let d: Day = { seq: 12, shifts: { 1: sum(12) } }; const got: number[] = [];
    for (const s of [2, 3, 2, 3, 3, 1]) { const { no, counters } = nextOrderNo(d, s); got.push(no); d = { shifts: { ...d.shifts, [s]: sum((d.shifts?.[s]?.orderCount ?? 0) + 1) }, ...counters }; }
    expect(got).toEqual([1, 1, 2, 2, 3, 13]);
  });
  it('phones on the old and the new app together never give the same number twice in a shift', () => {
    for (let mask = 0; mask < 256; mask++) {
      const steps = Array.from({ length: 8 }, (_, i) => [mask & (1 << i) ? oldApp : bill, i < 4 ? 1 : 2] as [typeof bill, 1 | 2]);
      const r = run(steps); for (const s of [1, 2] as const) expect(new Set(r[s]).size, `${mask}: ${r[s]}`).toBe(4);
    }
  });
});

describe('APK update: admin gives only the link', () => {
  const link = 'https://drive.google.com/file/d/1AbCdEfGhIjK_lm/view?usp=sharing';
  it('always a higher version than before; bad links refused', () => {
    expect(nextApkUpdate(` ${link} `, 4)).toMatchObject({ versionCode: APK_CODE, versionName: `v${appVersion()}`, url: link });
    expect(versionCodeOf('2.17.0')).toBe(21700); expect(APK_CODE).toBeGreaterThan(4); // the last APK numbered by hand was 4
    expect(nextApkUpdate(link, APK_CODE)).toMatchObject({ versionCode: APK_CODE + 1 });
    for (const bad of ['', 'abc', 'http://a.b/x.apk', 'https://drive.google.com/drive/folders/1AbCdEfGhIjK_lm']) expect(typeof nextApkUpdate(bad)).toBe('string');
  });
  it('offered once per link, only to older apps', () => {
    const u = { versionCode: 3, versionName: '1', url: link, notes: '' };
    expect([isNewer(u, 2), isNewer(u, 3), isNewer(u, 2, link), isNewer(null, 1), isNewer(u, undefined)]).toEqual([true, false, false, false, false]);
  });
  it('Drive share link → direct download', () => {
    expect(directDownload(link)).toBe('https://drive.usercontent.google.com/download?id=1AbCdEfGhIjK_lm&export=download&confirm=t');
    expect(directDownload('https://example.com/app.apk')).toBe('https://example.com/app.apk');
  });
});

describe('Paid line on the bill', () => {
  it('size is set by the admin and always fits', () => {
    const s = { hotelName: 'H', address: '', phone: '', gstin: '', footer: '', paperWidth: 58 } as Settings;
    const paid = (payment?: 1 | 2 | 3) => receiptLines(bill('1', { payment: 'online' }), { ...s, ...(payment ? { printFont: { name: 2, order: 2, items: 2, total: 2, payment } } : {}) }).find((l) => /ONLINE/.test(l.text))!;
    expect([!!paid(1).tall, !!paid(1).big]).toEqual([false, false]);
    expect(paid(2).tall).toBe(true); expect(paid(3).big).toBe(true);
    expect(paid(3).text.length).toBeLessThanOrEqual(columns(58) / 2);
    expect(paid().tall || paid().big).toBe(true); // larger by default
  });
});
