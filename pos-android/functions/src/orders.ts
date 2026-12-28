import { istParts, addDays } from './time.js';

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export interface MenuItem {
  id: string; name: string; price: number; type: 'fixed' | 'custom';
  isThali: boolean; active: boolean; description?: string; sort?: number;
  /** Price in AC hall; null/undefined = same as `price` (Non-AC). */
  acPrice?: number | null;
  /** Hidden in that hall's menu (each hall has its own list and prices). Missing = shown. */
  hideAc?: boolean; hideNonac?: boolean;
}
/** Is this item on the menu of this hall? */
export const inHall = (m: Pick<MenuItem, 'hideAc' | 'hideNonac'>, hall: PriceCategory) => !(hall === 'ac' ? m.hideAc : m.hideNonac);
export type PriceCategory = 'ac' | 'nonac';
export type Payment = 'cash' | 'online';
export const CATEGORY_LABEL: Record<PriceCategory, string> = { ac: 'AC Hall', nonac: 'Non-AC Hall' };
export interface LineInput { menuItemId: string; quantity: number; unitPrice?: number; description?: string }
export interface OrderItem {
  menuItemId: string; name: string; type: 'fixed' | 'custom'; isThali: boolean;
  quantity: number; unitPrice: number; amount: number; description: string;
}
export interface Order {
  id: string; billNo: string; date: string; time: string;
  waiterId: string; waiterName: string; tableId: string; tableLabel: string;
  /** Payable amount: items − discount (0 for a guest bill). */
  total: number;
  items: OrderItem[]; status: 'confirmed' | 'billed' | 'cancelled';
  createdAt: string; printCount?: number; cancelReason?: string; offline?: boolean; conflict?: boolean;
  priceCategory?: PriceCategory;
  /** Shift it counts in (its `date` is the hotel's day: a 12:30 AM bill of a late Shift 2 keeps the previous date). */
  shift?: Shift;
  /** Sum of the items before discount (older orders: missing → same as total). */
  subtotal?: number; discount?: number; guest?: boolean; payment?: Payment | null;
  /** Guest bill: guest's name / remark (optional). */
  guestName?: string;
  /** Split table part: persons + who they are. Merged bill: every table it covers. */
  persons?: number; seatName?: string; tableIds?: string[]; orderNo?: number;
  /** Parcel / take-away (no table). Counted in all totals like any bill, plus parcelCount/parcelAmount. */
  parcel?: boolean;
  /** Table marked free by hand while this bill was not printed (who / when). */
  freedAt?: string | null; freedBy?: string; freedByName?: string;
}

const MAX_PRICE = 100_000;
const isTwoDecimals = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;

/** Order number printed on the bill: 1, 2, 3 … restarting with every shift (see nextOrderNo). */
export const billNumber = (seq: number, _date?: string, _time?: string) => String(seq);

