/**
 * TEST-ONLY backend for the screen audit (never shipped: only vite.mock.config.ts swaps it in for firebaseBackend.ts).
 * Answers the same routes from an in-browser store (localStorage 'mock.db'), using the real shared order logic,
 * so every screen can be opened with realistic data without Firebase or the emulators.
 */
import { HttpError, buildItems, summarize, mergeItems, priceOrder, orderShift, shiftOf, expenseShift, nextShift, mergeKeeper, mergeBills, splitItems, bizNow, bizToday, checkShifts, setShifts, shifts, billNumber, billSeq, endIn, startIn, waiterPrints, hasBills, shiftDone, clockStarted, waiterShifts, dayOpen, isLocked, openShift, sameShift, prevShift, lostLocks, toClose, hotelNow, missingNos, type BillPrint, type DayLocks, type ShiftPrint, type MenuItem, type Order } from '../../../functions/src/orders';
import { istParts, addDays } from '../../../functions/src/time';
const istToday = () => bizToday();
import { DEFAULT_EXPENSE } from '../../src/utils/expenseItems';
import { nextApkUpdate } from '../../src/utils/apkUpdate';
import { deviceId, deviceName } from '../../src/utils/device';
import { setNames } from '../../src/utils/names';
import { printLimits } from '../../src/utils/printLimit';
import { cashKey, cashRows, cashTotal, onlineTotal } from '../../src/utils/cashBook';
import type { AuditEntry, Settings } from '../../src/types';

type Json = Record<string, unknown>;
type User = { id: string; username: string; displayName: string; role: 'admin' | 'waiter'; active: boolean; language: string; createdAt: string; lastLoginAt: string | null; password?: string; deviceName?: string; deviceAt?: string; phoneIds?: Record<string, { name: string; at: string; out?: boolean }> };
interface DB {
  users: User[]; me: string | null; seq: Record<string, number>; orders: Order[];
  menu: { categories: { id: string; name: string; active: boolean; sort: number }[]; items: (MenuItem & { categoryId: string; description: string; sort: number })[] };
  layout: { halls: Record<'ac' | 'nonac', { cols: number; rows: number; tables: { id: string; label: string; seats: number; x: number; y: number }[]; fixtures: { id: string; type: string; x: number; y: number }[] }> };
  status: Record<string, { orderId: string; orderNo: number; shift?: number; waiterId: string; waiterName: string; since: string; persons?: number; seatName?: string; group?: string }>;
  cash: { date: string; shift: number; amount: number; by?: string; byName: string }[]; adjust?: Record<string, number>;
  expenses: { id: string; description: string; amount: number; date: string; time: string; shift?: number; addedBy: string; addedByName: string }[];
  prints?: ({ date: string; shift: number } & ShiftPrint)[]; locks?: Record<string, DayLocks>; audit?: AuditEntry[]; notes?: Record<string, string>;
  settings: Json;
}
const fail = (s: number, m: string): never => { throw new HttpError(s, m); };
const id = (p: string) => `${p}${Math.random().toString(36).slice(2, 10)}`;
const now = () => istParts(new Date());

