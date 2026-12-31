import { describe, it, expect, vi } from 'vitest';
import { applyToDay, daySummary, expenseShift, mergeBills, mergeKeeper, nextShift, paidSplitOk, splitItems, summarize, withDayExtras, type Order } from '../../../functions/src/orders';
import { DEFAULT_SHIFT_SETUP, SHIFT_ROWS, countsTwice, shiftCalc, shiftSetup } from '../utils/shiftReport';
import { APK_CODE, directDownload, isNewer, nextApkUpdate, versionCodeOf } from '../utils/apkUpdate';
import { appVersion } from '../utils/appUpdate';
import { nextOrderNo, type DaySummary } from '../../../functions/src/orders';
import { billSeq, isOrderNo, orderNumbers, endIn, shiftEnd, startIn, withStart } from '../../../functions/src/orders';
import { bizNow, clockSkew, clockStarted, shiftDone, lostLocks, userCountsOk, userMoreOk, dayOpen, hotelNow, missingNos, openShift, prevShift, setClockSkew, waiterPrints, waiterShifts } from '../../../functions/src/orders';
import { deviceName } from '../utils/device';
import { dayClock } from '../utils/format';
import { cashRows, cashTotal, onlineTotal } from '../utils/cashBook';
import { billUsed, notePrint, printLimits, printsLeft, printsUsed } from '../utils/printLimit';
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
  it('several order numbers, with or without the shift', () => {
    expect(orderNumbers(' 12 7, 012  s2-9 S1-3 7 S1 S2-')).toEqual(['12', '7', 'S2-09', 'S1-03']);
    const o = { billNo: 'S2-09', orderNo: 9, time: '19:00', shift: 2 }, old = { billNo: '9', time: '11:00', shift: 1 };
    expect([isOrderNo(o, '9'), isOrderNo(o, 'S2-09'), isOrderNo(o, 'S1-09'), isOrderNo(old, 'S1-09'), billSeq(old), billSeq({ billNo: 'S1-14' })]).toEqual([true, true, false, true, 9, 14]);
  });
  it('shift start = first bill, end = last waiter print (else the first admin print)', () => {
    const d = (h: string) => `2026-12-30T${h}:00.000Z`;
    expect(withStart(undefined, 1, d('05'))).toEqual({ 1: d('05') });
    expect(withStart({ starts: { 1: d('05') }, shifts: { 1: { orderCount: 1 } as never } }, 1, d('04'))).toEqual({ 1: d('04') }); // sent late by an offline phone
    expect(withStart({ shifts: { 1: { orderCount: 3 } as never } }, 1, d('06'))).toBeUndefined(); // bills from before starts were noted
    expect(shiftEnd([])).toBeNull();
    expect(shiftEnd([{ at: d('10'), by: 'R' }, { at: d('11'), by: 'O', admin: true }])).toBe(d('10'));
    expect(shiftEnd([{ at: d('12'), by: 'O', admin: true }, { at: d('11'), by: 'O', admin: true }])).toBe(d('11'));
  });
  it('shift times stay inside their own day', () => {
    const at = (s: string) => new Date(`2026-12-${s}:00+05:30`).toISOString(), p = (s: string) => ({ at: at(s), by: 'R' });
    expect(endIn([p('29T16:10')], '2026-12-29', 1)).toBe(at('29T16:10'));
    expect(endIn([p('30T00:20')], '2026-12-29', 2)).toBe(at('30T00:20')); // just after midnight: still that evening
    expect(endIn([p('30T17:10')], '2026-12-29', 1)).toBe(at('29T16:00')); // report given the next day → its planned end
    expect(endIn([p('29T16:10'), p('30T17:10')], '2026-12-29', 1)).toBe(at('29T16:10')); // printed again the next day
    expect(endIn([p('29T20:00')], '2026-12-29', 1, at('29T18:05'))).toBe(at('29T16:00')); // the next shift was running already
    expect(startIn(at('29T23:30'), '2026-12-30', 1)).toBe(at('30T10:00')); // first bill the evening before
    expect(startIn(at('30T09:40'), '2026-12-30', 1)).toBe(at('30T09:40'));
  });
  it('print limits: bills unlimited and one shift report by default, never for the admin, counted on the phone too', () => {
    expect(printLimits(undefined)).toEqual({ bill: { on: false, max: 1 }, shift: { on: true, max: 1 } });
    expect(printLimits({ printLimit: { bill: { on: true, max: 0 }, shift: { on: false, max: 3 } } })).toEqual({ bill: { on: true, max: 1 }, shift: { on: false, max: 3 } });
    const s = { printLimit: { bill: { on: true, max: 3 }, shift: { on: true, max: 1 } } };
    expect([printsLeft(s, 'bill', 'waiter', 1), printsLeft(s, 'bill', 'waiter', 5), printsLeft(s, 'bill', 'admin', 5), printsLeft(undefined, 'bill', 'waiter', 5), printsLeft(undefined, 'shift', 'waiter', 1)]).toEqual([2, 0, null, null, 0]);
    const mem = new Map<string, string>(); vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) });
    notePrint('o1'); notePrint('o1'); expect([printsUsed('o1'), printsUsed('o1', 5), printsUsed('o2', 1)]).toEqual([2, 5, 1]); vi.unstubAllGlobals();
  });
  it('cash book: the cash in hand of every shift, the last one with the opening cash of the next month', () => {
    const sum = (cash: number) => ({ orderCount: 1, cancelledCount: 0, cashAmount: cash, onlineAmount: 50, totalAmount: cash + 50, byItem: [], byDay: [], byWaiter: [], byTable: [], byCategory: [], byHour: [], byShift: [] }) as never;
    const days = [{ date: '2026-12-30', shifts: { 1: sum(1000), 2: sum(700) }, openingCashByShift: { 1: 200, 2: 300 }, expensesByShift: { 1: 100 }, cashAdjust: { 1: -5 } }, { date: '2026-12-31', shifts: { 2: sum(400) } }, { date: '2027-01-01', shifts: { 1: sum(9999) } }];
    const cash = [{ date: '2026-12-31', shift: 2, amount: 100 }, { date: '2027-01-01', shift: 1, amount: 150 }], exp = [{ date: '2026-12-31', time: '19:00', shift: 2, amount: 20 }];
    const rows = cashRows('2026-12', days, cash, exp, {}, '2027-01-01');
    // 30-12 S1: 1000+200−100−300−5; S2: 700+300−0; 31-12 S2: 400+100−20−150
    expect(rows).toEqual([{ date: '2026-12-30', shift: 1, cash: 795, online: 50 }, { date: '2026-12-30', shift: 2, cash: 1000, online: 50 }, { date: '2026-12-31', shift: 2, cash: 330, online: 50 }]);
    expect([cashTotal(rows), onlineTotal(rows)]).toEqual([2125, 150]);
    expect(cashRows('2026-12', days, cash, exp, {}, '2027-01-01', new Set(['2026-12-31_2'])).at(-1)!.cash).toBe(480); // its closing cash was taken off before
    expect(cashRows('2026-12', [], [{ date: '2026-12-30', shift: 2, amount: 500 }], [], {}, '2026-12-30')).toEqual([]); // today: only the counter's cash, no bill yet
  });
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