// ---- shifts: times set by the admin (default Shift 1 10 AM – 4 PM, Shift 2 6 PM – midnight). ----
// Shift 2 may end after midnight (e.g. 1 AM): bills until then still belong to the previous day's Shift 2.
export type Shift = 1 | 2;
/** [start, end] as HH:mm. Shift 2's end may be earlier than its start = it ends after midnight. */
export interface ShiftTimes { s1: [string, string]; s2: [string, string] }
export const DEFAULT_SHIFT_TIMES: ShiftTimes = { s1: ['10:00', '16:00'], s2: ['18:00', '00:00'] };
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** Valid times, or null: Shift 1 inside one day, Shift 2 after Shift 1, and Shift 2 ending before Shift 1 starts. */
export function checkShiftTimes(t: unknown): ShiftTimes | null {
  const x = t as ShiftTimes | undefined;
  if (![x?.s1?.[0], x?.s1?.[1], x?.s2?.[0], x?.s2?.[1]].every((v) => typeof v === 'string' && HHMM.test(v))) return null;
  const [a, b] = x!.s1, [c, d] = x!.s2;
  const wraps = d <= c; // ends after midnight (00:00 = midnight)
  return a < b && b <= c && (!wraps || d <= a) ? { s1: [a, b], s2: [c, d] } : null;
}
// ponytail: one module-level setting (this app has one hotel); set from hotel settings on every device.
let times: ShiftTimes = DEFAULT_SHIFT_TIMES;
const KEY = 'srbh.shiftTimes';
try { times = checkShiftTimes(JSON.parse(globalThis.localStorage?.getItem(KEY) ?? 'null')) ?? times; } catch { /* no storage */ }
export const shiftTimes = () => times;
export function setShiftTimes(t: unknown) {
  times = checkShiftTimes(t) ?? DEFAULT_SHIFT_TIMES;
  try { globalThis.localStorage?.setItem(KEY, JSON.stringify(times)); } catch { /* ignore */ }
}
/** Time the hotel's day starts: Shift 2's end when it runs past midnight, else 00:00. */
export const dayStart = (t = times) => (t.s2[1] <= t.s2[0] ? t.s2[1] : '00:00');
const ampm12 = (t: string) => { const h = Number(t.slice(0, 2)); return `${h % 12 || 12}:${t.slice(3, 5)} ${h < 12 ? 'AM' : 'PM'}`; };
/** "6:00 PM - 1:00 AM" */
export const shiftHours = (s: Shift, t = times) => { const [a, b] = s === 1 ? t.s1 : t.s2; return `${ampm12(a)} - ${ampm12(b)}`; };
export const SHIFTS: Record<Shift, { label: string }> = { 1: { label: 'Shift 1' }, 2: { label: 'Shift 2' } };
/** Shift of a clock time (HH:mm[:ss]): after midnight until the day starts = Shift 2; else the nearer shift (gap split in half). */
export function shiftOf(time: string, t = times): Shift {
  const m = mins(time);
  if (m < mins(dayStart(t))) return 2;
  return m < (mins(t.s1[1]) + mins(t.s2[0])) / 2 ? 1 : 2;
}
/** Is a clock time inside Shift 1 or Shift 2 (as set by the admin)? */
export function inShift(time: string, t = times) {
  const m = mins(time), [a, b] = t.s1.map(mins) as [number, number], [c, d] = t.s2.map(mins) as [number, number];
  return (m >= a && m < b) || (d <= c ? m >= c || m < d : m >= c && m < d);
}
/**
 * The hotel's day + shift right now. `date` moves to the next day only when the day starts (Shift 2's end after
 * midnight), so a 12:30 AM bill of a Shift 2 running till 1 AM keeps yesterday's date. Outside both shifts
 * (`inShift` false) the person chooses: `choices` = the shift just ended and the one coming next (never a future day).
 */
export function bizNow(at = new Date(), t = times) {
  const { time } = istParts(at);
  const date = istParts(new Date(at.getTime() - mins(dayStart(t)) * 60_000)).date;
  const m = mins(time);
  const choices: { date: string; shift: Shift }[] =
    m < mins(t.s1[0]) ? [{ date: addDays(date, -1), shift: 2 }, { date, shift: 1 }] // night / early morning
      : m < mins(t.s2[0]) ? [{ date, shift: 1 }, { date, shift: 2 }] // between the shifts
        : [{ date, shift: 2 }]; // after a Shift 2 that ends before midnight (tomorrow is never offered)
  return { date, time, shift: shiftOf(time, t), inShift: inShift(time, t), choices };
}
export const bizToday = (at = new Date()) => bizNow(at).date;
/** The shift a bill counts in: saved on the bill (newer bills), else from its time. */
export const orderShift = (o: Pick<Order, 'time'> & { shift?: Shift }): Shift => o.shift ?? shiftOf(o.time ?? '00:00');

/** Adds new lines into existing ones (same item + price + note → quantities add up). */
export function mergeItems(a: OrderItem[], b: OrderItem[]) {
  const out = a.map((i) => ({ ...i }));
  for (const n of b) {
    const same = n.type === 'fixed' && out.find((i) => i.menuItemId === n.menuItemId && i.unitPrice === n.unitPrice && i.description === n.description);
    if (same) { same.quantity += n.quantity; same.amount = Math.round(same.unitPrice * 100) * same.quantity / 100; }
    else out.push(n);
  }
  return { items: out, total: out.reduce((s, i) => s + Math.round(i.amount * 100), 0) / 100 };
}

/**
 * Server-authoritative pricing. Money math in integer paise. Snapshots name/price at order time.
 * `override`: an edited bill may change the rate of any line (fixed items normally use the menu price).
 */
