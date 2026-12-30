import { describe, it, expect } from 'vitest';
import { buildItems, summarize, HttpError, priceOrder, shiftOf, applyToDay, daySummary, mergeSummaries as mergeDay, billNumber, mergePeriods, withDayExtras, normalizeTableLabels, type MenuItem, type Order } from '../../src/orders.js';
import { istParts, istRange, addDays } from '../../src/time.js';
import { hashPassword, verifyPassword, parseCookies, sessionCookie, safeEqual } from '../../src/security.js';

const menu = new Map<string, MenuItem>([
  ['thali-full', { id: 'thali-full', name: 'Gujarati Thali – Full', price: 130, type: 'fixed', isThali: true, active: true }],
  ['thali-small', { id: 'thali-small', name: 'Gujarati Thali – Small', price: 50, type: 'fixed', isThali: true, active: true }],
  ['extra', { id: 'extra', name: 'Extra', price: 0, type: 'custom', isThali: false, active: true }],
  ['old', { id: 'old', name: 'Old', price: 10, type: 'fixed', isThali: false, active: false }],
]);

describe('pricing', () => {
  it('uses server prices and computes totals', () => {
    const r = buildItems([{ menuItemId: 'thali-full', quantity: 2, unitPrice: 1 }, { menuItemId: 'thali-small', quantity: 3 }], menu);
    expect(r.items[0]).toMatchObject({ unitPrice: 130, amount: 260, isThali: true });
    expect(r.total).toBe(410);
  });
  it('accepts custom extra amount with description', () => {
    const r = buildItems([{ menuItemId: 'thali-full', quantity: 2 }, { menuItemId: 'extra', quantity: 1, unitPrice: 35.5, description: ' Chaas ' }], menu);
    expect(r.total).toBe(295.5);
    expect(r.items[1]).toMatchObject({ amount: 35.5, description: 'Chaas', type: 'custom' });
  });
  it('avoids float drift (0.1 + 0.2)', () => {
    expect(buildItems([{ menuItemId: 'extra', quantity: 1, unitPrice: 0.1 }, { menuItemId: 'extra', quantity: 1, unitPrice: 0.2 }], menu).total).toBe(0.3);
  });
  it.each([
    [[{ menuItemId: 'extra', quantity: 1, unitPrice: 0 }]],
    [[{ menuItemId: 'extra', quantity: 1, unitPrice: -5 }]],
    [[{ menuItemId: 'extra', quantity: 1, unitPrice: 1.234 }]],
    [[{ menuItemId: 'extra', quantity: 1 }]],
    [[{ menuItemId: 'thali-full', quantity: 0 }]],
    [[{ menuItemId: 'thali-full', quantity: 1.5 }]],
    [[{ menuItemId: 'old', quantity: 1 }]],
    [[{ menuItemId: 'nope', quantity: 1 }]],
    [[]],
  ])('rejects invalid lines %j', (lines) => {
    expect(() => buildItems(lines, menu)).toThrow(HttpError);
  });
});

const order = (o: Partial<Order>): Order => ({
  id: 'x', billNo: '1', date: '2026-11-15', time: '12:00:00', waiterId: 'w1', waiterName: 'Ramesh', tableId: 't1', tableLabel: 'T1',
  items: [], total: 0, status: 'billed', createdAt: '', ...o,
});

describe('summarize', () => {
  it('aggregates and excludes cancelled', () => {
    const a = buildItems([{ menuItemId: 'thali-full', quantity: 2 }, { menuItemId: 'extra', quantity: 1, unitPrice: 20 }], menu);
    const b = buildItems([{ menuItemId: 'thali-small', quantity: 1 }], menu);
    const s = summarize([
      order({ id: 'a', ...a }),
      order({ id: 'b', ...b, waiterId: 'w2', waiterName: 'Suresh', tableId: 't2', tableLabel: 'T2', date: '2026-11-14' }),
      order({ id: 'c', ...a, status: 'cancelled' }),
    ]);
    expect(s).toMatchObject({ orderCount: 2, cancelledCount: 1, totalAmount: 330, thaliCount: 3, extraAmount: 20 });
    expect(s.byItem.find((i) => i.menuItemId === 'thali-full')).toMatchObject({ quantity: 2, amount: 260 });
    expect(s.byDay.map((d) => d.key)).toEqual(['2026-11-14', '2026-11-15']);
    expect(s.byWaiter[0]).toMatchObject({ label: 'Ramesh', amount: 280 });
  });
});

