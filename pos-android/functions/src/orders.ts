import { istParts, addDays, istToUtc } from './time.js';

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
  /** Shift it counts in (its `date` is the hotel's day: a 12:30 AM bill of a late shift keeps the previous date). */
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
  /** Every print / share of this bill, how often it was shared, and extra prints the admin allowed. */
  prints?: BillPrint[]; shareCount?: number; printExtra?: number;
}
/** One print or share of a bill: when (ISO time), by whom (username), what. */
export interface BillPrint { at: string; by: string; kind: 'desk' | 'customer' | 'share' }

const MAX_PRICE = 100_000;
const isTwoDecimals = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;

/** Order number printed on the bill: S1-01, S1-02 … S1-99, S1-100; Shift 2: S2-01 … (every shift restarts, see nextOrderNo). */
export const billNumber = (seq: number, shift: Shift) => `S${shift}-${String(seq).padStart(2, '0')}`;
/** The running number of a bill in its shift (bills made before "S1-01" have a plain "12"). */
export const billSeq = (o: Pick<Order, 'billNo' | 'orderNo'>) => o.orderNo ?? Number(o.billNo.split('-').at(-1));
/** Typed order numbers: "12 s2-7" → 12, S2-07 (12 = that number in any shift). */
export const orderNumbers = (q: string) => [...new Set((q.toUpperCase().match(/\bS\d+-\d+\b|\b\d+\b/g) ?? [])
  .map((n) => { const [a, b] = n.split('-'); return b ? billNumber(Number(b), Number(a!.slice(1))) : String(Number(n)); }))];
/** Is this the bill meant by one of orderNumbers()? */
export const isOrderNo = (o: Pick<Order, 'billNo' | 'orderNo' | 'time' | 'shift'>, n: string) => (n.startsWith('S') ? billNumber(billSeq(o), orderShift(o)) : String(billSeq(o))) === n;

// ---- shifts: set by the admin (Settings → Shifts), as many as needed. ----
/** A shift's number: given once when it is added and saved on its bills, so it never changes. */
export type Shift = number;
/** One shift. The list is in the order of the hotel's day; times are HH:mm. A shift may run past midnight or lie wholly after it. */
export interface ShiftDef { id: Shift; name?: string; start: string; end: string }
export const DEFAULT_SHIFTS: ShiftDef[] = [{ id: 1, start: '10:00', end: '16:00' }, { id: 2, start: '18:00', end: '00:00' }];
export const MAX_SHIFTS = 10;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY = 1440;
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** Each shift as minutes from 00:00 of the hotel's day: 1 AM – 2 AM after an evening shift = 1500 – 1560. */
function spans(list: ShiftDef[]) {
  let prev = 0;
  return list.map((s) => {
    let a = mins(s.start), b = mins(s.end);
    if (a < prev) a += DAY;
    while (b <= a) b += DAY;
    prev = b;
    return { id: s.id, a, b };
  });
}
/**
 * Valid shifts, or null: every shift starts when or after the one before it ends, and the last one ends before the first
 * starts again. Also reads the older setting { s1: [start, end], s2: [start, end] }.
 */