export function buildItems(lines: LineInput[], menu: Map<string, MenuItem>, category: PriceCategory = 'nonac', opts: { override?: boolean; allowInactive?: boolean } = {}) {
  if (!lines.length) throw new HttpError(400, 'Order has no items');
  let totalP = 0;
  const items: OrderItem[] = lines.map((l) => {
    const m = menu.get(l.menuItemId);
    if (!m || (!m.active && !opts.allowInactive)) throw new HttpError(400, 'A menu item is no longer available. Refresh the menu.');
    if (!opts.allowInactive && !inHall(m, category)) throw new HttpError(400, `${m.name} is not on the ${CATEGORY_LABEL[category]} menu.`);
    if (!Number.isInteger(l.quantity) || l.quantity < 1 || l.quantity > 500) throw new HttpError(400, 'Invalid quantity');
    const menuPrice = category === 'ac' ? (m.acPrice ?? m.price) : m.price;
    const unit = m.type === 'custom' || (opts.override && l.unitPrice != null) ? l.unitPrice : menuPrice;
    if (unit == null || !(unit > 0) || unit > MAX_PRICE || !isTwoDecimals(unit)) {
      throw new HttpError(400, `Invalid amount for ${m.name}`);
    }
    const unitP = Math.round(unit * 100);
    const amountP = unitP * l.quantity;
    totalP += amountP;
    return {
      menuItemId: m.id, name: m.name, type: m.type, isThali: m.isThali,
      quantity: l.quantity, unitPrice: unitP / 100, amount: amountP / 100,
      description: (l.description ?? '').trim().slice(0, 120),
    };
  });
  return { items, total: totalP / 100 };
}

/** subtotal (items), discount (never more than the items) and the payable total (0 for a guest bill). */
export function priceOrder(items: Pick<OrderItem, 'amount'>[], discount = 0, guest = false) {
  const subP = items.reduce((s, i) => s + Math.round(i.amount * 100), 0);
  if (!Number.isFinite(discount) || discount < 0 || !isTwoDecimals(discount)) throw new HttpError(400, 'Invalid discount');
  const discP = Math.round(discount * 100);
  if (discP > subP) throw new HttpError(400, 'Discount cannot be more than the bill');
  return { subtotal: subP / 100, discount: discP / 100, total: guest ? 0 : (subP - discP) / 100 };
}

/**
 * `extra`: custom amounts ("Extra") that are inside `amount` — shown separately in the shift report.
 * Halls also have the part paid by cash / online (money, extras inside it, thalis) for the shift report.
 */
type PaidPart = { cash?: number; online?: number; extraCash?: number; extraOnline?: number; thalisCash?: number; thalisOnline?: number };
type Bucket = PaidPart & { key: string; label: string; orders: number; amount: number; thalis?: number; discount?: number; extra?: number };
const thalisIn = (o: Order) => o.items.reduce((s, i) => s + (i.isThali ? i.quantity : 0), 0);

/**
 * Aggregates for dashboard + reports. Cancelled orders are counted separately and excluded from totals.
 *   grossAmount    = items of every bill (guest bills included)
 *   discountAmount = discounts on paid bills
 *   guestAmount    = items of guest bills (no money taken)
 *   totalAmount    = grossAmount − discountAmount − guestAmount  (money actually billed)
 *   cash + online + unpaid = totalAmount
 *   parcelCount / parcelAmount = parcel bills and their billed amount (already inside totalAmount / grossAmount)
 */