describe('bills: discount, guest, payment, shifts', () => {
  const items = buildItems([{ menuItemId: 'thali-full', quantity: 2 }, { menuItemId: 'extra', quantity: 1, unitPrice: 20 }], menu).items; // 280
  it('order number has its shift in front', () => expect([billNumber(7, 1), billNumber(99, 2), billNumber(100, 3)]).toEqual(['S1-07', 'S2-99', 'S3-100']));
  it('prices: discount and guest', () => {
    expect(priceOrder(items, 30)).toEqual({ subtotal: 280, discount: 30, total: 250 });
    expect(priceOrder(items, 0, true)).toEqual({ subtotal: 280, discount: 0, total: 0 });
    expect(() => priceOrder(items, 300)).toThrow(HttpError);
    expect(() => priceOrder(items, -1)).toThrow(HttpError);
    expect(() => priceOrder(items, 1.234)).toThrow(HttpError);
  });
  it('edited rates are allowed only with override', () => {
    expect(buildItems([{ menuItemId: 'thali-full', quantity: 1, unitPrice: 99 }], menu).items[0]!.unitPrice).toBe(130);
    expect(buildItems([{ menuItemId: 'thali-full', quantity: 1, unitPrice: 99 }], menu, 'nonac', { override: true }).items[0]!.unitPrice).toBe(99);
  });
  it('shifts split at 5 PM', () => {
    expect(shiftOf('09:30:00')).toBe(1); expect(shiftOf('16:59:59')).toBe(1);
    expect(shiftOf('17:00:00')).toBe(2); expect(shiftOf('23:59:00')).toBe(2);
  });
  const paid = order({ id: 'p', items, ...priceOrder(items, 30), payment: 'cash', priceCategory: 'ac' });
  const online = order({ id: 'o', items, ...priceOrder(items), payment: 'online', time: '19:00:00' });
  const guest = order({ id: 'g', items, ...priceOrder(items, 0, true), guest: true });
  const unpaid = order({ id: 'u', items, ...priceOrder(items), time: '20:00:00' });
  it('summary reconciles: gross − discount − guest = billed = cash + online + unpaid', () => {
    const s = summarize([paid, online, guest, unpaid]);
    expect(s).toMatchObject({ grossAmount: 1120, discountAmount: 30, discountOrders: 1, discountThalis: 2, guestCount: 1, guestAmount: 280, guestThalis: 2,
      totalAmount: 810, cashAmount: 250, onlineAmount: 280, unpaidAmount: 280, thaliCount: 8 });
    expect(s.byShift.map((b) => [b.key, b.orders, b.amount])).toEqual([['1', 2, 250], ['2', 2, 560]]);
    expect(s.byCategory.find((b) => b.key === 'ac')).toMatchObject({ orders: 1, amount: 250, thalis: 2, discount: 30 });
  });
  it('day totals by difference equal a full recompute (incl. per shift)', () => {
    let day = applyToDay(undefined, null, paid);
    day = applyToDay(day, null, online);
    day = applyToDay(day, null, unpaid);
    const settled = { ...unpaid, payment: 'online' as const };
    day = applyToDay(day, unpaid, settled);
    const guestNow = { ...paid, ...priceOrder(items, 30, true), guest: true, payment: null };
    day = applyToDay(day, paid, guestNow);
    const full = daySummary([guestNow, online, settled]);
    for (const k of ['totalAmount', 'cashAmount', 'onlineAmount', 'unpaidAmount', 'guestAmount', 'discountAmount', 'orderCount', 'thaliCount'] as const) {
      expect(day[k], k).toBe(full[k]);
      expect(day.shifts['2']![k], `shift2 ${k}`).toBe(full.shifts['2']![k]);
    }
    expect(day.shifts['1']!.totalAmount).toBe(0);
  });
  it('merges older stored totals that lack the new fields', () => {
    const old = { ...summarize([paid]) } as Record<string, unknown>;
    delete old.cashAmount; delete old.byShift;
    expect(mergeDay(old as never, summarize([paid])).cashAmount).toBe(250);
  });
});