export function checkShifts(v: unknown): ShiftDef[] | null {
  const old = v as { s1?: string[]; s2?: string[] } | null | undefined;
  const list = (Array.isArray(v) ? v : old?.s1 && old.s2 ? [old.s1, old.s2].map(([start, end], i) => ({ id: i + 1, start, end })) : []) as Partial<ShiftDef>[];
  if (!list.length || list.length > MAX_SHIFTS || new Set(list.map((s) => s?.id)).size < list.length) return null;
  if (!list.every((s) => Number.isInteger(s?.id) && s.id! >= 1 && s.id! <= 99 && [s.start, s.end].every((t) => typeof t === 'string' && HHMM.test(t)))) return null;
  const out = list.map((s) => { const name = String(s.name ?? '').trim().slice(0, 20); return { id: s.id!, ...(name ? { name } : {}), start: s.start!, end: s.end! }; });
  const x = spans(out);
  return x.every((s, i) => !i || s.a >= x[i - 1]!.b) && x.at(-1)!.b <= x[0]!.a + DAY ? out : null;
}
/** The same hours for phones on an older app, which know only Shift 1 and Shift 2 (undefined when they could not read them). */
export function oldShiftTimes(list: ShiftDef[]) {
  const [p, q] = [1, 2].map((id) => list.find((s) => s.id === id));
  return p && q && p.start < p.end && p.end <= q.start && (q.end > q.start || q.end <= p.start) ? { s1: [p.start, p.end], s2: [q.start, q.end] } : undefined;
}
// ponytail: one module-level setting (this app has one hotel); set from hotel settings on every device.
// The clock: a phone with a wrong date or time is corrected by the difference to the server's time (see firebaseBackend syncClock).
let skew = 0;
export const clockSkew = () => skew;
/** Small differences (network delay) are ignored. */
export function setClockSkew(ms: number) { const next = Math.abs(ms) < 30_000 ? 0 : ms; if (next === skew) return; skew = next; watchers.forEach((f) => f()); }
export const hotelNow = () => new Date(Date.now() + skew);
let current: ShiftDef[] = DEFAULT_SHIFTS;
const KEY = 'srbh.shifts';
try { current = checkShifts(JSON.parse(globalThis.localStorage?.getItem(KEY) ?? globalThis.localStorage?.getItem('srbh.shiftTimes') ?? 'null')) ?? current; } catch { /* no storage */ }
const watchers = new Set<() => void>();
/** Told when the admin changed the shifts (every open screen follows at once). */
export const watchShifts = (f: () => void) => { watchers.add(f); return () => { watchers.delete(f); }; };
export const shifts = () => current;
export function setShifts(v: unknown) {
  const next = checkShifts(v) ?? DEFAULT_SHIFTS, text = JSON.stringify(next);
  if (text === JSON.stringify(current)) return;
  current = next;
  try { globalThis.localStorage?.setItem(KEY, text); } catch { /* ignore */ }
  watchers.forEach((f) => f());
}
/** Minutes the hotel's day starts after 00:00: when the last shift ends (2 AM → 120; 11 PM → −60 = the evening before). */
export const dayOffset = (list = current) => spans(list).at(-1)!.b - DAY;
const ampm12 = (t: string) => { const h = Number(t.slice(0, 2)); return `${h % 12 || 12}:${t.slice(3, 5)} ${h < 12 ? 'AM' : 'PM'}`; };
/** "6:00 PM - 1:00 AM" ('' for a shift the admin removed). */
export const shiftHours = (id: Shift, list = current) => { const s = list.find((x) => x.id === id); return s ? `${ampm12(s.start)} - ${ampm12(s.end)}` : ''; };
/** Name on slips and PDFs (English letters only: the printer has no others). */
export const shiftLabel = (id: Shift, list = current) => (list.find((x) => x.id === id)?.name ?? '').replace(/[^\x20-\x7E]/g, '').trim() || `Shift ${id}`;
/** Place in the day, for sorting (removed shifts last). */
export const shiftPos = (id: Shift, list = current) => { const i = list.findIndex((s) => s.id === id); return i < 0 ? 100 + id : i; };
/** Shift of a clock time, for old entries saved without one: the nearer shift (a gap is split in half). */
export function shiftOf(time: string, list = current): Shift {
  const x = spans(list), off = dayOffset(list), m = mins(time) + (mins(time) < off ? DAY : 0);
  return (x.find((s, i) => i === x.length - 1 || m < (s.b + x[i + 1]!.a) / 2) ?? x[0]!).id;
}
export interface ShiftDay { date: string; shift: Shift }
/**
 * The hotel's day + shift for a new bill right now. While a shift is running (`inShift`): that one. Otherwise the NEXT
 * one, never a finished one. `date` is the hotel's day: it moves on when the last shift ends, so with Shift 2 till 1 AM
 * and Shift 3 till 2 AM a bill at 1:30 AM on the 30th is Shift 3 of the 29th. `ended`: the shift that finished last.
 */