export function summarize(orders: Order[]) {
  const live = orders.filter((o) => o.status !== 'cancelled');
  const byItem = new Map<string, { menuItemId: string; name: string; isThali: boolean; type: string; quantity: number; amount: number }>();
  const add = (m: Map<string, Bucket>, key: string, label: string, amt: number, thalis = 0, disc = 0, more: PaidPart & { extra?: number } = {}) => {
    const b = m.get(key) ?? { key, label, orders: 0, amount: 0, thalis: 0, discount: 0 };
    b.orders += 1; b.amount += amt; b.thalis = (b.thalis ?? 0) + thalis; b.discount = (b.discount ?? 0) + disc; m.set(key, b);
    for (const [k, v] of Object.entries(more) as [keyof typeof more, number][]) b[k] = (b[k] ?? 0) + v;
  };
  const byDay = new Map<string, Bucket>(), byWaiter = new Map<string, Bucket>(), byTable = new Map<string, Bucket>(), byCategory = new Map<string, Bucket>(), byHour = new Map<string, Bucket>(), byShift = new Map<string, Bucket>();
  let totalP = 0, extraP = 0, thalis = 0, grossP = 0, discP = 0, discOrders = 0, discThalis = 0, guestCount = 0, guestP = 0, guestThalis = 0, cashP = 0, onlineP = 0, unpaidP = 0, parcelCount = 0, parcelP = 0;
  for (const o of live) {
    const guest = !!o.guest;
    const subP = Math.round((o.subtotal ?? o.total) * 100);
    const dP = guest ? 0 : Math.round((o.discount ?? 0) * 100);
    const oP = guest ? 0 : Math.round(o.total * 100);
    const th = thalisIn(o);
    totalP += oP; grossP += subP;
    if (guest) { guestCount++; guestP += subP; guestThalis += th; }
    if (o.parcel) { parcelCount++; parcelP += oP; }
    if (dP > 0) { discP += dP; discOrders++; discThalis += th; }
    if (oP > 0) { if (o.payment === 'cash') cashP += oP; else if (o.payment === 'online') onlineP += oP; else unpaidP += oP; }
    add(byDay, o.date, o.date, oP, th, dP); add(byWaiter, o.waiterId, o.waiterName, oP, th, dP);
    if (o.tableId) add(byTable, o.tableId, o.tableLabel, oP, th, dP);
    const cat = o.priceCategory ?? 'nonac';
    // Never more than what was billed (discount bigger than the thalis, guest bill), so hall − extra + extra = the bill.
    const exP = Math.min(oP, o.items.reduce((s, i) => s + (i.type === 'custom' ? Math.round(i.amount * 100) : 0), 0));
    const cash = oP > 0 && o.payment === 'cash' ? 1 : 0, online = oP > 0 && o.payment === 'online' ? 1 : 0;
    add(byCategory, cat, CATEGORY_LABEL[cat], oP, th, dP, { extra: exP, cash: cash * oP, online: online * oP, extraCash: cash * exP, extraOnline: online * exP, thalisCash: cash * th, thalisOnline: online * th });
    const sh = orderShift(o);
    add(byShift, String(sh), SHIFTS[sh].label, oP, th, dP);
    const h = (o.time ?? '00').slice(0, 2);
    add(byHour, h, `${h}:00`, oP, th, dP);
    for (const it of o.items) {
      const aP = Math.round(it.amount * 100);
      const b = byItem.get(it.menuItemId) ?? { menuItemId: it.menuItemId, name: it.name, isThali: it.isThali, type: it.type, quantity: 0, amount: 0 };
      b.quantity += it.quantity; b.amount += aP; byItem.set(it.menuItemId, b);
      if (it.isThali) thalis += it.quantity;
      if (it.type === 'custom') extraP += aP;
    }
  }
  const MONEY = ['amount', 'discount', 'extra', 'cash', 'online', 'extraCash', 'extraOnline'];
  const rupees = <T extends { amount: number }>(x: T): T => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, MONEY.includes(k) ? (v as number) / 100 : v])) as T;
  return {
    orderCount: live.length,
    cancelledCount: orders.length - live.length,
    totalAmount: totalP / 100,
    thaliCount: thalis,
    extraAmount: extraP / 100,
    grossAmount: grossP / 100,
    discountAmount: discP / 100,
    discountOrders: discOrders,
    discountThalis: discThalis,
    guestCount,
    guestAmount: guestP / 100,
    guestThalis,
    cashAmount: cashP / 100,
    onlineAmount: onlineP / 100,
    unpaidAmount: unpaidP / 100,
    parcelCount,
    parcelAmount: parcelP / 100,
    byItem: [...byItem.values()].map(rupees).sort((a, b) => b.amount - a.amount),
    byDay: [...byDay.values()].map(rupees).sort((a, b) => a.key.localeCompare(b.key)),
    byWaiter: [...byWaiter.values()].map(rupees).sort((a, b) => b.amount - a.amount),
    byTable: [...byTable.values()].map(rupees).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })),
    byCategory: [...byCategory.values()].map(rupees).sort((a, b) => a.key.localeCompare(b.key)),
    byHour: [...byHour.values()].map(rupees).sort((a, b) => a.key.localeCompare(b.key)),
    byShift: [...byShift.values()].map(rupees).sort((a, b) => a.key.localeCompare(b.key)),
  };
}

export const HOTEL_NAME = 'Shree Ram Bharose Hindu Hotel';