describe('closed shifts, server time, who printed', () => {
  const three = [{ id: 1, start: '10:00', end: '16:00' }, { id: 2, start: '18:00', end: '01:00' }, { id: 3, start: '01:00', end: '02:00' }];
  const at = (s: string) => bizNow(new Date(`${s}:00+05:30`), three), on = { on: true, at: 'x', by: 'ramesh' };
  it('a new bill goes past closed shifts; nothing left = null', () => {
    const n = at('2026-12-30T12:00');
    expect(openShift(n, undefined, three)).toBe(1); expect(openShift(n, { 1: on }, three)).toBe(2); expect(openShift(n, { 1: on, 2: on }, three)).toBe(3);
    expect(openShift(n, { 1: on, 2: on, 3: on }, three)).toBeNull(); expect(openShift(n, { 1: { ...on, on: false } }, three)).toBe(1);
  });
  it('waiters: only the running shift and the one that just ended, never an earlier day', () => {
    const list = (s: string) => waiterShifts({}, at(s)).map((x) => `${x.date.slice(8)}/${x.shift}`);
    expect(list('2026-12-30T12:00')).not.toContain('29/3'); // Shift 1 runs: yesterday is over
    expect(list('2026-12-31T01:05')).toEqual(expect.arrayContaining(['30/3', '30/2'])); // Shift 3 just started, Shift 2 can still be closed
    expect(list('2026-12-31T02:30')).toContain('30/3'); // closing the last shift after 2 AM
    expect([dayOpen('2026-12-30', at('2026-12-31T02:30')), dayOpen('2026-12-30', at('2026-12-31T10:05')), dayOpen('2026-12-31', at('2026-12-31T10:05'))]).toEqual([true, false, true]);
  });
  it('shift before, missing numbers, prints since it was opened again', () => {
    expect([prevShift('2026-12-30', 1, three), prevShift('2026-12-30', 3, three)]).toEqual([{ date: '2026-12-29', shift: 3 }, { date: '2026-12-30', shift: 2 }]);
    expect(missingNos(5, [1, 3, 4])).toEqual([2, 5]);
    const ps = [{ at: '2026-12-30T10:00:00Z', by: 'R' }, { at: '2026-12-30T11:00:00Z', by: 'O', admin: true }, { at: '2026-12-30T12:00:00Z', by: 'R', kind: 'pdf' as const }];
    expect([waiterPrints(ps), waiterPrints(ps, '2026-12-30T10:30:00Z')]).toEqual([2, 1]);
  });
  it('a wrong phone clock is corrected, small differences are ignored', () => {
    setClockSkew(5_000); expect(clockSkew()).toBe(0);
    setClockSkew(-3600_000); expect(Math.abs(hotelNow().getTime() - Date.now() + 3600_000)).toBeLessThan(1000); setClockSkew(0);
  });
  it('extras per waiter; prints and shares count together; username on the bill and the report', () => {
    expect(summarize(day).byWaiter[0]).toMatchObject({ extra: 70.5, extras: 2 });
    const u = summarize(day).byWaiter[0]!, old = { ...u, ac: undefined, nonac: undefined, parcel: undefined };
    expect((u.ac ?? 0) + (u.nonac ?? 0) + (u.parcel ?? 0)).toBe(u.orders); expect(userCountsOk({ byWaiter: [u] })).toBe(true); expect(userCountsOk({ byWaiter: [old] })).toBe(false);
    const sum = summarize([bill('1', { discount: 10 }), bill('2', { discount: 5, guest: true, total: 0 }), bill('3')]); expect(sum.byWaiter[0]).toMatchObject({ orders: 3, discounts: 1, guests: 1 }); expect([userMoreOk(sum), userMoreOk({ ...sum, byWaiter: [{ ...sum.byWaiter[0]!, guests: undefined }] })]).toEqual([true, false]);
    localStorage.removeItem('srbh.printed');
    expect(billUsed({ id: 'q1', printCount: 1, shareCount: 2 })).toBe(3); expect(billUsed({ id: 'q1', printCount: 1, shareCount: 2, printExtra: 3 })).toBe(0);
    const s = { hotelName: 'H', address: '', phone: '', gstin: '', footer: '', paperWidth: 58 } as Settings;
    expect(receiptLines(day[0]!, s, 'desk', 'ramesh').map((l) => l.text).join('\n')).toMatch(/Printed by:? +ramesh/i);
    expect(shiftLines(report(day), s, '30/12/2026 4:00 PM', 'ramesh').map((l) => l.text).join('\n')).toMatch(/ramesh/);
  });
  it('a report given by an older app (no lock) closes its shift afterwards; not when the admin opened it again', () => {
    const s = { orderCount: 1, cancelledCount: 0 }, p = { at: '2026-12-29T10:30:00.000Z', by: 'Ramesh', user: 'ramesh' }, d = '2026-12-29';
    const day = (prints: object[], shifts: object = { 1: s }) => ({ shifts, prints: { 1: prints } }) as never;
    expect(lostLocks(day([p]), {}, d)).toEqual([{ shift: 1, at: p.at, by: 'ramesh' }]);
    expect(lostLocks(day([p]), { 1: { on: false, at: '', by: 'owner', reopenedAt: p.at } }, d)).toEqual([]);
    expect(lostLocks(day([]), {}, d)).toEqual([]);
    expect(lostLocks(day([{ ...p, admin: true }]), {}, d)).toEqual([]); // the admin only looked
    expect(lostLocks(day([{ ...p, admin: true }], { 1: s, 2: s }), {}, d)).toHaveLength(1); // the next shift is running
  });
  it('a shift is completed by its report or the admin; it starts at its time', () => {
    const s = { orderCount: 1, cancelledCount: 0 }, day = (prints = {}) => ({ shifts: { 1: s }, prints }) as never, at = (t: string) => bizNow(new Date(`2026-12-29T${t}:00+05:30`));
    expect(shiftDone(day(), {}, 1)).toBe(false);
    expect(shiftDone(day(), {}, 2)).toBe(true); // no bills
    expect(shiftDone(day({ 1: [{ at: 'x', by: 'A', admin: true }] }), {}, 1)).toBe(false); // the admin's own print does not complete it
    expect(shiftDone(day({ 1: [{ at: 'x', by: 'R' }] }), {}, 1)).toBe(true);
    expect(shiftDone(day(), { 1: { on: false, at: '', by: '' } }, 1)).toBe(true); // opened again by the admin
    expect([1, 2].map((shift) => clockStarted({ date: '2026-12-29', shift }, at('17:00')))).toEqual([true, false]);
    expect([1, 2].map((shift) => clockStarted({ date: '2026-12-29', shift }, at('18:00')))).toEqual([true, true]);
  });
  it('shift start / end: always date and time', () => {
    expect([dayClock('2026-12-30T13:55:00Z'), dayClock('2026-12-30T19:35:00Z')]).toEqual(['30 Dec 7:25 PM', '31 Dec 1:05 AM']);
  });
  it('phone names for the admin', () => {
    expect(deviceName('Mozilla/5.0 (Linux; Android 13; SM-A125F Build/TP1A; wv) Chrome/131 Mobile SRBHPOS/2.0')).toBe('SM-A125F (app)');
    expect(deviceName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131 Safari/537')).toBe('Windows · Chrome');
  });
});