export function bizNow(at = hotelNow(), list = current): ShiftDay & { time: string; inShift: boolean; ended: ShiftDay } {
  const { date: today, time } = istParts(at), x = spans(list);
  const date = istParts(new Date(at.getTime() - dayOffset(list) * 60_000)).date;
  const m = mins(time) + (today > date ? DAY : today < date ? -DAY : 0);
  const i = Math.max(0, x.findIndex((s) => m < s.b)); // running, or the next to start
  return { date, time, shift: x[i]!.id, inShift: m >= x[i]!.a, ended: i ? { date, shift: x[i - 1]!.id } : { date: addDays(date, -1), shift: x.at(-1)!.id } };
}
export const bizToday = (at = hotelNow()) => bizNow(at).date;
/** The shift a bill counts in: saved on the bill (newer bills), else from its time. */
export const orderShift = (o: Pick<Order, 'time'> & { shift?: Shift }): Shift => o.shift ?? shiftOf(o.time ?? '00:00');
/** The real calendar date of a bill (its `date` is the hotel's day: a 12:30 AM bill counts in the evening before). */
export function soldOn(o: Pick<Order, 'date' | 'createdAt'>) { const t = new Date(o.createdAt || NaN); return Number.isNaN(t.getTime()) ? o.date : istParts(t).date; }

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
type PaidPart = { cash?: number; online?: number; extraCash?: number; extraOnline?: number; thalisCash?: number; thalisOnline?: number; /** Number of extras (users). */ extras?: number; /** Users: their bills in the AC hall, the Non-AC hall and as parcels (each bill is in one of them). */ ac?: number; nonac?: number; parcel?: number; /** Users: their bills with a discount, and their guest bills. */ discounts?: number; guests?: number };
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
    add(byDay, o.date, o.date, oP, th, dP);
    if (o.tableId) add(byTable, o.tableId, o.tableLabel, oP, th, dP);
    const cat = o.priceCategory ?? 'nonac';
    // Never more than what was billed (discount bigger than the thalis, guest bill), so hall − extra + extra = the bill.
    const exP = Math.min(oP, o.items.reduce((s, i) => s + (i.type === 'custom' ? Math.round(i.amount * 100) : 0), 0));
    add(byWaiter, o.waiterId, o.waiterName, oP, th, dP, { extra: exP, extras: o.items.reduce((s, i) => s + (i.type === 'custom' ? i.quantity : 0), 0), discounts: dP > 0 ? 1 : 0, guests: guest ? 1 : 0, ac: 0, nonac: 0, parcel: 0, [o.parcel ? 'parcel' : cat]: 1 });
    const cash = oP > 0 && o.payment === 'cash' ? 1 : 0, online = oP > 0 && o.payment === 'online' ? 1 : 0;
    add(byCategory, cat, CATEGORY_LABEL[cat], oP, th, dP, { extra: exP, cash: cash * oP, online: online * oP, extraCash: cash * exP, extraOnline: online * exP, thalisCash: cash * th, thalisOnline: online * th });
    const sh = orderShift(o);
    add(byShift, String(sh), shiftLabel(sh), oP, th, dP);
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
const BUCKET_COUNTERS = ['orders', 'amount', 'thalis', 'discount', 'extra', 'cash', 'online', 'extraCash', 'extraOnline', 'thalisCash', 'thalisOnline', 'extras', 'ac', 'nonac', 'parcel', 'discounts', 'guests'] as const;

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