/** Backup/export JSON shape (matches the spec's example). */
export const toExportJson = (orders: Order[], fromDate: string, toDate: string) => ({
  hotel: HOTEL_NAME,
  exportDate: new Date().toISOString(),
  fromDate, toDate,
  transactions: orders.map((o) => ({
    orderId: o.id, billNo: o.billNo, date: o.date, time: o.time, waiterId: o.waiterId, waiterName: o.waiterName,
    tableNumber: o.tableLabel, hall: CATEGORY_LABEL[o.priceCategory ?? 'nonac'], status: o.status, createdAt: o.createdAt,
    items: o.items.map((i) => ({ menuItemId: i.menuItemId, name: i.name, quantity: i.quantity, price: i.unitPrice, amount: i.amount, description: i.description })),
    subtotal: o.subtotal ?? o.total, discount: o.discount ?? 0, guest: !!o.guest, payment: o.payment ?? null,
    totalAmount: o.total,
  })),
});

// ---- summary merging (dashboard per-day totals, monthly roll-up) ----
export type Summary = ReturnType<typeof summarize>;
type Row = { amount: number } & Record<string, unknown>;
export function addMonths(month: string, n: number) {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

const r2 = (x: number) => Math.round(x * 100) / 100;
function mergeRows<T extends Row>(a: T[] | undefined, b: T[] | undefined, key: keyof T, counters: (keyof T)[]): T[] {
  const m = new Map<unknown, T>((a ?? []).map((r) => [r[key], { ...r }]));
  for (const r of b ?? []) {
    const cur = m.get(r[key]);
    if (!cur) { m.set(r[key], { ...r }); continue; }
    for (const c of counters) if (cur[c] !== undefined || r[c] !== undefined) (cur[c] as number) = r2(((cur[c] as number) ?? 0) + ((r[c] as number) ?? 0));
  }
  return [...m.values()];
}
const SCALARS = ['orderCount', 'cancelledCount', 'totalAmount', 'thaliCount', 'extraAmount', 'grossAmount', 'discountAmount', 'discountOrders',
  'discountThalis', 'guestCount', 'guestAmount', 'guestThalis', 'cashAmount', 'onlineAmount', 'unpaidAmount', 'parcelCount', 'parcelAmount'] as const;
const BUCKET_COUNTERS = ['orders', 'amount', 'thalis', 'discount', 'extra', 'cash', 'online', 'extraCash', 'extraOnline', 'thalisCash', 'thalisOnline'] as const;

/** Adds summary `b` into `a` (both shaped like summarize(); older stored docs may miss newer fields). */
export function mergeSummaries(a: Summary | undefined, b: Summary): Summary {
  if (!a) return b;
  const out = Object.fromEntries(SCALARS.map((k) => [k, r2((a[k] ?? 0) + (b[k] ?? 0))])) as Pick<Summary, typeof SCALARS[number]>;
  const buckets = (x: Bucket[] | undefined, y: Bucket[] | undefined) => mergeRows<Bucket>(x, y, 'key', [...BUCKET_COUNTERS]);
  return {
    ...out,
    byItem: mergeRows(a.byItem, b.byItem, 'menuItemId', ['quantity', 'amount']).sort((x, y) => y.amount - x.amount),
    byDay: buckets(a.byDay, b.byDay).sort((x, y) => x.key.localeCompare(y.key)),
    byWaiter: buckets(a.byWaiter, b.byWaiter).sort((x, y) => y.amount - x.amount),
    byTable: buckets(a.byTable, b.byTable).sort((x, y) => x.label.localeCompare(y.label, undefined, { numeric: true })),
    byCategory: buckets(a.byCategory, b.byCategory).sort((x, y) => x.key.localeCompare(y.key)),
    byHour: buckets(a.byHour, b.byHour).sort((x, y) => x.key.localeCompare(y.key)),
    byShift: buckets(a.byShift, b.byShift).sort((x, y) => x.key.localeCompare(y.key)),
  } as Summary;
}

/** False when bills were counted before halls had their cash / online part (then the parts do not add up to the payments). */
export const paidSplitOk = (s: Pick<Summary, 'cashAmount' | 'onlineAmount'> & { byCategory?: PaidPart[] }) =>
  (['cash', 'online'] as const).every((k) => r2((s.byCategory ?? []).reduce((t, b) => t + (b[k] ?? 0), 0)) === r2(s[`${k}Amount`] ?? 0));

const negRow = <T extends object>(r: T): T => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'number' ? -v : v])) as T;
const negate = (s: Summary): Summary => ({
  ...(Object.fromEntries(SCALARS.map((k) => [k, -(s[k] ?? 0)])) as Pick<Summary, typeof SCALARS[number]>),
  byItem: s.byItem.map(negRow), byDay: s.byDay.map(negRow), byWaiter: s.byWaiter.map(negRow), byTable: s.byTable.map(negRow),
  byCategory: s.byCategory.map(negRow), byHour: s.byHour.map(negRow), byShift: s.byShift.map(negRow),
});
/** Drops rows whose counters all went back to zero (after an order moved or was edited). */
const prune = (s: Summary): Summary => {
  const keep = (r: object) => Object.values(r).some((v) => typeof v === 'number' && v !== 0);
  return { ...s, byItem: s.byItem.filter(keep), byDay: s.byDay.filter(keep), byWaiter: s.byWaiter.filter(keep), byTable: s.byTable.filter(keep), byCategory: s.byCategory.filter(keep), byHour: s.byHour.filter(keep), byShift: s.byShift.filter(keep) };
};