describe('per-hall menu', () => {
  const hallMenu = new Map<string, MenuItem>([
    ['ac-only', { id: 'ac-only', name: 'AC Special', price: 200, acPrice: 220, type: 'fixed', isThali: true, active: true, hideNonac: true }],
    ['both', { id: 'both', name: 'Thali', price: 130, acPrice: 150, type: 'fixed', isThali: true, active: true }],
  ]);
  it('each hall has its own price', () => {
    expect(buildItems([{ menuItemId: 'both', quantity: 1 }], hallMenu, 'ac').items[0]!.unitPrice).toBe(150);
    expect(buildItems([{ menuItemId: 'both', quantity: 1 }], hallMenu, 'nonac').items[0]!.unitPrice).toBe(130);
  });
  it('an item hidden in a hall cannot be ordered there', () => {
    expect(buildItems([{ menuItemId: 'ac-only', quantity: 1 }], hallMenu, 'ac').total).toBe(220);
    expect(() => buildItems([{ menuItemId: 'ac-only', quantity: 1 }], hallMenu, 'nonac')).toThrow(/not on the Non-AC Hall menu/);
  });
});

describe('daily / monthly / yearly closing', () => {
  const items = buildItems([{ menuItemId: 'thali-full', quantity: 2 }], menu).items; // 260
  const ac = order({ id: 'a', items, ...priceOrder(items), payment: 'cash', priceCategory: 'ac', time: '12:00:00' });
  const non = order({ id: 'n', items, ...priceOrder(items, 10), payment: 'online', priceCategory: 'nonac', time: '19:00:00' });
  it('running day totals keep a per-hall split equal to the bills', () => {
    let day = applyToDay(undefined, null, ac); day = applyToDay(day, null, non);
    expect(day.halls?.ac).toMatchObject({ orderCount: 1, totalAmount: 260, cashAmount: 260 });
    expect(day.halls?.nonac).toMatchObject({ orderCount: 1, totalAmount: 250, onlineAmount: 250, discountAmount: 10 });
    expect(daySummary([ac, non]).halls?.ac?.totalAmount).toBe(260);
  });
  it('closing a day adds expenses and opening cash (per item, per shift)', () => {
    const d = withDayExtras(daySummary([ac, non]), [{ description: 'Milk', amount: 100, time: '09:00' }, { description: 'Milk', amount: 50, time: '18:30' }, { description: 'Gas', amount: 900, time: '10:00' }], [{ shift: 1, amount: 2000 }]);
    expect(d).toMatchObject({ expensesTotal: 1050, openingCash: 2000, expensesByShift: { 1: 1000, 2: 50 }, openingCashByShift: { 1: 2000 } });
    expect(d.expenseItems).toEqual([{ name: 'Gas', amount: 900 }, { name: 'Milk', amount: 150 }]);
  });
  it('days → month → year keep every total', () => {
    const d1 = withDayExtras(daySummary([ac]), [{ description: 'Milk', amount: 100, time: '09:00' }], [{ shift: 1, amount: 500 }]);
    const d2 = withDayExtras(daySummary([non]), [{ description: 'Milk', amount: 40, time: '09:00' }], []);
    const month = mergePeriods(mergePeriods(undefined, d1), d2);
    const year = mergePeriods(mergePeriods(undefined, month), month);
    expect(month).toMatchObject({ orderCount: 2, totalAmount: 510, cashAmount: 260, onlineAmount: 250, thaliCount: 4, expensesTotal: 140, openingCash: 500 });
    expect(month.expenseItems).toEqual([{ name: 'Milk', amount: 140 }]);
    expect(month.halls?.ac?.totalAmount).toBe(260);
    expect(year).toMatchObject({ orderCount: 4, totalAmount: 1020, expensesTotal: 280, openingCash: 1000 });
    expect(year.halls?.nonac?.discountAmount).toBe(20);
  });
  it('table numbers: T1… per hall; old A1 / 1 labels converted, own names kept', () => {
    expect(normalizeTableLabels([{ label: 'A1' }, { label: 'A3' }, { label: 'T1' }, { label: 'VIP' }, { label: '2' }]).map((t) => t.label)).toEqual(['T2', 'T3', 'T1', 'VIP', 'T4']);
  });
});