function seed(): DB {
  const today = istToday();
  const users: User[] = [
    { id: 'owner', username: 'owner', displayName: 'Hotel Owner', role: 'admin', active: true, language: 'en', createdAt: '2026-11-01T00:00:00Z', lastLoginAt: new Date().toISOString() },
    { id: 'ramesh', username: 'ramesh', displayName: 'Ramesh Kumar', role: 'waiter', active: true, language: 'en', createdAt: '2026-11-02T00:00:00Z', lastLoginAt: new Date().toISOString() },
    { id: 'suresh', username: 'suresh', displayName: 'Sureshbhai Patel (long name)', role: 'waiter', active: true, language: 'en', createdAt: '2026-11-03T00:00:00Z', lastLoginAt: null },
  ];
  const cat = (cid: string, name: string, sort: number, active = true) => ({ id: cid, name, active, sort });
  const it = (iid: string, name: string, price: number, categoryId: string, isThali = false, type: 'fixed' | 'custom' = 'fixed', description = '', acPrice: number | null = null, hideNonac = false) =>
    ({ id: iid, name, price, acPrice, type, isThali, active: true, categoryId, description, sort: 10, hideNonac });
  const menu = {
    categories: [cat('gujarati', 'Gujarati', 10), cat('punjabi', 'Punjabi', 20), cat('dalbati', 'Dal Bati', 30), cat('chinese', 'Chinese', 40, false), cat('beverages', 'Beverages', 50), cat('extras', 'Extras', 90)],
    items: [
      it('thali-full', 'Gujarati Thali – Full', 130, 'gujarati', true, 'fixed', 'Unlimited rotli, dal, bhaat, 2 shaak, farsan, sweet', 150),
      it('thali-small', 'Gujarati Thali – Small', 50, 'gujarati', true, 'fixed', 'Rotli, dal, bhaat, 1 shaak', 60),
      it('ac-royal', 'Royal AC Thali', 250, 'gujarati', true, 'fixed', 'Served only in the AC hall', 250, true),
      it('punjabi-thali', 'Punjabi Thali Special with Paneer Butter Masala', 160, 'punjabi', true, 'fixed', 'Paneer sabzi, dal makhani, 3 roti, rice, salad'),
      it('dal-bati', 'Dal Bati Churma', 120, 'dalbati'),
      it('water-bottle', 'Water Bottle (1L)', 20, 'beverages'),
      it('cold-drink', 'Cold Drink', 40, 'beverages'),
      it('extra', 'Extra', 0, 'extras', false, 'custom', 'Custom amount (buttermilk, papad, sweet…)'),
    ],
  };
  const tables = (pre: string, n: number, from = 1) => Array.from({ length: n }, (_, i) => ({ id: `t${pre}${i + 1}`, label: `T${from + i}`, seats: [2, 4, 6, 8][i % 4]!, x: (i % 3) * 2 + 1, y: Math.floor(i / 3) * 2 + 1 }));
  const db: DB = {
    users, me: null, seq: {}, orders: [], menu, status: {}, cash: [{ date: today, shift: 1, amount: 2000, by: 'ramesh', byName: 'Ramesh Kumar' }],
    layout: { halls: {
      ac: { cols: 7, rows: 9, tables: tables('A', 9), fixtures: [{ id: 'f1', type: 'entry', x: 0, y: 0 }, { id: 'f2', type: 'desk', x: 6, y: 0 }, { id: 'f3', type: 'washbasin', x: 0, y: 8 }, { id: 'f4', type: 'kitchen', x: 6, y: 8 }, { id: 'f8', type: 'custom', label: 'Sweets counter', x: 3, y: 0 }, { id: 'f9', type: 'service', x: 2, y: 0 },
        ...[[1, 0], [4, 0], [5, 0], [0, 1], [0, 2], [0, 3], [0, 5], [0, 6], [0, 7], [6, 1], [6, 2], [6, 3], [6, 5], [6, 6], [6, 7], [1, 8], [2, 8], [4, 8], [5, 8]].map(([x, y], i) => ({ id: `w${i}`, type: 'wall', x: x!, y: y! })),
        { id: 'd1', type: 'door', x: 0, y: 4 }, { id: 'd2', type: 'window', x: 6, y: 4 }, { id: 'd3', type: 'door', x: 3, y: 8 }] },
      nonac: { cols: 7, rows: 7, tables: tables('', 6), fixtures: [{ id: 'f5', type: 'entry', x: 0, y: 0 }, { id: 'f6', type: 'exit', x: 6, y: 0 }, { id: 'f7', type: 'door', x: 3, y: 6 }, ...[[4, 6], [5, 6], [6, 6], [6, 5], [6, 4], [6, 3], [0, 6], [0, 5], [1, 6]].map(([x, y], i) => ({ id: `nw${i}`, type: 'wall', x: x!, y: y! })), { id: 'nc', type: 'desk', x: 2, y: 6 }] },
    } },
    expenses: [
      { id: 'e1', description: 'Vegetables', amount: 1250, date: today, time: '08:30', addedBy: 'ramesh', addedByName: 'Ramesh Kumar' },
      { id: 'e2', description: 'Gas cylinder', amount: 1100, date: today, time: '09:10', addedBy: 'owner', addedByName: 'Hotel Owner' },
    ],
    settings: { hotelName: 'Shree Ram Bharose Hindu Hotel', address: '', phone: '', gstin: '', footer: 'Thank you! Please visit again.', paperWidth: 58 },
  };
  // Sample bills: both halls, both shifts, cash/online/unpaid, guest and discount.
  const sample: [string, string, string, 'ac' | 'nonac', [string, number][], Partial<Order>][] = [
    ['11:05:00', 'ramesh', 'tA1', 'ac', [['thali-full', 2], ['water-bottle', 1]], { payment: 'cash' }],
    ['12:40:00', 'suresh', 't2', 'nonac', [['thali-small', 3]], { payment: 'online' }],
    ['13:15:00', 'ramesh', 't3', 'nonac', [['punjabi-thali', 1], ['cold-drink', 2]], { guest: true }],
    ['19:20:00', 'ramesh', 'tA2', 'ac', [['thali-full', 4], ['dal-bati', 1]], { discount: 50, payment: 'cash' }],
    ['20:05:00', 'suresh', 'tA5', 'ac', [['thali-full', 1]], {}],
  ];
  const mm = new Map(menu.items.map((m) => [m.id, m as MenuItem]));
  for (const [time, w, t, hall, lines, extra] of sample) {
    const { items } = buildItems(lines.map(([m, q]) => ({ menuItemId: m, quantity: q })), mm, hall);
    const sk = `${today}_${shiftOf(time)}`, seq = (db.seq[sk] = (db.seq[sk] ?? 0) + 1);
    const tb = db.layout.halls[hall].tables.find((x) => x.id === t)!;
    const u = users.find((x) => x.id === w)!;
    const o: Order = { id: crypto.randomUUID(), billNo: billNumber(seq, shiftOf(time)), orderNo: seq, date: today, time, waiterId: w, waiterName: u.displayName, tableId: t, tableLabel: tb.label,
      items, ...priceOrder(items, extra.discount ?? 0, !!extra.guest), guest: !!extra.guest, payment: extra.payment ?? null,
      status: extra.payment || extra.guest ? 'billed' : 'confirmed', printCount: extra.payment || extra.guest ? 1 : 0, createdAt: new Date().toISOString(), priceCategory: hall };
    db.orders.unshift(o);
    if (o.status === 'confirmed') db.status[t] = { orderId: o.id, orderNo: seq, shift: shiftOf(time), waiterId: w, waiterName: u.displayName, since: new Date().toISOString() };
  }
  return db;
}
const load = (): DB => { try { const s = localStorage.getItem('mock.db'); if (s) return JSON.parse(s); } catch { /* fresh */ } const d = seed(); save(d); return d; };
const save = (d: DB) => localStorage.setItem('mock.db', JSON.stringify(d));