/** dailyStats document: the whole day + one summary per shift (shift report for waiters, who cannot read other waiters' bills). */
type ShiftKey = '1' | '2';
/**
 * Totals of a closed period (one day, month or year) — the only thing kept once its bills are deleted:
 * the whole hotel + each hall (+ each shift for a day), expenses (total + per item, per shift) and opening cash.
 */
export type PeriodSummary = Summary & {
  halls?: Partial<Record<PriceCategory, Summary>>;
  expensesTotal?: number; expenseItems?: { name: string; amount: number }[]; expensesByShift?: Partial<Record<ShiftKey, number>>;
  openingCash?: number; openingCashByShift?: Partial<Record<ShiftKey, number>>;
};
/** dailyStats document: the whole day, one summary per shift (shift report for waiters) and per hall. */
export type DaySummary = PeriodSummary & { shifts: Partial<Record<ShiftKey, Summary>>; prints?: Partial<Record<ShiftKey, ShiftPrint[]>> } & OrderCounters;
/** Last order number given out: per shift (`seqs`), and the very last one (`seq`, in shift `seqShift`). */
export interface OrderCounters { seq?: number; seqShift?: Shift; seqs?: Partial<Record<ShiftKey, number>> }
/**
 * The next order number of a shift (every shift starts at 1) and the counters to save with it, in the same transaction.
 * A number is unique within date + shift. Phones still on an older app only know `seq`: they add 1 to it and drop
 * `seqs`. So a shift without its own counter that already has bills continues after `seq`, never on a used number.
 */
export function nextOrderNo(day: Partial<DaySummary> | undefined, shift: Shift): { no: number; counters: Required<OrderCounters> } {
  const last = (s: Shift) => {
    const own = day?.seqs?.[s], sum = day?.shifts?.[s];
    if (own === undefined) return sum ? Math.max(day?.seq ?? 0, (sum.orderCount ?? 0) + (sum.cancelledCount ?? 0)) : 0;
    return day?.seqShift === s ? Math.max(own, day.seq ?? 0) : own;
  };
  const no = last(shift) + 1;
  return { no, counters: { seq: no, seqShift: shift, seqs: { 1: last(1), 2: last(2), [shift]: no } } };
}
/** One print of a shift report: when (ISO time) and who. */
export interface ShiftPrint { at: string; by: string }

const HALL_KEYS: PriceCategory[] = ['ac', 'nonac'];
const hallOf = (o: Order) => o.priceCategory ?? 'nonac';

export function daySummary(orders: Order[]): DaySummary {
  const shifts: DaySummary['shifts'] = {}, halls: NonNullable<DaySummary['halls']> = {};
  for (const s of ['1', '2'] as const) { const os = orders.filter((o) => String(orderShift(o)) === s); if (os.length) shifts[s] = summarize(os); }
  for (const h of HALL_KEYS) { const os = orders.filter((o) => hallOf(o) === h); if (os.length) halls[h] = summarize(os); }
  return { ...summarize(orders), shifts, halls };
}

/**
 * Day totals after one order changed: subtracts the old version, adds the new one (either can be null).
 * Waiters cannot read other waiters' orders, so totals are adjusted by difference instead of recomputed.
 */