describe('IST time', () => {
  it('formats in Asia/Kolkata', () => {
    expect(istParts(new Date('2026-11-14T20:00:00Z'))).toEqual({ date: '2026-11-15', time: '01:30:00' });
  });
  it('builds half-open ranges', () => {
    const r = istRange('2026-11-15', '2026-11-15');
    expect(r.start.toISOString()).toBe('2026-11-14T18:30:00.000Z');
    expect(r.end.toISOString()).toBe('2026-11-15T18:30:00.000Z');
    const t = istRange('2026-11-15', '2026-11-15', '12:00', '14:30');
    expect(t.start.toISOString()).toBe('2026-11-15T06:30:00.000Z');
    expect(t.end.toISOString()).toBe('2026-11-15T09:01:00.000Z');
  });
  it('adds days across months', () => expect(addDays('2026-03-01', -1)).toBe('2026-02-28'));
});

describe('security', () => {
  it('hashes and verifies passwords (no plaintext in hash)', async () => {
    const h = await hashPassword('Secret#123');
    expect(h).toMatch(/^scrypt\$32768\$8\$1\$/);
    expect(h).not.toContain('Secret');
    expect(await verifyPassword('Secret#123', h)).toBe(true);
    expect(await verifyPassword('secret#123', h)).toBe(false);
    expect(await verifyPassword('x', 'garbage')).toBe(false);
    expect(await hashPassword('Secret#123')).not.toBe(h); // salted
  });
  it('builds a hardened cookie and parses it', () => {
    const c = sessionCookie('abc', 60);
    expect(c).toContain('HttpOnly'); expect(c).toContain('Secure'); expect(c).toContain('SameSite=Strict');
    expect(parseCookies('a=1; __session=tok%3D; b=2').__session).toBe('tok=');
  });
  it('safeEqual', () => { expect(safeEqual('ab', 'ab')).toBe(true); expect(safeEqual('ab', 'abc')).toBe(false); });
});

import { mergeSummaries, addMonths } from '../../src/retention.js';
describe('monthly retention math', () => {
  it('addMonths crosses years', () => {
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2026-11', -12)).toBe('2025-11');
  });
  it('merges summaries by key without float drift', () => {
    const a = summarize([order({ id: 'a', ...buildItems([{ menuItemId: 'thali-full', quantity: 1 }, { menuItemId: 'extra', quantity: 1, unitPrice: 0.1 }], menu) })]);
    const b = summarize([order({ id: 'b', ...buildItems([{ menuItemId: 'thali-full', quantity: 2 }, { menuItemId: 'extra', quantity: 1, unitPrice: 0.2 }], menu), waiterId: 'w2', waiterName: 'S' })]);
    const m = mergeSummaries(a, b);
    expect(m).toMatchObject({ orderCount: 2, totalAmount: 390.3, thaliCount: 3, extraAmount: 0.3 });
    expect(m.byItem.find((i) => i.menuItemId === 'thali-full')).toMatchObject({ quantity: 3, amount: 390 });
    expect(m.byWaiter).toHaveLength(2);
    expect(m.byDay).toMatchObject([{ key: '2026-11-15', label: '2026-11-15', orders: 2, amount: 390.3 }]);
    expect(mergeSummaries(undefined, a)).toBe(a);
  });
});

describe('AC / Non-AC pricing', () => {
  const m2 = new Map(menu);
  m2.set('thali-full', { ...menu.get('thali-full')!, acPrice: 150 });
  it('uses acPrice in AC hall, base price otherwise, and falls back when acPrice is null', () => {
    expect(buildItems([{ menuItemId: 'thali-full', quantity: 2 }], m2, 'ac').total).toBe(300);
    expect(buildItems([{ menuItemId: 'thali-full', quantity: 2 }], m2, 'nonac').total).toBe(260);
    expect(buildItems([{ menuItemId: 'thali-small', quantity: 1 }], m2, 'ac').total).toBe(50);
    expect(buildItems([{ menuItemId: 'extra', quantity: 1, unitPrice: 15 }], m2, 'ac').total).toBe(15);
  });
  it('summarizes by hall', () => {
    const s = summarize([
      order({ id: 'a', ...buildItems([{ menuItemId: 'thali-full', quantity: 1 }], m2, 'ac'), priceCategory: 'ac' }),
      order({ id: 'b', ...buildItems([{ menuItemId: 'thali-full', quantity: 1 }], m2) }),
    ]);
    expect(s.byCategory).toMatchObject([
      { key: 'ac', label: 'AC Hall', orders: 1, amount: 150 },
      { key: 'nonac', label: 'Non-AC Hall', orders: 1, amount: 130 },
    ]);
  });
});