type UserSums = { byWaiter?: Pick<Bucket, 'orders' | 'ac' | 'nonac' | 'parcel' | 'discounts' | 'guests'>[]; discountOrders?: number; guestCount?: number };
/** False when some bills were counted before users had their discount / guest numbers (then they do not add up to the shift's). */
export const userMoreOk = (s: UserSums) => ([['discounts', 'discountOrders'], ['guests', 'guestCount']] as const).every(([k, all]) => (s.byWaiter ?? []).reduce((n, b) => n + (b[k] ?? 0), 0) === (s[all] ?? 0));
/** False when some bills were counted before users had their AC / Non-AC / parcel numbers. */
export const userCountsOk = (s: UserSums) => (s.byWaiter ?? []).every((b) => (b.ac ?? 0) + (b.nonac ?? 0) + (b.parcel ?? 0) === b.orders);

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
type ShiftKey = string;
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
export type DaySummary = PeriodSummary & { shifts: Partial<Record<ShiftKey, Summary>>; prints?: Partial<Record<ShiftKey, ShiftPrint[]>>; /** Round off added to (+) or taken off (−) the shift's cash in hand. */ cashAdjust?: Partial<Record<ShiftKey, number>>; /** Sale time (ISO) of the shift's first bill. */ starts?: Partial<Record<ShiftKey, string>> } & OrderCounters;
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
  return { no, counters: { seq: no, seqShift: shift, seqs: { ...Object.fromEntries([...new Set(['1', '2', ...Object.keys(day?.seqs ?? {}), ...Object.keys(day?.shifts ?? {})])].map((s) => [s, last(Number(s))])), [shift]: no } } };
}
/** One print of a shift report: when (ISO time), who, and whether an admin printed it (does not count for the waiters' limit). */
export interface ShiftPrint { at: string; by: string; admin?: boolean; /** Username. */ user?: string; /** Sent as PDF / WhatsApp instead of printed. */ kind?: 'pdf' | 'whatsapp' }
/** Shift end: the last time a waiter printed the report; if none did, the first print by the admin (a later reprint changes nothing). */
export const shiftEnd = (prints: ShiftPrint[] = []) => (prints.filter((p) => !p.admin).map((p) => p.at).sort().at(-1) ?? prints.map((p) => p.at).sort()[0]) || null;
/** Planned start and end of a shift of a day (undefined: a shift the admin removed). */
const planned = (date: string, shift: Shift, list = current) => { const s = spans(list).find((x) => x.id === shift), at = (m: number) => new Date(istToUtc(date).getTime() + m * 60_000).toISOString(); return s && { from: at(s.a), to: at(s.b) }; };
/** Shift times stay inside their own day. A bill taken the evening before does not start the shift there: its planned start counts. */
export const startIn = (at: string | null, date: string, shift: Shift) => (at && istParts(new Date(at)).date < date ? planned(date, shift)?.from ?? at : at);
/** Shift end, never later than the start of the next shift (`next`) or of the next day: a report given (again) after that does not move it. */
export const endIn = (prints: ShiftPrint[], date: string, shift: Shift, next?: string) => {
  const end = shiftEnd(prints), day = new Date(istToUtc(addDays(date, 1)).getTime() + spans(current)[0]!.a * 60_000).toISOString(), limit = next && next < day ? next : day;
  if (!end || end <= limit) return end;
  const to = planned(date, shift)?.to ?? limit;
  return shiftEnd(prints.filter((p) => p.at <= limit)) ?? (to < limit ? to : limit);
};
/** Prints and shares by waiters that count for their limit: a shift the admin opened again starts from 0. */
export const waiterPrints = (prints: ShiftPrint[] = [], reopenedAt = '') => prints.filter((p) => !p.admin && p.at > reopenedAt).length;
/** Closed shift: a waiter's shift report closes it, only the admin opens it again. One document per day, keyed by shift. */
export interface ShiftLock { on: boolean; at: string; by: string; reopenedAt?: string; reopenedBy?: string; /** Who gave the report, when its lock was added later (lostLocks). */ given?: string }
export type DayLocks = Partial<Record<ShiftKey, ShiftLock>>;
export const isLocked = (locks: DayLocks | undefined, shift: Shift) => !!locks?.[shift]?.on;
/** Where a new bill goes: this shift, or when it is closed the next open one of the same day; null = the whole day is closed. */
export const openShift = (n: ShiftDay, locks: DayLocks | undefined, list = current): Shift | null =>
  (!isLocked(locks, n.shift) ? n.shift : list.slice(Math.max(0, list.findIndex((s) => s.id === n.shift)) + 1).find((s) => !isLocked(locks, s.id))?.id ?? null);
/** The hotel day `n` is in; the day before stays open after its last shift until the first shift of the new day starts. */
export const dayOpen = (date: string, n: Pick<ReturnType<typeof bizNow>, 'date' | 'inShift' | 'ended'> = bizNow()) => date === n.date || (!n.inShift && date === n.ended.date);
/** Shifts a waiter may still enter cash or expenses for: the one new bills go to, the running one and the one that just ended (never an earlier day). */
export const waiterShifts = (locks?: DayLocks, n = bizNow()): ShiftDay[] => [{ date: n.date, shift: openShift(n, locks) ?? n.shift }, { date: n.date, shift: n.shift }, ...(dayOpen(n.ended.date, n) ? [n.ended] : [])];
/** Bills were taken in this shift. */
export const hasBills = (day: Partial<DaySummary> | undefined, shift: Shift) => { const s = day?.shifts?.[shift]; return !!s && (s.orderCount ?? 0) + (s.cancelledCount ?? 0) > 0; };
/** Completed: its report was given or the admin closed it (also when opened again since); a shift without bills needs none. */
export const shiftDone = (day: Partial<DaySummary> | undefined, locks: DayLocks | undefined, shift: Shift) => !hasBills(day, shift) || !!locks?.[shift] || waiterPrints(day?.prints?.[shift]) > 0;
/** Shifts before the one running (or coming) that still have to be closed: earlier today and the day before. */
export const toClose = (days: Record<string, Partial<DaySummary> | undefined>, locks: Record<string, DayLocks | undefined>, n: ShiftDay = bizNow(), list = current): ShiftDay[] =>
  [addDays(n.date, -1), n.date].flatMap((date) => list.filter((s) => (date < n.date || list.findIndex((x) => x.id === s.id) < list.findIndex((x) => x.id === n.shift)) && !shiftDone(days[date], locks[date], s.id)).map((s) => ({ date, shift: s.id })));