export async function handle(method: string, path: string, q: Record<string, string>, b: Json = {}): Promise<unknown> {
  await new Promise((r) => setTimeout(r, Number(localStorage.getItem('mock.delay') ?? 30))); // 'mock.delay' = slow network for loader screenshots
  // 'mock.quota' = pretend today's free Firestore limit is used up (same error the real backend maps: 509)
  if (localStorage.getItem('mock.quota') && !path.startsWith('/auth/')) fail(509, 'quota');
  const db = load();
  try { return route(db, method, path, q, b); } finally { save(db); }
}

function route(db: DB, method: string, path: string, q: Record<string, string>, b: Json): unknown {
  const key = `${method} ${path}`;
  const me = () => db.users.find((u) => u.id === db.me) ?? fail(401, 'Please log in');
  const admin = () => { const u = me(); if (u.role !== 'admin') fail(403, 'No permission'); return u; };
  const mm = () => new Map(db.menu.items.map((m) => [m.id, m as MenuItem]));
  const mine = (u: User) => db.orders.filter((o) => u.role === 'admin' || o.waiterId === u.id);
  const inRange = (o: { date: string }, f: string, t: string) => o.date >= f && o.date <= t;
  let x: RegExpMatchArray | null;
  const locksOf = (d: string): DayLocks => db.locks?.[d] ?? {};
  const heal = (d: string) => { if (dayOpen(d)) for (const x of lostLocks(dayOf(d), locksOf(d), d)) ((db.locks ??= {})[d] ??= {})[x.shift] = { on: true, at: x.at, by: x.by, given: x.by }; };
  const needOpen = (u: User, d: string, s: number) => { heal(d); if (u.role !== 'admin' && isLocked(locksOf(d), s)) fail(423, 'shift'); };
  const dayOf = (d: string) => ({ shifts: Object.fromEntries(shifts().map((s) => [s.id, summarize(db.orders.filter((o) => o.date === d && orderShift(o) === s.id))])), prints: Object.fromEntries(shifts().map((s) => [s.id, (db.prints ?? []).filter((p) => p.date === d && p.shift === s.id)])) }) as Parameters<typeof hasBills>[0];
  const prevOpen = (d: string, s: number) => { const p = prevShift(d, s); return hasBills(dayOf(d), s) || shiftDone(dayOf(p.date), locksOf(p.date), p.shift) ? null : p; };
  const needNow = (u: User, d: string, s: number, next = false) => { if (u.role === 'admin') return; const n = bizNow(), xs = waiterShifts(locksOf(n.date), n); if (![...xs, ...(next ? xs.map((v) => nextShift(v.date, v.shift)) : [])].some((v) => sameShift(v, { date: d, shift: s }))) fail(423, 'late'); needOpen(u, d, s); };
  const note = (u: User, e: Omit<AuditEntry, 'id' | 'at' | 'by' | 'byName'>) => { (db.audit ??= []).push({ ...e, id: id('a'), at: hotelNow().toISOString(), by: u.id, byName: u.displayName }); };

  if (key === 'GET /setup/status') return { needed: false };
  if (key === 'POST /auth/login') {
    const u = db.users.find((v) => v.username === String(b.username).toLowerCase()) ?? fail(401, 'Invalid username or password');
    const ids = (u.phoneIds ??= {});
    if (Object.keys(ids).length && !ids[deviceId()]) note(u, { type: 'device', date: istToday(), oldDevice: u.deviceName, device: deviceName() });
    ids[deviceId()] = { name: deviceName(), at: new Date().toISOString() }; Object.assign(u, { deviceName: deviceName(), deviceAt: new Date().toISOString() });
    db.me = u.id; u.password = String(b.password); return { user: u, csrfToken: '' };
  }
  if (key === 'POST /users') { admin(); const u: User = { id: String(b.username), username: String(b.username), displayName: String(b.displayName), role: b.role === 'admin' ? 'admin' : 'waiter', active: true, language: 'en', createdAt: new Date().toISOString(), lastLoginAt: null, password: String(b.password) }; db.users.push(u); return u; }
  if ((x = path.match(/^\/users\/([\w.-]+)$/)) && method === 'PATCH') { admin(); const u = db.users.find((v) => v.id === x![1]) ?? fail(404, 'User not found'); for (const k of ['displayName', 'role', 'active', 'password'] as const) if (b[k] !== undefined) (u as Json)[k] = b[k]; return u; }
  if (key === 'GET /auth/me') return { user: me(), csrfToken: '' };
  if (key === 'POST /auth/logout') { const p = db.users.find((v) => v.id === db.me)?.phoneIds?.[deviceId()]; if (p) p.out = true; db.me = null; return { ok: true }; }
  if (key === 'PUT /auth/preferences') { me().language = String(b.language); return { ok: true }; }
  if (x && method === 'DELETE') { if (admin().id === x[1]) fail(400, 'You cannot delete your own account'); const old = db.users.find((v) => v.id === x![1]); if (old) note(me(), { type: 'removed', date: istToday(), what: 'user', label: `${old.displayName} (${old.id})` }); db.users = db.users.filter((v) => v.id !== x![1]); return { ok: true }; }
  if (key === 'GET /users') { admin(); return db.users.map(({ phoneIds, ...u }) => ({ ...u, phones: Object.values(phoneIds ?? {}).filter((p) => !p.out).map(({ name, at }) => ({ name, at })) })); }
  if (key === 'GET /menu') { const u = me(); return u.role === 'admin' ? db.menu : { categories: db.menu.categories.filter((c) => c.active), items: db.menu.items.filter((i) => db.menu.categories.find((c) => c.id === i.categoryId)?.active) }; }
  if ((x = path.match(/^\/menu\/(?:(categories)\/)?([\w-]+)$/)) && method === 'DELETE') {
    const a = admin(), list = db.menu[x[1] ? 'categories' : 'items'] as { id: string; name: string }[], k = list.findIndex((v) => v.id === x![2]); if (k < 0) fail(404, 'Item not found');
    note(a, { type: 'removed', date: istToday(), what: x[1] ? 'category' : 'menuItem', label: list.splice(k, 1)[0]!.name }); return { ok: true };
  }
  if (key === 'GET /settings') { const names = Object.fromEntries(db.users.map((v) => [v.id, v.displayName])); setNames(names); setShifts(db.settings.shifts); return { ...db.settings, names, shifts: shifts() }; }
  if (key === 'PUT /settings') { admin(); const n = { ...db.settings, ...b }; if (b.shifts !== undefined) n.shifts = checkShifts(b.shifts) ?? fail(400, 'Check the shift times'); n.printLimit = printLimits(n as Pick<Settings, 'printLimit'>); db.settings = n; setShifts(n.shifts); return n; }
  if (key === 'GET /tables') { me(); return { layout: db.layout, status: db.status }; }
  if (key === 'PUT /layout') { const a = admin(), ids = new Set(Object.values((b as unknown as DB['layout']).halls).flatMap((h) => h.tables.map((t) => t.id))); for (const t of Object.values(db.layout.halls).flatMap((h) => h.tables)) if (!ids.has(t.id)) note(a, { type: 'removed', date: istToday(), what: 'table', label: t.label }); db.layout = b as DB['layout']; return b; }
  if ((x = path.match(/^\/tables\/([\w-]+)\/free$/))) { const oid = db.status[x[1]!]?.orderId; for (const k of Object.keys(db.status)) if (k === x[1] || (b.orderId && db.status[k]!.orderId === b.orderId && oid === b.orderId)) delete db.status[k]; const fo = db.orders.find((v) => v.id === b.orderId && v.status === 'confirmed' && !v.printCount); if (fo) { fo.freedAt = new Date().toISOString(); fo.freedByName = me().displayName; } return { ok: true }; }
  if (key === 'GET /opening-cash') { const f = q.from ?? istToday(), t = q.to ?? f; const e = db.cash.filter((c) => inRange(c, f, t)); return { entries: e, total: e.reduce((s, c) => s + c.amount, 0) }; }
  if (key === 'PUT /opening-cash') { const u = me(); const d = String(b.date ?? istToday()), sh = Number(b.shift ?? 1), old = db.cash.find((c) => c.date === d && c.shift === sh)?.amount; needNow(u, d, sh, true); if (u.role !== 'admin') { const p = prevShift(d, sh), n = bizNow(), may = (s: { date: string; shift: number }) => clockStarted(s, n) || hasBills(dayOf(s.date), s.shift), closing = may(p) && dayOpen(p.date) && !isLocked(locksOf(p.date), p.shift); if (!closing && !may({ date: d, shift: sh })) fail(423, 'late'); const of = closing ? p : { date: d, shift: sh }; if (prevOpen(of.date, of.shift)) fail(423, 'prev'); if (old !== undefined && old !== Number(b.amount)) fail(423, 'set'); } note(u, { type: 'opening', date: d, shift: sh, from: old ?? null, to: Number(b.amount) }); db.cash = db.cash.filter((c) => !(c.date === d && c.shift === sh)); db.cash.push({ date: d, shift: sh, amount: Number(b.amount), by: u.id, byName: u.displayName }); return { ok: true }; }
  if (key === 'GET /apk-update') { me(); return db.settings.apkUpdate ?? null; }
  if (key === 'PUT /apk-update') { admin(); const v = nextApkUpdate(b.url, (db.settings.apkUpdate as { versionCode: number } | undefined)?.versionCode); if (typeof v === 'string') fail(400, v); db.settings.apkUpdate = { ...(v as object), updatedAt: new Date().toISOString() }; return v; }
  if (key === 'GET /expenses') { const u = me(); const f = q.from ?? istToday(), t = q.to ?? f; const e = db.expenses.filter((v) => inRange(v, f, t) && (u.role === 'admin' || v.addedBy === u.id)).map((v) => ({ ...v, shift: expenseShift(v) })); return { from: f, to: t, expenses: e, total: e.reduce((s, v) => s + v.amount, 0) }; }
  if (key === 'POST /expenses') { const u = me(); const e = { id: id('e'), description: String(b.description ?? '').trim() || DEFAULT_EXPENSE, amount: Number(b.amount), date: String(b.date), time: String(b.time), shift: expenseShift({ time: String(b.time), shift: Number(b.shift) }), addedBy: u.id, addedByName: u.displayName }; needNow(u, e.date, e.shift); db.expenses.push(e); return e; }
  if ((x = path.match(/^\/expenses\/([\w-]+)$/)) && method === 'DELETE') { const u = me(), old = db.expenses.find((e) => e.id === x![1]); if (old) needOpen(u, old.date, expenseShift(old)); if (old && u.role !== 'admin' && !dayOpen(old.date)) fail(423, 'late'); if (old) note(u, { type: 'removed', date: old.date, shift: expenseShift(old), what: 'expense', label: old.description, amount: old.amount }); db.expenses = db.expenses.filter((e) => e.id !== x![1]); return { ok: true }; }
  if (key === 'GET /orders') {
    const u = me(); const f = q.from ?? istToday(), t = q.to ?? f;
    const orders = mine(u).filter((o) => inRange(o, f, t) && (!q.waiterId || o.waiterId === q.waiterId) && (!q.orderNo || String(billSeq(o)) === q.orderNo) && (!q.open || o.status === 'confirmed') && (!q.shift || orderShift(o) === Number(q.shift)));
    return { from: f, to: t, orders, summary: { ...summarize(orders), byWaiter: u.role === 'admin' ? summarize(db.orders.filter((o) => inRange(o, f, t))).byWaiter : [] } };
  }
  const all = (f: string, t: string) => summarize(db.orders.filter((o) => inRange(o, f, t)));
  if (key === 'GET /dashboard') {
    admin(); const f = q.from ?? istToday(), t = q.to ?? f;
    return { from: f, to: t, summary: all(f, t), wholeMonths: f < `${istToday().slice(0, 7)}-01`, recent: db.orders.slice(0, 10), expensesTotal: db.expenses.filter((e) => inRange(e, f, t)).reduce((s, e) => s + e.amount, 0), openingCash: db.cash.filter((c) => inRange(c, f, t)).reduce((s, c) => s + c.amount, 0) };
  }
  if (key === 'GET /report') {
    admin(); const f = q.from ?? istToday(), t = q.to ?? f;
    const ex = db.expenses.filter((e) => inRange(e, f, t));
    return { from: f, to: t, summary: all(f, t), wholeMonths: false, openingCash: db.cash.filter((c) => inRange(c, f, t)).reduce((s, c) => s + c.amount, 0),
      expensesTotal: ex.reduce((s, e) => s + e.amount, 0), expenseItems: ex.map((e) => ({ name: e.description, amount: e.amount })) };
  }
  if (key === 'GET /shift-report') {
    const u = me(); const d = q.date ?? istToday(), sh = Number(q.shift) || 1;
    const os = db.orders.filter((o) => o.date === d && orderShift(o) === sh);
    const prints = (db.prints ?? []).filter((p) => p.date === d && p.shift === sh);
    heal(d); const lock = locksOf(d)[sh];
    const cash = (day: string, s: number) => db.cash.find((c) => c.date === day && c.shift === s)?.amount, nx = nextShift(d, sh);
    return { date: d, shift: sh, ...(lock ? { lock } : {}), summary: { ...summarize(os), ...(u.role === 'admin' ? {} : { byWaiter: [] }) }, openingCash: cash(d, sh) ?? 0, nextOpening: cash(nx.date, nx.shift) ?? null, cashAdjust: db.adjust?.[`${d}_${sh}`] ?? 0, dayShifts: [...new Set(db.orders.filter((o) => o.date === d).map((o) => orderShift(o)))], expensesTotal: db.expenses.filter((e) => e.date === d && expenseShift(e) === sh).reduce((s, e) => s + e.amount, 0),
      startAt: startIn(os.map((o) => o.createdAt).sort()[0] ?? null, d, sh), endAt: endIn(prints, d, sh, db.orders.filter((o) => nx.date === d && o.date === d && orderShift(o) === nx.shift).map((o) => o.createdAt).sort()[0]), waiterPrints: waiterPrints(prints, lock?.reopenedAt), ...(u.role === 'admin' ? { prints } : {}) };
  }
  if (key === 'PUT /shift-report/adjust') { const u = me(), k = `${b.date}_${b.shift}`; needNow(u, String(b.date), Number(b.shift)); note(u, { type: 'adjust', date: String(b.date), shift: Number(b.shift), from: db.adjust?.[k] ?? 0, to: Number(b.amount) }); (db.adjust ??= {})[k] = Number(b.amount); return { ok: true }; }
  if (key === 'POST /shift-report/printed') {
    const u = me(), d = String(b.date), s = Number(b.shift);
    (db.prints ??= []).push({ date: d, shift: s, at: String(b.at), by: u.displayName, user: u.id, ...(b.kind ? { kind: b.kind as ShiftPrint['kind'] } : {}), ...(u.role === 'admin' ? { admin: true } : {}) });
    if (u.role !== 'admin' && !isLocked(locksOf(d), s)) { ((db.locks ??= {})[d] ??= {})[s] = { ...locksOf(d)[s], on: true, at: String(b.at), by: u.id }; note(u, { type: 'lock', date: d, shift: s }); }
    return { ok: true };
  }
  if (key === 'GET /shift-ready') { const u = me(), n = bizNow(), goes = u.role === 'admin' ? null : openShift(n, locksOf(n.date)); const ds = [addDays(n.date, -1), n.date]; return { prev: goes ? prevOpen(n.date, goes) : null, open: toClose(Object.fromEntries(ds.map((d) => [d, dayOf(d)])) as never, Object.fromEntries(ds.map((d) => [d, locksOf(d)])), n) }; }
  if (key === 'GET /shift-lock') { me(); const d = q.date ?? istToday(); heal(d); return { date: d, locks: locksOf(d) }; }
  if (key === 'POST /shift-lock') {
    const a = admin(), d = String(b.date), s = Number(b.shift), t = hotelNow().toISOString(), cur = locksOf(d)[s];
    ((db.locks ??= {})[d] ??= {})[s] = b.locked ? { ...cur, on: true, at: t, by: a.id } : { at: t, by: a.id, ...cur, on: false, reopenedAt: t, reopenedBy: a.id };
    note(a, { type: b.locked ? 'lock' : 'unlock', date: d, shift: s }); return { ok: true };
  }
  const dayShifts = (d: string) => [...new Set(db.orders.filter((o) => o.date === d).map((o) => orderShift(o)))].sort();
  if (key === 'GET /checks') {
    admin(); const d = q.date ?? istToday(), os = db.orders.filter((o) => o.date === d), audit = (db.audit ?? []).filter((e) => e.date === d).reverse();
    return { date: d, closed: false, audit, locks: locksOf(d), waiters: summarize(os).byWaiter,
      numbers: dayShifts(d).map((s) => { const last = db.seq[`${d}_${s}`] ?? 0, have = os.filter((o) => orderShift(o) === s).length, of = audit.filter((e) => e.shift === s), merged = of.flatMap((e) => (e.type === 'merge' ? [e.no!] : [])), deleted = of.flatMap((e) => (e.type === 'delete' ? e.nos ?? [] : [])); return { shift: s, last, have, merged, deleted, missing: Math.max(0, last - have - merged.length - deleted.length) }; }),
      open: os.filter((o) => o.status === 'confirmed').map((o) => ({ id: o.id, billNo: o.billNo, total: o.total, waiterName: o.waiterName, printCount: o.printCount ?? 0, shift: orderShift(o) })) };
  }
  if (key === 'GET /deleted') { admin(); const d = q.date ?? istToday(); return { date: d, rows: (db.audit ?? []).filter((e) => e.date === d && ['delete', 'merge', 'removed'].includes(e.type)).reverse() }; }
  if (key === 'GET /checks/prints') { admin(); return { rows: db.orders.filter((o) => o.date === q.date).map((o) => ({ id: o.id, billNo: o.billNo, total: o.total, waiterId: o.waiterId, waiterName: o.waiterName, prints: o.prints ?? [] })), more: false }; }
  if (key === 'GET /checks/recount') { admin(); const d = q.date!; return { rows: dayShifts(d).map((s) => { const os = db.orders.filter((o) => o.date === d && orderShift(o) === s), t = summarize(os).totalAmount; return { shift: s, saved: t, counted: t, missing: missingNos(db.seq[`${d}_${s}`] ?? 0, os.map(billSeq)).map((n) => billNumber(n, s)) }; }) }; }
  if (key === 'GET /checks/new') { const a = admin(), xs = (db.audit ?? []).filter((e) => e.by !== a.id && (e.at ?? '') > (q.since ?? '')); return { count: xs.length, alerts: xs.filter((e) => e.type === 'device').length }; }
  if (key === 'GET /cash-book') {
    admin(); const month = q.month ?? istToday().slice(0, 7);
    const days = [...new Set(db.orders.map((o) => o.date))].map((date) => ({ date, shifts: Object.fromEntries([...new Set(db.orders.filter((o) => o.date === date).map((o) => orderShift(o)))].map((s) => [s, summarize(db.orders.filter((o) => o.date === date && orderShift(o) === s))])), cashAdjust: Object.fromEntries(Object.entries(db.adjust ?? {}).filter(([k]) => k.startsWith(date)).map(([k, n]) => [k.slice(11), n])) }));
    const rows = cashRows(month, days, db.cash, db.expenses, db.settings as Pick<Settings, 'shiftReport'>, istToday()).map((r) => ({ ...r, note: db.notes?.[cashKey(r.date, r.shift)] }));
    return { month, rows, total: cashTotal(rows), onlineTotal: onlineTotal(rows) };
  }
  if (key === 'PUT /cash-book/note') { admin(); const k = cashKey(String(b.date), Number(b.shift)), n = String(b.note ?? '').trim(); db.notes = { ...db.notes, [k]: n }; if (!n) delete db.notes[k]; return { ok: true }; }
  if (key === 'GET /monthly' || key === 'GET /history') {
    admin();
    const halls = { ac: summarize(db.orders.filter((o) => o.priceCategory === 'ac')), nonac: summarize(db.orders.filter((o) => o.priceCategory !== 'ac')) };
    const row = { ...summarize(db.orders), expensesTotal: 2350, openingCash: 2000, halls };
    const months = [{ month: istToday().slice(0, 7), current: true, ...row }, { month: '2026-10', ...row }, { month: '2026-09', ...row }];
    return key === 'GET /monthly' ? months : { months, years: [{ year: '2025', ...row }] };
  }
  if (key === 'POST /orders/payments') {
    const u = me(); const on = new Set((b.online as string[]) ?? []); let done = 0;
    const cash = new Set((b.cash as string[]) ?? []);
    for (const id of [...on, ...cash, ...((b.clear as string[]) ?? [])]) {
      const c = db.orders.find((o) => o.id === id); if (c && u.role !== 'admin' && isLocked(locksOf(c.date), orderShift(c))) continue;
      const i = db.orders.findIndex((o) => o.id === id && (u.role === 'admin' || o.waiterId === u.id) && !o.guest && o.status !== 'cancelled');
      if (i >= 0) { db.orders[i] = { ...db.orders[i]!, payment: on.has(id) ? 'online' : cash.has(id) ? 'cash' : null }; done++; }
    }
    return { done, skipped: 0 };
  }
  if (key === 'GET /backups') { admin(); return [{ name: 'monthly_2026-10_backup.json', size: 20480, created: new Date().toISOString() }]; }
  if (key === 'GET /print-station') return { station: null, pending: 0 };
  if (key === 'POST /orders') {
    const u = me(); const hall = b.hall === 'ac' ? 'ac' : 'nonac'; const biz = bizNow(), { date: d, time } = biz, shift = openShift(biz, locksOf(d)) ?? (u.role === 'admin' ? biz.shift : fail(423, 'day'));
    if (u.role !== 'admin' && prevOpen(d, shift)) fail(423, 'prev');
    const tb = db.layout.halls[hall].tables.find((t) => t.id === b.tableId);
    const taken = tb ? Object.keys(db.status).filter((k) => k === tb.id || k.startsWith(`${tb.id}__`)) : [];
    const seat = b.split && tb ? [...'ABCDEFGH'.slice(0, tb.seats)].find((l) => !taken.includes(l === 'A' ? tb.id : `${tb.id}__${l}`)) ?? fail(409, 'All parts in use') : 'A';
    if (tb && !b.split && taken.length) fail(409, `Table ${tb.label} is occupied. Choose another table.`);
    const slot = tb ? (seat === 'A' ? tb.id : `${tb.id}__${seat}`) : '';
    const join = tb && !b.split ? ((b.joinTables as string[] | undefined) ?? []).map((id) => db.layout.halls[hall].tables.find((t) => t.id === id)!).filter(Boolean) : [];
    for (const j of join) if (Object.keys(db.status).some((k) => k === j.id || k.startsWith(`${j.id}__`))) fail(409, `Table ${j.label} is occupied.`);
    const { items } = buildItems((b.items as Json[]).map((l) => ({ menuItemId: String(l.menuItemId), quantity: Number(l.quantity), unitPrice: l.unitPrice as number | undefined, description: l.description as string | undefined })), mm(), hall);
    const sk = `${d}_${shift}`, seq = (db.seq[sk] = (db.seq[sk] ?? 0) + 1);
    const o: Order = { id: String(b.idempotencyKey), billNo: billNumber(seq, shift), orderNo: seq, date: d, time, shift, waiterId: u.id, waiterName: u.displayName, tableId: tb?.id ?? '', tableLabel: tb ? (b.split && taken.length ? `${tb.label}-${seat}` : [tb.label, ...join.map((j) => j.label)].join('+')) : '', tableIds: join.length ? [tb!.id, ...join.map((j) => j.id)] : undefined,
      persons: Number(b.persons) || undefined, seatName: (b.seatName as string) || undefined, parcel: !tb && !!b.parcel ? true : undefined, items, ...priceOrder(items), guest: false, payment: null, status: 'confirmed', printCount: 0, createdAt: new Date().toISOString(), priceCategory: hall };
    db.orders.unshift(o);
    if (tb) for (const k of [slot, ...join.map((j) => j.id)]) db.status[k] = { orderId: o.id, orderNo: seq, shift, waiterId: u.id, waiterName: u.displayName, since: new Date().toISOString(), persons: o.persons, seatName: o.seatName, group: join.length ? o.tableLabel : undefined };
    return { order: o };
  }
  if ((x = path.match(/^\/orders\/([\w-]+)(?:\/(items|printed|shared|allow-print|cancel|settle|merge|split))?$/))) {
    const u = me(); const o = mine(u).find((v) => v.id === x![1]) ?? fail(404, 'Order not found');
    const i = db.orders.indexOf(o);
    if (!x[2] && method === 'GET') return o;
    let next: Order = o;
    if (!['printed', 'shared', 'allow-print'].includes(x[2] ?? '') && u.role !== 'admin' && !dayOpen(o.date)) fail(423, 'late');
    if (!['printed', 'shared', 'allow-print'].includes(x[2] ?? '')) needOpen(u, o.date, orderShift(o));
    const print = (kind: BillPrint['kind']) => [...(o.prints ?? []), { at: String(b.at ?? hotelNow().toISOString()), by: u.id, kind }];
    if (x[2] === 'shared') next = { ...o, prints: print('share'), shareCount: (o.shareCount ?? 0) + (u.role === 'admin' ? 0 : 1) };
    if (x[2] === 'allow-print') { admin(); const max = printLimits(db.settings as Pick<Settings, 'printLimit'>).bill.max; next = { ...o, printExtra: Math.max(0, (o.printCount ?? 0) + (o.shareCount ?? 0) - max + 1) }; note(u, { type: 'allow', date: o.date, shift: orderShift(o), no: o.billNo }); }
    if (x[2] === 'items') { const { items } = mergeItems(o.items, buildItems((b.items as Json[]).map((l) => ({ menuItemId: String(l.menuItemId), quantity: Number(l.quantity), unitPrice: l.unitPrice as number | undefined })), mm(), o.priceCategory).items); next = { ...o, items, ...priceOrder(items, o.discount ?? 0, !!o.guest), status: 'confirmed' }; }
    if (!x[2] && method === 'PUT') { const { items } = buildItems((b.items as Json[]).map((l) => ({ menuItemId: String(l.menuItemId), quantity: Number(l.quantity), unitPrice: Number(l.unitPrice) })), mm(), o.priceCategory, { override: true, allowInactive: true }); const n = (xs: Order['items'], k: string) => xs.reduce((s, l) => s + (l.menuItemId === k ? l.quantity : 0), 0), off = [...new Map(o.items.map((l) => [l.menuItemId, l])).values()].map((l) => ({ l, by: n(o.items, l.menuItemId) - n(items, l.menuItemId) })).filter((v) => v.by > 0); if (off.length) note(u, { type: 'removed', date: o.date, shift: orderShift(o), what: 'billItem', no: o.billNo, label: off.map((v) => `${v.l.name} × ${v.by}`).join(', '), amount: off.reduce((s, v) => s + v.by * v.l.unitPrice, 0) }); next = { ...o, items, ...priceOrder(items, Number(b.discount ?? 0), !!o.guest) }; }
    if (x[2] === 'settle') { const guest = b.guest === undefined ? !!o.guest : !!b.guest; next = { ...o, ...priceOrder(o.items, b.discount === undefined ? o.discount ?? 0 : Number(b.discount), guest), guest, guestName: guest ? String(b.guestName ?? o.guestName ?? '') : '', payment: guest ? null : b.payment === undefined ? o.payment ?? null : (b.payment as Order['payment']) }; }
    if (x[2] === 'printed') { next = { ...o, status: 'billed', printCount: (o.printCount ?? 0) + 1, prints: print(b.copy === 'customer' ? 'customer' : 'desk') }; for (const k of Object.keys(db.status)) if (db.status[k]!.orderId === o.id) delete db.status[k]; }
    if (x[2] === 'merge') {
      const bills = [o, ...mine(u).filter((v) => v.id !== o.id && ((b.orders as string[]) ?? []).includes(v.id))], free = (b.tables as string[]) ?? [];
      const cur = mergeKeeper(bills), rest = bills.filter((v) => v !== cur);
      const lay = db.layout.halls[cur.priceCategory ?? 'nonac'].tables;
      const tableIds = [...new Set([...[cur, ...rest].flatMap((v) => v.tableIds ?? (v.tableId ? [v.tableId] : [])), ...free])];
      const tableLabel = tableIds.map((t) => lay.find((l) => l.id === t)?.label).join('+');
      next = { ...cur, ...mergeBills([cur, ...rest]), status: 'confirmed', tableIds, tableLabel, tableId: cur.tableId || tableIds[0] || '' };
      const entry = { orderId: cur.id, orderNo: billSeq(cur), shift: orderShift(cur), waiterId: cur.waiterId, waiterName: cur.waiterName, since: new Date().toISOString(), persons: next.persons, seatName: cur.seatName, group: tableIds.length > 1 ? tableLabel : undefined };
      for (const k of Object.keys(db.status)) if (bills.some((v) => v.id === db.status[k]!.orderId)) db.status[k] = entry;
      for (const t of free) db.status[t] = entry;
      for (const r of rest) note(u, { type: 'merge', date: r.date, shift: orderShift(r), no: r.billNo, amount: r.total, into: cur.billNo, total: next.total });
      db.orders = db.orders.filter((v) => !rest.includes(v)).map((v) => (v === cur ? next : v));
      return next;
    }
    if (x[2] === 'split') {
      const { moved, left } = splitItems(o.items, (b.take as number[]).map(Number));
      const sk = `${o.date}_${orderShift(o)}`, seq = (db.seq[sk] = (db.seq[sk] ?? 0) + 1), nid = String(b.idempotencyKey), want = String(b.tableId ?? '');
      const lay = db.layout.halls[o.priceCategory ?? 'nonac'].tables, name = (t: string) => lay.find((l) => l.id === t)?.label ?? '?';
      const held = Object.keys(db.status).filter((k) => db.status[k]!.orderId === o.id), own = o.tableIds ?? [];
      const entry = { orderId: nid, orderNo: seq, shift: orderShift(o), waiterId: o.waiterId, waiterName: o.waiterName, since: new Date().toISOString(), seatName: (b.seatName as string) || undefined };
      let table = { tableId: o.tableId, tableLabel: o.tableLabel }, keep: Partial<Order> = {};
      if (own.length > 1 && own.includes(want)) {
        const stay = own.filter((t) => t !== want), group = stay.map(name).join('+');
        table = { tableId: want, tableLabel: name(want) }; keep = { tableIds: stay, tableLabel: group, tableId: o.tableId === want ? stay[0]! : o.tableId };
        for (const k of held) db.status[k] = k === want ? entry : { ...db.status[k]!, group: stay.length > 1 ? group : undefined };
      } else if (held.length) {
        const seat = [...'ABCDEFGH'].find((l) => !db.status[l === 'A' ? o.tableId : `${o.tableId}__${l}`])!;
        table.tableLabel = `${name(o.tableId)}-${seat}`; if (o.tableLabel === name(o.tableId)) keep = { tableLabel: `${o.tableLabel}-A` };
        db.status[seat === 'A' ? o.tableId : `${o.tableId}__${seat}`] = entry;
      }
      next = { ...o, items: left, ...priceOrder(left, o.discount ?? 0, !!o.guest), status: 'confirmed', ...keep };
      const created: Order = { ...o, id: nid, billNo: billNumber(seq, orderShift(o)), orderNo: seq, items: moved, ...priceOrder(moved, 0, !!o.guest), status: 'confirmed', printCount: 0, tableIds: undefined, persons: undefined, seatName: entry.seatName, ...table };
      db.orders[i] = next; db.orders.unshift(created);
      return { order: next, created };
    }
    if (x[2] === 'cancel') { next = { ...o, status: 'cancelled', cancelReason: String(b.reason) }; note(u, { type: 'removed', date: o.date, shift: orderShift(o), what: 'bill', no: o.billNo, label: String(b.reason ?? ''), amount: o.total }); }

    db.orders[i] = next;
    return x[2] === 'printed' || x[2] === 'shared' || x[2] === 'cancel' ? { ok: true } : next;
  }
  return fail(404, `Mock: no route ${key}`);
}