export function applyToDay(day: Partial<DaySummary> | undefined, before: Order | null, after: Order | null): DaySummary {
  const step = (cur: Summary | undefined, b: Order | null, a: Order | null) => {
    let s = cur && cur.orderCount !== undefined ? cur : undefined;
    if (b) s = mergeSummaries(s, negate(summarize([b])));
    if (a) s = mergeSummaries(s, summarize([a]));
    return prune(s ?? summarize([]));
  };
  const shifts: DaySummary['shifts'] = { ...(day?.shifts ?? {}) };
  for (const k of ['1', '2'] as const) {
    const b = before && String(orderShift(before)) === k ? before : null;
    const a = after && String(orderShift(after)) === k ? after : null;
    if (b || a) shifts[k] = step(shifts[k], b, a);
  }
  const halls: NonNullable<DaySummary['halls']> = { ...(day?.halls ?? {}) };
  for (const h of HALL_KEYS) {
    const b = before && hallOf(before) === h ? before : null;
    const a = after && hallOf(after) === h ? after : null;
    if (b || a) halls[h] = step(halls[h], b, a);
  }
  const keep = { expensesTotal: day?.expensesTotal, expenseItems: day?.expenseItems, expensesByShift: day?.expensesByShift, openingCash: day?.openingCash, openingCashByShift: day?.openingCashByShift, prints: day?.prints };
  return { ...step(day as Summary | undefined, before, after), shifts, halls, ...Object.fromEntries(Object.entries(keep).filter(([, v]) => v !== undefined)) };
}

const addNum = (a?: number, b?: number) => Math.round(((a ?? 0) + (b ?? 0)) * 100) / 100;
const addMap = <K extends string>(a: Partial<Record<K, number>> = {}, b: Partial<Record<K, number>> = {}) => {
  const out = { ...a } as Partial<Record<K, number>>;
  for (const [k, v] of Object.entries(b) as [K, number][]) out[k] = addNum(out[k], v);
  return out;
};
/** Expense items grouped by name (amounts added). */
export function groupExpenses(items: { name: string; amount: number }[]) {
  const m = new Map<string, number>();
  for (const i of items) m.set(i.name, addNum(m.get(i.name), i.amount));
  return [...m.entries()].map(([name, amount]) => ({ name, amount })).sort((x, y) => y.amount - x.amount);
}
/** Adds period `b` into `a`: totals, halls, expenses and opening cash (shifts are per day only). */
export function mergePeriods(a: PeriodSummary | undefined, b: PeriodSummary): PeriodSummary {
  const base = mergeSummaries(mergeSummaries(summarize([]), a ?? summarize([])), b);
  const halls: NonNullable<PeriodSummary['halls']> = {};
  for (const h of HALL_KEYS) if (a?.halls?.[h] || b.halls?.[h]) halls[h] = mergeSummaries(mergeSummaries(summarize([]), a?.halls?.[h] ?? summarize([])), b.halls?.[h] ?? summarize([]));
  return {
    ...base, halls,
    expensesTotal: addNum(a?.expensesTotal, b.expensesTotal),
    expenseItems: groupExpenses([...(a?.expenseItems ?? []), ...(b.expenseItems ?? [])]),
    openingCash: addNum(a?.openingCash, b.openingCash),
  };
}
/** The shift an expense counts in: chosen when it was added (newer entries), else from its time. */
export const expenseShift = (e: { time: string; shift?: number }): Shift => (e.shift === 1 || e.shift === 2 ? e.shift : shiftOf(e.time));
/** The shift that comes after this one: Shift 1 → Shift 2 the same day, Shift 2 → Shift 1 the next day. */
export const nextShift = (date: string, shift: Shift): { date: string; shift: Shift } => (shift === 1 ? { date, shift: 2 } : { date: addDays(date, 1), shift: 1 });

/** Merging bills: the lowest order number (of the earlier shift) stays, whichever bill the merge was started from. */
export const mergeKeeper = <T extends Pick<Order, 'date' | 'time' | 'shift' | 'orderNo' | 'billNo'>>(bills: T[]): T =>
  [...bills].sort((a, b) => a.date.localeCompare(b.date) || orderShift(a) - orderShift(b) || (a.orderNo ?? Number(a.billNo)) - (b.orderNo ?? Number(b.billNo)))[0]!;