/**
 * Shifts whose report was given without closing them (printed by an app older than v2.21): they are closed afterwards.
 * An admin's print counts only when the next shift of the day already has bills. A shift the admin opened again stays open.
 */
export const lostLocks = (day: Partial<DaySummary> | undefined, locks: DayLocks | undefined, date: string) =>
  Object.entries(day?.prints ?? {}).flatMap(([k, prints]) => {
    const shift = Number(k), last = prints?.at(-1), after = nextShift(date, shift);
    return last && !locks?.[shift] && (waiterPrints(prints) > 0 || (after.date === date && hasBills(day, after.shift))) ? [{ shift, at: last.at, by: last.user ?? last.by }] : [];
  });
/** Its start time has come (also a shift that is over). Before that, the first bill starts it. */
export const clockStarted = (s: ShiftDay, n = bizNow()) => s.date < n.date || (s.date === n.date && (shiftPos(s.shift) < shiftPos(n.shift) || (s.shift === n.shift && n.inShift)));
export const sameShift = (a: ShiftDay, b: ShiftDay) => a.date === b.date && a.shift === b.shift;
/** Order numbers 1 … `last` that no bill has. */
export const missingNos = (last: number, have: number[]) => { const s = new Set(have); return Array.from({ length: last }, (_, i) => i + 1).filter((n) => !s.has(n)); };
/** Shift start = first bill: kept with the day. Unknown when the shift already had bills before starts were noted. */
export const withStart = (day: Partial<DaySummary> | undefined, shift: Shift, at: string): DaySummary['starts'] => {
  const cur = day?.starts?.[shift], had = day?.shifts?.[shift];
  return !cur && had ? day?.starts : { ...day?.starts, [shift]: cur && cur < at ? cur : at };
};

const HALL_KEYS: PriceCategory[] = ['ac', 'nonac'];
const hallOf = (o: Order) => o.priceCategory ?? 'nonac';

export function daySummary(orders: Order[]): DaySummary {
  const shifts: DaySummary['shifts'] = {}, halls: NonNullable<DaySummary['halls']> = {};
  for (const s of new Set(orders.map((o) => String(orderShift(o))))) { const os = orders.filter((o) => String(orderShift(o)) === s); if (os.length) shifts[s] = summarize(os); }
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
  for (const k of new Set([before, after].flatMap((o) => (o ? [String(orderShift(o))] : [])))) {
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
  const keep = { expensesTotal: day?.expensesTotal, expenseItems: day?.expenseItems, expensesByShift: day?.expensesByShift, openingCash: day?.openingCash, openingCashByShift: day?.openingCashByShift, prints: day?.prints, cashAdjust: day?.cashAdjust, starts: day?.starts };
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
export const expenseShift = (e: { time: string; shift?: number }): Shift => (Number.isInteger(e.shift) && e.shift! >= 1 && e.shift! <= 99 ? e.shift! : shiftOf(e.time));
/** The shift before this one: the one before it in the day; for the first one the last of the day before. */
export function prevShift(date: string, shift: Shift, list = current): ShiftDay {
  const i = list.findIndex((s) => s.id === shift);
  return i > 0 ? { date, shift: list[i - 1]!.id } : { date: addDays(date, -1), shift: list.at(-1)!.id };
}
/** The shift that comes after this one: the next of the day; after the last one the first of the next day. */
export function nextShift(date: string, shift: Shift, list = current): ShiftDay {
  const i = list.findIndex((s) => s.id === shift), n = i < 0 ? undefined : list[i + 1];
  return n ? { date, shift: n.id } : { date: addDays(date, 1), shift: list[0]!.id };
}

/** Merging bills: the lowest order number (of the earlier shift) stays, whichever bill the merge was started from. */
export const mergeKeeper = <T extends Pick<Order, 'date' | 'time' | 'shift' | 'orderNo' | 'billNo'>>(bills: T[]): T =>
  [...bills].sort((a, b) => a.date.localeCompare(b.date) || shiftPos(orderShift(a)) - shiftPos(orderShift(b)) || billSeq(a) - billSeq(b))[0]!;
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