/** One bill out of several (first = the one that stays). Throws when they cannot be one bill. */
export function mergeBills([keep, ...rest]: Order[]) {
  const all = [keep!, ...rest];
  if (new Set(all.map((o) => o.priceCategory ?? 'nonac')).size > 1) throw new HttpError(400, 'Only bills of the same hall can be merged');
  if (new Set(all.map((o) => !!o.guest)).size > 1) throw new HttpError(400, 'A guest bill cannot be merged with a normal bill');
  if (new Set(all.map((o) => !!o.parcel)).size > 1) throw new HttpError(400, 'A parcel bill cannot be merged with a table bill');
  const items = rest.reduce((xs, o) => mergeItems(xs, o.items).items, keep!.items);
  const price = priceOrder(items, all.reduce((s, o) => s + Math.round((o.discount ?? 0) * 100), 0) / 100, !!keep!.guest);
  // Paid the same way → kept; otherwise nobody can tell how the whole bill was paid.
  const payment = all.every((o) => (o.payment ?? null) === (keep!.payment ?? null)) ? keep!.payment ?? null : null;
  const persons = all.reduce((s, o) => s + (o.persons ?? 0), 0);
  return { items, ...price, payment, ...(persons ? { persons } : {}) };
}
/** Splits items off a bill: `take[i]` = how many of line i move to the new bill. Both bills must keep something. */
export function splitItems(items: OrderItem[], take: number[]) {
  const part = (q: (i: OrderItem, k: number) => number) => items.map((i, k) => { const n = q(i, k); return { ...i, quantity: n, amount: Math.round(i.unitPrice * 100) * n / 100 }; }).filter((i) => i.quantity > 0);
  if (items.some((i, k) => !Number.isInteger(take[k] ?? 0) || (take[k] ?? 0) < 0 || (take[k] ?? 0) > i.quantity)) throw new HttpError(400, 'Invalid quantity');
  const moved = part((_, k) => take[k] ?? 0), left = part((i, k) => i.quantity - (take[k] ?? 0));
  if (!moved.length || !left.length) throw new HttpError(400, 'Both bills need at least one item');
  return { moved, left };
}
/** Adds a day's expenses / opening cash entries (before those entries are deleted) to its day totals. */
export function withDayExtras<T extends PeriodSummary>(day: T, expenses: { description: string; amount: number; time: string; shift?: number }[], cash: { shift: number; amount: number }[]): T {
  const byShift = (xs: { amount: number; shift: ShiftKey }[]) => xs.reduce<Partial<Record<ShiftKey, number>>>((m, x) => ({ ...m, [x.shift]: addNum(m[x.shift], x.amount) }), {});
  return {
    ...day,
    expensesTotal: addNum(day.expensesTotal, expenses.reduce((t, e) => addNum(t, e.amount), 0)),
    expenseItems: groupExpenses([...(day.expenseItems ?? []), ...expenses.map((e) => ({ name: e.description, amount: e.amount }))]),
    expensesByShift: addMap(day.expensesByShift, byShift(expenses.map((e) => ({ amount: e.amount, shift: String(expenseShift(e)) as ShiftKey })))),
    openingCash: addNum(day.openingCash, cash.reduce((t, c) => addNum(t, c.amount), 0)),
    openingCashByShift: addMap(day.openingCashByShift, byShift(cash.map((c) => ({ amount: c.amount, shift: String(c.shift) as ShiftKey })))),
  };
}

/**
 * Tables are numbered T1, T2, … in each hall (AC and Non-AC both start at T1; the hall is always shown with the
 * table). Labels from older versions (A1, A2 … or 1, 2 …) become T-numbers, keeping the number when it is free.
 */
export function normalizeTableLabels<T extends { label: string }>(tables: T[]): T[] {
  const isT = (l: string) => /^T\d+$/i.test(l.trim());
  const used = new Set(tables.filter((t) => isT(t.label)).map((t) => t.label.trim().toUpperCase()));
  const legacy = (l: string) => /^A?\d+$/i.test(l.trim());
  return tables.map((t) => {
    if (isT(t.label)) return { ...t, label: t.label.trim().toUpperCase() };
    if (!legacy(t.label)) return t; // a name the admin chose (e.g. "VIP") stays
    let label = `T${Number(t.label.replace(/\D/g, ''))}`;
    for (let n = 1; used.has(label); n++) label = `T${n}`;
    used.add(label);
    return { ...t, label };
  });
}
