/**
 * Free-plan (Spark) backend: runs inside the browser and talks to Firestore + Firebase Auth directly.
 * It answers the same paths the old Cloud Function did (/auth/login, /orders, ...), so pages are unchanged.
 *
 * Login: staff type a USERNAME + password. Internally the username maps to a hidden Firebase Auth
 * email/password account (`ramesh@srbh.example.com`, never shown, never emailed). Firebase Auth stores the
 * password hashed and gives the phone a secure session; firestore.rules use it to allow only active staff and
 * to keep waiters out of admin data. No Google sign-in.
 *
 * Profiles live in Firestore `users/{username}` (name, role, active, uid of the current Auth account).
 * `logins/{username}` holds only the hidden email so the login screen can find it.
 */
import { initializeApp, deleteApp, type FirebaseOptions } from 'firebase/app';
import {
  getAuth, initializeAuth, inMemoryPersistence, connectAuthEmulator, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  signOut, onAuthStateChanged, reauthenticateWithCredential, EmailAuthProvider, updatePassword, type Auth,
} from 'firebase/auth';
import {
  getFirestore, connectFirestoreEmulator, doc, collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc, query, where,
  orderBy, limit, runTransaction, writeBatch, onSnapshot, serverTimestamp, Timestamp, deleteField, increment, arrayUnion, Bytes,
  type DocumentData, type DocumentSnapshot, type QueryConstraint,
} from 'firebase/firestore';
import {
  HttpError, buildItems, billNumber, mergeItems, summarize, mergeSummaries, addMonths, toExportJson, HOTEL_NAME, priceOrder,
  applyToDay, daySummary, paidSplitOk, endIn, startIn, withStart, hasBills, shiftDone, clockStarted, waiterPrints, isLocked, openShift, waiterShifts, dayOpen, sameShift, prevShift, lostLocks, toClose, userCountsOk, userMoreOk, missingNos, hotelNow, setClockSkew, type BillPrint, type DayLocks, type Shift, type ShiftPrint, orderShift, expenseShift, nextShift, shiftPos, mergeKeeper, billSeq, nextOrderNo, mergeBills, splitItems, bizNow, bizToday, dayOffset, shifts, setShifts, checkShifts, oldShiftTimes, normalizeTableLabels, mergePeriods, withDayExtras, groupExpenses, type PeriodSummary, type MenuItem, type Order, type PriceCategory, type Summary, type DaySummary,
} from '../../../functions/src/orders';
import { istRange, istToUtc, addDays } from '../../../functions/src/time';
/** "Today" = the hotel's day (it moves on when the last shift ends, e.g. at 2 AM). */
const istToday = () => bizToday();
import { PARTS, keysToFree, keysToMerge, slotKey, tableOrderNo, type AuditEntry, type DayChecks, type Expense, type PrintRow, type Settings, type TableBusy } from '../types';
import { deviceId, deviceName } from '../utils/device';
import { nameOf, setNames, type Names } from '../utils/names';
import { printFont } from '../printing/receipt';
import { DEFAULT_EXPENSE } from '../utils/expenseItems';
import { shiftSetup } from '../utils/shiftReport';
import { nextApkUpdate } from '../utils/apkUpdate';
import { billUsed, printLimits, printsLeft } from '../utils/printLimit';
import { cashKey, cashRows, cashTotal, onlineTotal, type CashBook } from '../utils/cashBook';

// ---------------- setup ----------------
const env = import.meta.env;
const cfg: FirebaseOptions = {
  apiKey: env.VITE_FIREBASE_API_KEY, authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID, appId: env.VITE_FIREBASE_APP_ID,
};
const EMULATOR = env.VITE_FIREBASE_EMULATOR === 'true';
if (!cfg.apiKey || !cfg.projectId) throw new HttpError(500, 'Firebase is not configured. Fill web/.env.local (see .env.example) and rebuild.');
const app = initializeApp(cfg);
const auth = getAuth(app);
const db = getFirestore(app);
if (EMULATOR) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
}
const authReady = new Promise<void>((ok) => { const stop = onAuthStateChanged(auth, () => { stop(); ok(); }); });

const EMAIL_DOMAIN = 'srbh.example.com'; // reserved domain: nothing is ever sent to it
const emailFor = (username: string, n = 0) => `${username}${n ? `+${n}` : ''}@${EMAIL_DOMAIN}`;
const usernameOf = (email: string | null) => (email ?? '').split('@')[0]!.split('+')[0]!;

type Json = Record<string, unknown>;
type Role = 'admin' | 'waiter';
interface Me { id: string; username: string; displayName: string; role: Role; active: boolean; language?: string; uid: string; lastSeenAt?: Timestamp; /** Phone of the last login (`device`: only written by apps before v2.23); `phones`: every phone, see phoneIn(). */ device?: string; deviceName?: string; phones?: Record<string, Phone> }
/** A phone this login was used on: its name, when last used, and whether it was logged out there. */
interface Phone { name: string; at?: Timestamp; out?: boolean }

const USERNAME = /^[a-z0-9._-]{3,32}$/;
const ID = /^[A-Za-z0-9_-]{1,100}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const fail = (status: number, msg: string): never => { throw new HttpError(status, msg); };
const validShift = (n: number) => Number.isInteger(n) && n >= 1 && n <= 99;
const need = (ok: unknown, msg: string, status = 400) => { if (!ok) fail(status, msg); };
const text = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
const newId = (p: string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const iso = (t: unknown) => (t && typeof (t as Timestamp).toDate === 'function' ? (t as Timestamp).toDate().toISOString() : null);
const clean = (x: unknown) => JSON.parse(JSON.stringify(x ?? {})) as Json; // Firestore rejects `undefined`
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

const col = (name: string) => collection(db, name);
const users = (id: string) => doc(db, 'users', id);
const orderRef = (id: string) => doc(db, 'orders', id);
const dayRef = (date: string) => doc(db, 'dailyStats', date);
const MENU = () => doc(db, 'config/menu');
const TABLES = () => doc(db, 'tableStatus/main');

// ---------------- session ----------------
// The profile is a live listener: 1 read when the app opens, then only when it changes (disabled, new password …).
let meCache: { u: Me } | null = null; // kept so login/logout code can reset it; the listener is the source of truth
async function me(_force = false): Promise<Me> {
  await authReady;
  const fu = auth.currentUser;
  if (!fu) fail(401, 'Please log in');
  const id = usernameOf(fu!.email);
  const u = await liveDoc(`users/${id}`);
  // A login stays until logout, on any number of phones; only a new password from the admin or a disabled user ends it.
  if (!u || u.uid !== fu!.uid || !u.active) {
    meCache = null; stopLive(); await signOut(auth);
    fail(401, 'Session expired. Please log in again.');
  }
  meCache = { u: { ...(u as Me), id } };
  void syncClock();
  return meCache.u;
}
// The hotel's time comes from the server: the issue time of a fresh login token (Firebase Auth, no Firestore read). Checked at
// app start and again when the phone's clock jumps (changed by hand, or after sleep).
let clock: Promise<void> | null = null, drift = 0;
const driftNow = () => Date.now() - performance.now();
const syncClock = () => (clock ??= (async () => {
  drift = driftNow();
  const r = await auth.currentUser?.getIdTokenResult(true);
  if (r) setClockSkew(Date.parse(r.issuedAtTime) - Date.now());
})().catch(() => { clock = null; }));
setInterval(() => { if (clock && navigator.onLine && Math.abs(driftNow() - drift) > 30_000) { clock = null; void syncClock(); } }, 30_000);
/** A time noted by a phone (offline work): trusted only within [-72h, +5min]. */
const noted = (v: unknown) => { const t = Date.parse(String(v ?? '')), now = hotelNow().getTime(); return new Date(t > now - 72 * 3600_000 && t < now + 5 * 60_000 ? Math.min(t, now) : now); };

const adminOnly = async () => { const u = await me(); if (u.role !== 'admin') fail(403, 'You do not have permission for this action'); return u; };

const publicUser = (id: string, u: DocumentData) => ({
  id, username: u.username, displayName: u.displayName, role: u.role as Role, active: !!u.active, language: u.language ?? 'en',
  createdAt: iso(u.createdAt), lastLoginAt: iso(u.lastLoginAt), deviceName: u.deviceName as string | undefined, deviceAt: iso(u.deviceAt),
});
const onlyHere = () => ({ [deviceId()]: { name: deviceName(), at: serverTimestamp() } });
/** This phone is logged in: kept in the person's own profile for the admin's Users page (the 20 used last). */
const phoneIn = (u: Me) => ({
  [`phones.${deviceId()}`]: { name: deviceName(), at: serverTimestamp() },
  ...Object.fromEntries(Object.entries(u.phones ?? {}).filter(([id]) => id !== deviceId()).sort(([, p], [, r]) => (r.at?.toMillis() ?? 0) - (p.at?.toMillis() ?? 0)).slice(19).map(([id]) => [`phones.${id}`, deleteField()])),
});

/** Creates a hidden Auth account; `ramesh`, then `ramesh+1`, ... if an old account already holds the email. */
async function createAccount(a: Auth, username: string, password: string) {
  need(password.length >= 8 && password.length <= 128, 'Password must be at least 8 characters');
  for (let n = 0; n < 50; n++) {
    try {
      const c = await createUserWithEmailAndPassword(a, emailFor(username, n), password);
      return { uid: c.user.uid, email: c.user.email! };
    } catch (e) {
      if ((e as { code?: string }).code !== 'auth/email-already-in-use') throw e;
    }
  }
  return fail(409, 'Could not create the login. Try another username.');
}
/** Admin creating someone else's login must not sign the admin out, so it uses a throw-away app instance. */
async function withTempAuth<T>(fn: (a: Auth) => Promise<T>) {
  const tmp = initializeApp(cfg, `tmp-${Date.now()}`);
  const a = initializeAuth(tmp, { persistence: inMemoryPersistence });
  if (EMULATOR) connectAuthEmulator(a, 'http://127.0.0.1:9099', { disableWarnings: true });
  try { return await fn(a); } finally { await signOut(a).catch(() => undefined); await deleteApp(tmp).catch(() => undefined); }
}


/**
 * Passwords the admin may look up (Users page). Firebase Auth itself only keeps a hash, so the password is noted here
 * whenever it is typed correctly or changed. `credentials/{username}`: only an admin can read it (firestore.rules).
 */
const credentials = (id: string) => doc(db, 'credentials', id);
const notePassword = (id: string, password: string) => setDoc(credentials(id), { password, updatedAt: serverTimestamp() })
  .catch((e) => console.warn('password not noted', (e as { code?: string }).code)); // never blocks a login

// ---------------- live listeners (repeat checks cost 0 reads; only changes are billed) ----------------
type Live = { data: unknown; ready: Promise<void>; unsub: () => void };
const SETTINGS = 'hotelSettings/main'; // new shift hours reach every open app at once
const lives = new Map<string, Live>();
function liveDoc(path: string): Promise<DocumentData | undefined> {
  return liveOf(path, (set, err) => onSnapshot(doc(db, path), (s) => { if (path === SETTINGS && s.exists()) setShifts(s.data().shifts ?? s.data().shiftTimes); set(s.data());
    // The own profile changed (logged in elsewhere, disabled): this phone reacts at once, not only at its next request.
    if (path.startsWith('users/') && lives.has(path)) setTimeout(() => { me().catch((e: { status?: number }) => { if (e.status === 401) dispatchEvent(new Event('srbh:kicked')); }); });
  }, err)) as Promise<DocumentData | undefined>;
}
function liveOf(key: string, start: (set: (v: unknown) => void, err: (e: unknown) => void) => () => void) {
  let l = lives.get(key);
  if (!l) {
    let ok!: () => void, bad!: (e: unknown) => void;
    const entry: Live = { data: undefined, ready: new Promise<void>((a, b) => { ok = a; bad = b; }), unsub: () => undefined };
    lives.set(key, entry);
    entry.unsub = start((v) => { entry.data = v; ok(); }, (e) => { lives.delete(key); bad(e); });
    l = entry;
  }
  const cur = l;
  return Promise.race([cur.ready, new Promise((_, no) => setTimeout(() => no(new HttpError(0, 'offline')), 15_000))]).then(() => cur.data);
}
function stopLive() { lives.forEach((l) => l.unsub()); lives.clear(); }

// The station's live queue: claiming a job uses these copies (no extra reads); only changed jobs are billed.
const pendingDocs = () => liveOf('jobs:pending', (set, err) =>
  onSnapshot(query(col('printJobs'), where('status', 'in', ['queued', 'printing'])), (s) => set(s.docs), err)) as Promise<DocumentSnapshot[]>;
const pendingJobs = async () => (await pendingDocs()).length;
/** Jobs this station claimed (job id → what the result step needs), so reporting the result needs no read. */
const claimed = new Map<string, { orderId: string; tableId: string; attempts: number; by: string; copy: string }>();

// ---------------- closed shifts + the admin's history ----------------
const lockRef = (date: string) => doc(db, 'shiftLocks', date);
/** Closed shifts of a day (live: 1 read per phone and day, then only changes). */
const locksOf = async (date: string) => ((await liveDoc(`shiftLocks/${date}`).catch((e) => { if ((e as { code?: string }).code === 'permission-denied') return undefined; throw e; }))?.s ?? {}) as DayLocks;
const healedAt = new Map<string, number>(), RECOUNTED = 'srbh.recountedAt';
/** Closes shifts whose report was given without a lock (see lostLocks). Reads the day at most every 10 minutes per phone. */
async function heal(u: Me, date: string, known?: DaySummary) {
  if (!dayOpen(date) || (!known && Date.now() - (healedAt.get(date) ?? 0) < 10 * 60_000)) return;
  try {
    healedAt.set(date, Date.now());
    const day = known ?? (await getDoc(dayRef(date))).data() as DaySummary | undefined;
    for (const x of lostLocks(day, await locksOf(date), date))
      await setDoc(lockRef(date), { date, last: String(x.shift), s: { [x.shift]: { on: true, at: x.at, by: u.id, given: x.by } } }, { merge: true });
  } catch { healedAt.delete(date); } // offline, or another phone was first: looked at again next time
}
/** Waiters: nothing changes in a closed shift. (firestore.rules refuse it too.) */
const needOpen = async (u: Me, date: string, shift: Shift) => { if (u.role === 'admin') return; await heal(u, date); if (isLocked(await locksOf(date), shift)) fail(423, 'shift'); };
/** Waiters change bills of the day that is open now, not of earlier days. */
const needBill = async (u: Me, o: Order, queuedAt?: unknown) => { if (u.role !== 'admin' && !dayOpen(o.date, bizNow(noted(queuedAt)))) fail(423, 'late'); await needOpen(u, o.date, orderShift(o)); };
/** The shift before this one when it still has to be completed (its report given) before this one starts; null = nothing to do.
 *  A shift that already has bills is running. Once done it stays done, so it is read once per shift and phone. */
const readyShifts = new Set<string>();
async function prevOpen(date: string, shift: Shift) {
  const k = `${date}_${shift}`;
  if (readyShifts.has(k)) return null;
  const p = prevShift(date, shift), day = (await getDoc(dayRef(date))).data() as DaySummary | undefined;
  if (!hasBills(day, shift) && !shiftDone(p.date === date ? day : (await getDoc(dayRef(p.date))).data() as DaySummary | undefined, await locksOf(p.date), p.shift)) return p;
  readyShifts.add(k);
  return null;
}
/** Its time has come, or its first bill was taken. */
const hasStarted = async (s: { date: string; shift: Shift }, n: ReturnType<typeof bizNow>) => clockStarted(s, n) || hasBills((await getDoc(dayRef(s.date))).data() as DaySummary | undefined, s.shift);
const HISTORY_DAYS = 90;
type NewAudit = Omit<AuditEntry, 'id' | 'at' | 'by' | 'byName'>;
const auditDoc = (u: Me, e: NewAudit) => ({ ...clean(e), by: u.id, byName: u.displayName, at: serverTimestamp() });
const auditRef = (id?: string) => (id ? doc(db, 'audit', id) : doc(col('audit')));
/** Admin's "Deleted" page: what was removed, by whom (written together with the deletion itself). */
const removed = (u: Me, what: AuditEntry['what'], label: string, more: Partial<NewAudit> = {}) => auditDoc(u, { type: 'removed', date: istToday(), what, label: label.slice(0, 500), ...more });
/** Dishes taken off a bill (or fewer of them): "2 × Thali, 1 × Water". */
const takenOff = (was: Order['items'], now: Order['items']) => {
  const left = new Map<string, number>(), key = (i: Order['items'][number]) => `${i.menuItemId}|${i.name}`;
  for (const i of was) left.set(key(i), (left.get(key(i)) ?? 0) + i.quantity);
  for (const i of now) if (left.has(key(i))) left.set(key(i), left.get(key(i))! - i.quantity);
  return [...left].filter(([, n]) => n > 0).map(([k, n]) => `${n} × ${k.slice(k.indexOf('|') + 1)}`).join(', ');
};
const toAudit = (d: DocumentSnapshot) => ({ ...d.data(), id: d.id, at: iso(d.data()?.at) }) as AuditEntry;

// ---------------- orders ----------------
const toOrder = (d: DocumentSnapshot): Order => {
  const x = d.data()!;
  return { ...(x as Order), id: d.id, createdAt: iso(x.createdAt) ?? '', ...(x.freedAt ? { freedAt: iso(x.freedAt) } : {}), items: (x.items ?? []).map((i: Order['items'][number]) => ({ ...i, description: i.description ?? '' })) };
};
const compactItems = (items: Order['items']) => items.map(({ description, ...i }) => (description ? { ...i, description } : i));

type MenuDoc = { categories: Record<string, { name: string; active: boolean; sort: number }>; items: Record<string, Omit<MenuItem, 'id'> & { categoryId: string }> };
const asMenu = (d: DocumentData | undefined): MenuDoc => ({ categories: d?.categories ?? {}, items: d?.items ?? {} });
const menuMap = (m: MenuDoc) => new Map(Object.entries(m.items).map(([id, i]) => [id, { ...i, id, active: i.active && !!m.categories[i.categoryId]?.active } as MenuItem]));

function readLines(v: unknown) {
  need(Array.isArray(v) && v.length > 0, 'Add at least one item');
  const lines = (v as Json[]).slice(0, 50).map((l) => ({
    menuItemId: String(l.menuItemId ?? ''), quantity: Number(l.quantity),
    unitPrice: l.unitPrice == null ? undefined : Number(l.unitPrice), description: l.description == null ? undefined : text(l.description, 120),
  }));
  lines.forEach((l) => need(ID.test(l.menuItemId), 'Invalid item'));
  return lines;
}

async function queryOrders(u: Me, q: Record<string, string>) {
  const today = istToday();
  for (const k of ['from', 'to']) if (q[k]) need(DATE.test(q[k]!), 'Date must be YYYY-MM-DD');
  for (const k of ['fromTime', 'toTime']) if (q[k]) need(TIME.test(q[k]!), 'Time must be HH:mm');
  let from = q.from ?? today;
  const to = q.to ?? from;
  need(from <= to, 'Start date is after end date');
  if (u.role === 'waiter' && from < addDays(today, -30)) from = addDays(today, -30); // waiters: last 30 days only
  const r = istRange(from, to, q.fromTime || undefined, q.toTime || undefined, dayOffset());
  // Phones on an older app may put a bill made after the last shift into the day that just ended: look until the
  // next first shift, then keep bills by their hotel day (`date`).
  const start = r.start, end = q.toTime ? r.end : istToUtc(addDays(to, 1), shifts()[0]!.start);
  const waiterId = u.role === 'waiter' ? u.id : q.waiterId; // waiters only ever see their own orders (rules enforce it too)
  // Order number search (shift closing, Orders page): equality filters only → 1 read per match, no extra index.
  // Online bills, open (not printed) bills and the bills of one shift of a day work the same way.
  if (q.orderNo || q.payment === 'online' || q.open || q.shift) {
    if (q.orderNo) need(/^\d{1,6}$/.test(q.orderNo), 'Invalid order number');
    const eq: QueryConstraint[] = [where('date', '==', from), q.orderNo ? where('orderNo', '==', Number(q.orderNo)) : q.open ? where('status', '==', 'confirmed') : q.shift ? where('shift', '==', Number(q.shift)) : where('payment', '==', 'online')];
    if (waiterId) eq.push(where('waiterId', '==', waiterId));
    return { orders: (await getDocs(query(col('orders'), ...eq))).docs.map(toOrder), from, to, more: false };
  }
  const cs: QueryConstraint[] = [where('createdAt', '>=', Timestamp.fromDate(start)), where('createdAt', '<', Timestamp.fromDate(end))];
  if (waiterId) cs.push(where('waiterId', '==', waiterId));
  // Pages: `limit` newest bills, then the next page `before` the last one shown (each bill read is billed).
  const max = q.limit ? Math.max(1, Math.min(500, Number(q.limit) || 50)) : 0;
  if (q.before) cs.push(where('createdAt', '<', Timestamp.fromDate(new Date(q.before))));
  // ponytail: in-memory filtering; fine for one hotel's 30-day volume.
  const docs = (await getDocs(query(col('orders'), ...cs, orderBy('createdAt', 'desc'), ...(max ? [limit(max)] : [])))).docs;
  const orders = docs.map(toOrder).filter((o) => o.date >= from && o.date <= to &&
    (!q.tableId || o.tableId === q.tableId) && (!q.status || o.status === q.status) && (!q.menuItemId || o.items.some((i) => i.menuItemId === q.menuItemId)));
  return { orders, from, to, more: !!max && docs.length === max };
}

/** Expenses in a date range: admin sees everyone's, a waiter only their own (`everyone`: for the shift report's total). */
async function queryExpenses(u: Me, from: string, to: string, everyone = u.role === 'admin'): Promise<Expense[]> {
  need(DATE.test(from) && DATE.test(to), 'Date must be YYYY-MM-DD');
  need(from <= to, 'Start date is after end date');
  const cs: QueryConstraint[] = [where('date', '>=', from), where('date', '<=', to)];
  if (!everyone) cs.push(where('addedBy', '==', u.id));
  return (await getDocs(query(col('expenses'), ...cs))).docs
    .map((d) => { const e = d.data(); return { id: d.id, description: e.description, amount: e.amount, date: e.date, time: e.time, shift: expenseShift(e as { time: string; shift?: number }), addedBy: e.addedBy, addedByName: e.addedByName }; })
    .sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));
}
const sumOf = (xs: { amount: number }[]) => xs.reduce((s, e) => s + Math.round(e.amount * 100), 0) / 100;

/** Admin only: the day counted again from its bills. Saved only if no bill changed meanwhile (else the next report does it). */
async function recountDay(date: string) {
  const fresh = daySummary((await getDocs(query(col('orders'), where('date', '==', date)))).docs.map(toOrder));
  await runTransaction(db, async (tx) => {
    const cur = (await tx.get(dayRef(date))).data() as (DaySummary & { closed?: boolean }) | undefined;
    const same = cur && !cur.closed && (['orderCount', 'cancelledCount', 'grossAmount', 'totalAmount', 'cashAmount', 'onlineAmount'] as const).every((k) => cur[k] === fresh[k]);
    if (same) tx.set(dayRef(date), { ...fresh, updatedAt: serverTimestamp() }, { merge: true });
  });
  return fresh;
}
/** Admin only (reads all of that day's orders). */
async function recomputeDay(date: string) {
  if ((await getDoc(dayRef(date))).data()?.closed) return; // closed: its bills are gone, the record is the truth
  const snap = await getDocs(query(col('orders'), where('date', '==', date)));
  await setDoc(dayRef(date), { ...daySummary(snap.docs.map(toOrder)), date, updatedAt: serverTimestamp() }, { merge: true });
}

/** Frees every table (and split part) held by `orderId`; without an order: exactly that status key. */
async function freeTable(tableId: string, orderId?: string) {
  if (!tableId) return;
  // The bill's own entries, seen in the live table status on this phone: no read needed. A bill's entries are never
  // reused by another bill while it holds them, so removing exactly those fields needs no transaction.
  if (orderId && lives.has('tableStatus/main')) {
    const t = ((await liveDoc('tableStatus/main').catch(() => undefined))?.t ?? {}) as Record<string, DocumentData>;
    const keys = keysToFree(t, tableId, orderId);
    if (keys.length) { await updateDoc(TABLES(), Object.fromEntries(keys.map((k) => [`t.${k}`, deleteField()]))); return; }
  }
  await runTransaction(db, async (tx) => {
    const t = ((await tx.get(TABLES())).data()?.t ?? {}) as Record<string, DocumentData>;
    const keys = keysToFree(t, tableId, orderId);
    if (keys.length) tx.update(TABLES(), Object.fromEntries(keys.map((k) => [`t.${k}`, deleteField()])));
  });
}
/** Status keys of one table (part A = the table id, part B = `<id>__B` …). */
const keysOf = (t: Record<string, unknown>, tableId: string) => Object.keys(t).filter((k) => k === tableId || k.startsWith(`${tableId}__`));
/** Status entry without empty fields (Firestore refuses undefined). */
const busyEntry = (e: Record<string, unknown>) => Object.fromEntries(Object.entries(e).filter(([, v]) => v !== undefined && v !== '' && v !== 0));

/** Bill printed → count it, note who and when (same write) and free its table. */
const printPatch = (by: string, kind: unknown, at = hotelNow()) => ({ status: 'billed', printCount: increment(1), lastPrintedAt: serverTimestamp(), prints: arrayUnion({ at: at.toISOString(), by, kind: kind === 'customer' ? 'customer' : 'desk' } satisfies BillPrint) });
async function markPrinted(orderId: string, tableId: string, by: string, kind: unknown) {
  await updateDoc(orderRef(orderId), printPatch(by, kind));
  await freeTable(tableId, orderId).catch(() => undefined);
}

// ---------------- table layout (admin) + live table status (all staff) ----------------
const FIXTURE_TYPES = ['wall', 'entry', 'exit', 'desk', 'service', 'washbasin', 'kitchen', 'door', 'toilet', 'stairs', 'water', 'tv', 'plant', 'window', 'pillar', 'custom'];
const SEATS = [2, 4, 6, 8];
type HallLayout = { cols: number; rows: number; tables: { id: string; label: string; seats: number; x: number; y: number }[]; fixtures: { id: string; type: string; x: number; y: number; label?: string }[] };
type Layout = { halls: Record<PriceCategory, HallLayout> };
const emptyHall = (): HallLayout => ({ cols: 6, rows: 8, tables: [], fixtures: [] });
const asHall = (h: Partial<HallLayout> | undefined): HallLayout => { const x = { ...emptyHall(), ...(h ?? {}) }; return { ...x, tables: normalizeTableLabels(x.tables) }; };
const asLayout = (d: DocumentData | undefined): Layout => ({ halls: { ac: asHall(d?.halls?.ac), nonac: asHall(d?.halls?.nonac) } });
function readLayout(b: Json): Layout {
  const int = (v: unknown, lo: number, hi: number) => { const n = Number(v); need(Number.isInteger(n) && n >= lo && n <= hi, 'Invalid layout'); return n; };
  const hall = (h: Json | undefined): HallLayout => {
    const cols = int(h?.cols ?? 6, 3, 40), rows = int(h?.rows ?? 8, 3, 60);
    const used = new Set<string>(), labels = new Set<string>();
    const place = (x: number, y: number) => { const k = `${x}:${y}`; need(!used.has(k), 'Two items are on the same block'); used.add(k); };
    const tables = (Array.isArray(h?.tables) ? h!.tables as Json[] : []).slice(0, 300).map((t) => {
      const id = String(t.id ?? ''), label = text(t.label, 12), seats = Number(t.seats);
      need(ID.test(id), 'Invalid table'); need(label, 'Every table needs a number');
      need(!labels.has(label.toLowerCase()), `Table number ${label} is used twice`); labels.add(label.toLowerCase());
      need(SEATS.includes(seats), 'Seats must be 2, 4, 6 or 8');
      const x = int(t.x, 0, cols - 1), y = int(t.y, 0, rows - 1); place(x, y);
      return { id, label, seats, x, y };
    });
    const fixtures = (Array.isArray(h?.fixtures) ? h!.fixtures as Json[] : []).slice(0, 300).map((f) => {
      const id = String(f.id ?? ''), type = String(f.type ?? ''), label = text(f.label, 20);
      need(ID.test(id) && FIXTURE_TYPES.includes(type), 'Invalid layout item');
      need(type !== 'custom' || label, 'Give the custom element a name');
      const x = int(f.x, 0, cols - 1), y = int(f.y, 0, rows - 1); place(x, y);
      return { id, type, x, y, ...(label ? { label } : {}) };
    });
    return { cols, rows, tables, fixtures };
  };
  const halls = (b.halls ?? {}) as Record<string, Json>;
  const out = { halls: { ac: hall(halls.ac), nonac: hall(halls.nonac) } };
  const ids = [...out.halls.ac.tables, ...out.halls.nonac.tables].map((t) => t.id);
  need(new Set(ids).size === ids.length, 'Invalid layout');
  return out;
}
const tableStatusView = (d: DocumentData | undefined) => Object.fromEntries(Object.entries((d?.t ?? {}) as Record<string, DocumentData>)
  .map(([id, v]) => [id, { orderId: v.orderId, orderNo: v.orderNo, shift: v.shift, waiterId: v.waiterId, waiterName: v.waiterName, since: iso(v.since), persons: v.persons, seatName: v.seatName, group: v.group }]));

/** Sale time of a shift's bill no. 1, when the day record does not have the start (app updated during the shift): 1 read, then saved. */
const noFirst = new Set<string>();
async function firstSale(date: string, shift: Shift) {
  const k = `${date}_${shift}`;
  if (noFirst.has(k)) return null;
  const at = (await getDocs(query(col('orders'), where('date', '==', date), where('orderNo', '==', 1))).catch(() => null))?.docs.map(toOrder).find((o) => orderShift(o) === shift)?.createdAt;
  if (!at) { noFirst.add(k); return null; }
  void updateDoc(dayRef(date), { [`starts.${shift}`]: at }).catch(() => undefined);
  return at;
}

// ---------------- opening cash (counter float, per day + shift) ----------------
const cashRef = (date: string, shift: number) => doc(db, 'openingCash', `${date}_${shift}`);
async function openingCash(from: string, to: string) {
  const docs = (await getDocs(query(col('openingCash'), where('date', '>=', from), where('date', '<=', to)))).docs.map((d) => d.data());
  return { entries: docs.map((d) => ({ date: d.date as string, shift: d.shift as number, amount: d.amount as number, by: d.by as string, byName: d.byName as string, at: iso(d.at) })), total: sumOf(docs as { amount: number }[]) };
}

// ---------------- range totals: closed days / months / years + what is still open ----------------
const monthEnd = (m: string) => addDays(`${addMonths(m, 1)}-01`, -1);
type Range = { summary: Summary; halls: PeriodSummary['halls']; wholeMonths: boolean; expensesTotal: number; expenseItems: { name: string; amount: number }[]; openingCash: number };
/**
 * Totals for [from, to]. Kept data: one record per closed day (current month), per closed month (current year)
 * and per closed year — plus today's live bills, expenses and opening cash. A month or year record can only be
 * counted whole (`wholeMonths` tells the screen when the range cut one in half).
 */
async function rangeSummary(from: string, to: string): Promise<Range> {
  // Month / year records exist only for ended months / years: skip those queries (1 read each) when none can match.
  const today = istToday(), none = { docs: [] as DocumentSnapshot[] };
  const [days, months, years, exps, cash] = await Promise.all([
    getDocs(query(col('dailyStats'), where('date', '>=', from), where('date', '<=', to))),
    from.slice(0, 7) < today.slice(0, 7) ? getDocs(query(col('monthlySummaries'), where('month', '>=', from.slice(0, 7)), where('month', '<=', to.slice(0, 7)))) : none,
    from.slice(0, 4) < today.slice(0, 4) ? getDocs(query(col('yearlySummaries'), where('year', '>=', from.slice(0, 4)), where('year', '<=', to.slice(0, 4)))) : none,
    getDocs(query(col('expenses'), where('date', '>=', from), where('date', '<=', to))),
    getDocs(query(col('openingCash'), where('date', '>=', from), where('date', '<=', to))),
  ]);
  const ys = years.docs.map((d) => d.data() as PeriodSummary & { year: string });
  const yearSet = new Set(ys.map((y) => y.year));
  const ms = months.docs.map((d) => d.data() as PeriodSummary & { month: string }).filter((m) => !yearSet.has(m.month.slice(0, 4)));
  const monthSet = new Set(ms.map((m) => m.month));
  const ds = days.docs.map((d) => d.data() as PeriodSummary & { date: string }).filter((d) => !yearSet.has(d.date.slice(0, 4)) && !monthSet.has(d.date.slice(0, 7)));
  let p: PeriodSummary | undefined;
  for (const x of [...ys, ...ms, ...ds]) p = mergePeriods(p, x);
  // Not yet closed (today, or a day the admin's phone has not closed yet): live entries.
  const liveExp = exps.docs.map((d) => d.data() as { description: string; amount: number });
  const liveCash = cash.docs.map((d) => d.data() as { amount: number });
  const total = mergePeriods(p, { ...summarize([]), expensesTotal: sumOf(liveExp), expenseItems: groupExpenses(liveExp.map((e) => ({ name: e.description, amount: e.amount }))), openingCash: sumOf(liveCash) });
  return {
    summary: mergeSummaries(summarize([]), total), halls: total.halls,
    wholeMonths: ys.some((y) => `${y.year}-01-01` < from || `${y.year}-12-31` > to) || ms.some((m) => `${m.month}-01` < from || monthEnd(m.month) > to),
    expensesTotal: total.expensesTotal ?? 0, expenseItems: total.expenseItems ?? [], openingCash: total.openingCash ?? 0,
  };
}

// ---------------- backups (gzip in Firestore; Spark has no Cloud Storage) ----------------
const CHUNK = 900_000;
async function gzip(s: string) { return new Uint8Array(await new Response(new Blob([s]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()); }
async function gunzip(b: Uint8Array) { return new Response(new Blob([b as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))).text(); }
async function saveBackup(name: string, data: unknown) {
  const json = JSON.stringify(data, null, 2);
  const gz = await gzip(json);
  const chunks = Math.ceil(gz.length / CHUNK) || 1;
  const batch = writeBatch(db);
  for (let i = 0; i < chunks; i++) batch.set(doc(db, 'backups', name, 'chunks', String(i)), { data: Bytes.fromUint8Array(gz.subarray(i * CHUNK, (i + 1) * CHUNK)) });
  batch.set(doc(db, 'backups', name), { name, size: json.length, gzSize: gz.length, chunks, createdAt: serverTimestamp() });
  await batch.commit();
  return `backups/${name}`;
}

/**
 * Data compaction (runs on the ADMIN's phone/laptop — only the admin may delete):
 *   day   → when a new day has started, each earlier day becomes ONE record (dailyStats/{date}: totals, per hall,
 *           per shift, expenses, opening cash) and its bills, expenses and opening-cash entries are deleted;
 *   month → when a month has ended, its day records become one record (monthlySummaries/{YYYY-MM});
 *   year  → when a year has ended, its month records become one record (yearlySummaries/{YYYY}), kept for good.
 * Safe to repeat: a day is marked `closed`; month/year records are written and their parts deleted in one batch.
 */
/** Kept 90 days: one line per bill, "S1-05|450|ramesh|d:ramesh:1767094200;s:ramesh:1767094260" (one document per day). */
const logRow = (o: Order) => [o.billNo, o.total, o.waiterId, (o.prints ?? []).map((p) => `${p.kind[0]}:${p.by}:${Math.round(Date.parse(p.at) / 1000)}`).join(';')].join('|');
const readRow = (row: string): PrintRow => {
  const [billNo = '', total, waiterId = '', prints = ''] = row.split('|');
  return { billNo, total: Number(total), waiterId, waiterName: waiterId, prints: prints ? prints.split(';').map((p) => { const [k, by = '', at] = p.split(':'); return { kind: k === 'c' ? 'customer' : k === 's' ? 'share' : 'desk', by, at: new Date(Number(at) * 1000).toISOString() }; }) : [] };
};
/** Order numbers given out in each shift that no bill has any more. */
const missingOf = (day: Partial<DaySummary> | undefined, all: Order[]) => Object.fromEntries(Object.keys(day?.seqs ?? {})
  .map((s) => [s, missingNos(nextOrderNo(day, Number(s)).no - 1, all.filter((o) => String(orderShift(o)) === s).map(billSeq))]).filter(([, xs]) => xs!.length));
async function compactDay(date: string) {
  const ref = dayRef(date);
  const [dayDoc, orders, exps, cash] = await Promise.all([
    getDoc(ref),
    getDocs(query(col('orders'), where('date', '==', date))),
    getDocs(query(col('expenses'), where('date', '==', date))),
    getDocs(query(col('openingCash'), where('date', '==', date))),
  ]);
  const day = dayDoc.data() as (DaySummary & { seq?: number; closed?: boolean }) | undefined;
  if (day?.closed && !orders.size && !exps.size && !cash.size) return 0;
  const all = orders.docs.map(toOrder);
  // First close: totals recomputed from the bills. Already closed (a late offline bill / expense arrived):
  // bills were already added to the totals when saved, so only the new expenses / cash are added.
  const base: DaySummary = day?.closed ? day : { ...daySummary(all), ...(day?.seq ? { seq: day.seq } : {}), ...(day?.seqs ? { seqs: day.seqs, seqShift: day.seqShift } : {}), ...(day?.prints ? { prints: day.prints } : {}), ...(day?.cashAdjust ? { cashAdjust: day.cashAdjust } : {}), ...(day?.starts ? { starts: day.starts } : {}) } as DaySummary;
  // Start of a shift whose first bill was made before the app noted it.
  if (!day?.closed) for (const o of all) { const k = String(orderShift(o)), cur = day?.starts?.[k]; if (!cur && o.createdAt) { const s = (base.starts ??= {}); if (!s[k] || o.createdAt < s[k]!) s[k] = o.createdAt; } }
  const next = withDayExtras(base, exps.docs.map((d) => d.data() as { description: string; amount: number; time: string; shift?: number }), cash.docs.map((d) => d.data() as { shift: number; amount: number }));
  // Unprinted bills of that day still holding a table: free the table.
  for (const o of all) if (o.tableId && o.status === 'confirmed') await freeTable(o.tableId, o.id).catch(() => undefined);
  const first = writeBatch(db);
  first.set(ref, clean({ ...next, date, closed: true, updatedAt: null }));
  first.update(ref, { updatedAt: serverTimestamp() });
  // The admin's history: the saved totals against the bills themselves, who printed what, and numbers without a bill.
  if (day && !day.closed) {
    const r2 = (n?: number) => Math.round((n ?? 0) * 100) / 100, real = daySummary(all);
    if (day.orderCount !== real.orderCount || r2(day.totalAmount) !== real.totalAmount) first.set(auditRef(`total_${date}`), { type: 'mismatch', date, from: r2(day.totalAmount), to: real.totalAmount, by: 'system', byName: '', at: serverTimestamp() });
  }
  if (all.length) first.set(doc(db, 'printLog', date), { date, rows: arrayUnion(...all.map(logRow)), ...(day?.closed ? {} : { missing: missingOf(day, all) }) }, { merge: true });
  exps.docs.forEach((d) => first.delete(d.ref));
  cash.docs.forEach((d) => first.delete(d.ref));
  const room = Math.max(0, 440 - exps.size - cash.size);
  orders.docs.slice(0, room).forEach((d) => first.delete(d.ref));
  await first.commit();
  for (let i = room; i < orders.size; i += 450) { const b = writeBatch(db); orders.docs.slice(i, i + 450).forEach((d) => b.delete(d.ref)); await b.commit(); }
  return orders.size;
}

// ---------------- cash book (admin): cash in hand and online money of every shift of a month ----------------
const cashBookRef = (month: string) => doc(db, 'cashBook', month);
type Book = { rows?: Record<string, number>; /** Paid online (not there for months ended before v2.23.1). */ online?: Record<string, number>; notes?: Record<string, string> };
/** Every line of a month: the ones kept when the month ended + those from records that still exist (closed days, live entries). */
async function monthCash(month: string) {
  const book = ((await getDoc(cashBookRef(month))).data() ?? {}) as Book, kept = book.rows ?? {};
  const from = `${month}-01`, to = `${addMonths(month, 1)}-01`; // one day more: closing cash of the month's last shift
  const range = (c: string) => getDocs(query(col(c), where('date', '>=', from), where('date', '<=', to))).then((s) => s.docs.map((d) => d.data()));
  const [days, cash, exps, settings] = await Promise.all([range('dailyStats'), range('openingCash'), range('expenses'), loadSettings()]);
  const live = cashRows(month, days as Parameters<typeof cashRows>[1], cash as Parameters<typeof cashRows>[2], exps as Parameters<typeof cashRows>[3], settings, istToday(), new Set(Object.keys(kept)));
  const rows = { ...kept }, online = { ...book.online };
  for (const r of live) { // a bill sent late adds to its line
    const k = cashKey(r.date, r.shift);
    if (!(k in kept) || k in online) online[k] = Math.round(((online[k] ?? 0) + r.online!) * 100) / 100;
    rows[k] = Math.round(((rows[k] ?? 0) + r.cash) * 100) / 100;
  }
  return { rows, online, notes: book.notes ?? {} };
}

async function compactPeriods(today: string) {
  // months: every day record of an ended month → one month record
  const curMonth = today.slice(0, 7), curYear = today.slice(0, 4);
  const oldDays = (await getDocs(query(col('dailyStats'), where('date', '<', `${curMonth}-01`)))).docs;
  const byMonth = new Map<string, typeof oldDays>();
  for (const d of oldDays) { const m = String(d.data().date).slice(0, 7); byMonth.set(m, [...(byMonth.get(m) ?? []), d]); }
  for (const [m, ds] of byMonth) {
    if (ds.some((d) => !d.data().closed)) continue; // a day not closed yet: next run
    const ref = doc(db, 'monthlySummaries', m);
    let p = (await getDoc(ref)).data() as PeriodSummary | undefined;
    for (const d of ds) p = mergePeriods(p, d.data() as PeriodSummary);
    // The month record has no shifts: their cash in hand moves to the cash book in the same batch.
    // ponytail: closing cash of the last shift entered after this moment is not taken off that line.
    const { rows, online } = await monthCash(m);
    const batch = writeBatch(db);
    batch.set(cashBookRef(m), { rows, online }, { merge: true });
    batch.set(ref, clean({ ...p, month: m, days: ds.length + Number(((await getDoc(ref)).data()?.days) ?? 0) }));
    ds.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
  // years: every month record of an ended year → one year record
  const oldMonths = (await getDocs(query(col('monthlySummaries'), where('month', '<', `${curYear}-01`)))).docs;
  const byYear = new Map<string, typeof oldMonths>();
  for (const d of oldMonths) { const y = String(d.data().month).slice(0, 4); byYear.set(y, [...(byYear.get(y) ?? []), d]); }
  for (const [y, msDocs] of byYear) {
    const ref = doc(db, 'yearlySummaries', y);
    let p = (await getDoc(ref)).data() as PeriodSummary | undefined;
    for (const d of msDocs) p = mergePeriods(p, d.data() as PeriodSummary);
    const batch = writeBatch(db);
    batch.set(ref, clean({ ...p, year: y }));
    msDocs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
}

async function runCompaction() {
  // Once after the update to v2.23.1 (or when an older app saved the settings without them): the names of all users.
  if (!(await liveDoc(SETTINGS))?.names) await saveNames(Object.fromEntries((await getDocs(col('users'))).docs.map((d) => [d.id, String(d.data().displayName)])));
  // Days before `today` are closed. The day that just ended stays open until its next first shift starts (shift closing).
  const now = bizNow();
  const today = now.inShift ? now.date : now.ended.date;
  const dates = new Set<string>();
  // Oldest leftover date per collection: 1 read each (was up to 500 docs read just to learn the dates).
  const oldest = async (c: string) => (await getDocs(query(col(c), where('date', '<', today), orderBy('date'), limit(1)))).docs[0]?.data().date as string | undefined;
  // Full check (day records + month/year roll-up) once per day on this device; later runs only look for late bills.
  const FULL = 'srbh.compactFull';
  let full = true;
  try { full = localStorage.getItem(FULL) !== today; } catch { /* no storage: always full */ }
  if (full) (await getDocs(query(col('dailyStats'), where('date', '<', today)))).docs.forEach((d) => { if (!d.data().closed) dates.add(String(d.data().date)); });
  let bills = 0;
  const done = new Set<string>();
  for (let round = 0; round < 60; round++) { // one date per round, oldest first, until nothing is left
    const found = (await Promise.all(['orders', 'expenses', 'openingCash'].map(oldest))).filter((d): d is string => !!d);
    const next = [...new Set([...found, ...dates])].filter((d) => !done.has(d)).sort()[0];
    if (!next) break; // (a date that could not be emptied is not retried until the next run)
    done.add(next); dates.delete(next);
    bills += await compactDay(next);
  }
  if (full) {
    await compactPeriods(today);
    // The admin's history is kept for 90 days.
    const old = addDays(today, -HISTORY_DAYS);
    for (const c of ['audit', 'shiftLocks', 'printLog']) { const xs = await getDocs(query(col(c), where('date', '<', old), limit(200))); const batch = writeBatch(db); xs.docs.forEach((d) => batch.delete(d.ref)); if (xs.size) await batch.commit(); }
    try { localStorage.setItem(FULL, today); } catch { /* ignore */ }
  }
  // Old print jobs (TTL policies need billing, so the free plan cleans them here).
  const oldJobs = await getDocs(query(col('printJobs'), where('expiresAt', '<', Timestamp.now()), limit(400)));
  await Promise.all(oldJobs.docs.map((d) => deleteDoc(d.ref)));
  return { daysClosed: done.size, billsRemoved: bills, rolled: {} as Record<string, number> };
}
/** Admin device: at app start, on the first bill of a new day and at most every 30 minutes otherwise. */
let compacting: Promise<unknown> | null = null;
function compactSoon(u: Me, force = false) {
  if (u.role !== 'admin' || compacting) return;
  const key = 'srbh.compactAt';
  try { if (!force && Date.now() - Number(localStorage.getItem(key) ?? 0) < 30 * 60_000) return; localStorage.setItem(key, String(Date.now())); } catch { /* ignore */ }
  compacting = runCompaction().catch((e) => console.warn('compaction skipped', e)).finally(() => { compacting = null; });
}

// ---------------- seed (first admin) ----------------
const SEED_CATEGORIES = { gujarati: { name: 'Gujarati', active: true, sort: 10 }, punjabi: { name: 'Punjabi', active: true, sort: 20 }, dalbati: { name: 'Dal Bati', active: true, sort: 30 }, chinese: { name: 'Chinese', active: false, sort: 40 }, beverages: { name: 'Beverages', active: true, sort: 50 }, extras: { name: 'Extras', active: true, sort: 90 } };
const SEED_ITEMS = {
  'thali-full': { name: 'Gujarati Thali – Full', price: 130, acPrice: 150, type: 'fixed', isThali: true, active: true, categoryId: 'gujarati', description: 'Unlimited rotli, dal, bhaat, 2 shaak, farsan, sweet', sort: 10 },
  'thali-small': { name: 'Gujarati Thali – Small', price: 50, acPrice: 60, type: 'fixed', isThali: true, active: true, categoryId: 'gujarati', description: 'Rotli, dal, bhaat, 1 shaak', sort: 20 },
  'punjabi-thali': { name: 'Punjabi Thali', price: 160, acPrice: 180, type: 'fixed', isThali: true, active: true, categoryId: 'punjabi', description: 'Paneer sabzi, dal makhani, 3 roti, rice, salad', sort: 30 },
  'dal-bati': { name: 'Dal Bati Churma', price: 120, acPrice: 140, type: 'fixed', isThali: false, active: true, categoryId: 'dalbati', description: '3 bati, dal, churma', sort: 40 },
  'veg-manchurian': { name: 'Veg Manchurian', price: 110, acPrice: 130, type: 'fixed', isThali: false, active: true, categoryId: 'chinese', description: '', sort: 50 },
  'water-bottle': { name: 'Water Bottle (1L)', price: 20, acPrice: 20, type: 'fixed', isThali: false, active: true, categoryId: 'beverages', description: '', sort: 60 },
  'cold-drink': { name: 'Cold Drink', price: 40, acPrice: 45, type: 'fixed', isThali: false, active: true, categoryId: 'beverages', description: '', sort: 70 },
  extra: { name: 'Extra', price: 0, acPrice: null, type: 'custom', isThali: false, active: true, categoryId: 'extras', description: 'Custom amount (buttermilk, papad, sweet…)', sort: 90 },
};
const DEFAULT_SETTINGS = { hotelName: HOTEL_NAME, address: '', phone: '', gstin: '', footer: 'Thank you! Please visit again.', paperWidth: 58 };
const loadSettings = async () => {
  const s: DocumentData = { ...DEFAULT_SETTINGS, ...(await liveDoc(SETTINGS)), updatedAt: undefined };
  setShifts(s.shifts ?? s.shiftTimes); // used for every bill's day + shift on this device
  setNames(s.names as Names | undefined);
  return { ...s, shifts: shifts() } as unknown as Settings & { shifts: ReturnType<typeof shifts> };
};

/** The display names all phones show (see utils/names.ts), kept in the settings document; a deleted user's name stays for the old entries. */
async function saveNames(list: Names) {
  const cur = (await liveDoc(SETTINGS))?.names as Names | undefined;
  if (cur && Object.entries(list).every(([id, n]) => cur[id] === n)) return;
  await setDoc(doc(db, SETTINGS), { names: list }, { merge: true });
  setNames({ ...cur, ...list });
}

// ---------------- print station ----------------
// Station heartbeat saved every 2 min (each save = 1 write + 1 read on every phone watching): online = seen in 5 min.
const STATION_ONLINE_MS = 5 * 60_000, HEARTBEAT_SAVE_MS = 2 * 60_000, MAX_ATTEMPTS = 3;
let lastPersist = 0;
const stationView = (d: DocumentData | undefined) => {
  if (!d) return null;
  const seen = d.lastSeen?.toMillis?.() ?? 0;
  return { deviceId: d.deviceId, userId: d.userId as string | undefined, userName: d.userName, printerName: d.printerName ?? null, lastSeen: seen ? new Date(seen).toISOString() : null, online: Date.now() - seen < STATION_ONLINE_MS };
};
const jobView = (d: DocumentSnapshot) => {
  const j = d.data()!;
  return { id: d.id, orderId: j.orderId, billNo: j.billNo, tableLabel: j.tableLabel, status: j.status, attempts: j.attempts, error: j.error ?? null, requestedBy: j.requestedBy, requestedByName: j.requestedByName, createdAt: iso(j.createdAt), printedAt: iso(j.printedAt) };
};
const deviceOk = (v: unknown) => need(typeof v === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(v), 'Invalid device id');

// ---------------- router ----------------
function mapError(e: unknown): HttpError {
  if (e instanceof HttpError) return e;
  const code = (e as { code?: string }).code ?? '';
  if (['unavailable', 'auth/network-request-failed', 'deadline-exceeded'].includes(code)) return new HttpError(0, 'offline');
  if (code === 'permission-denied') return new HttpError(403, 'You do not have permission for this action');
  // Free plan: today's Firestore reads / writes are used up (they come back at the daily reset).
  if (code === 'resource-exhausted') return new HttpError(509, 'quota');
  if (code === 'auth/too-many-requests') return new HttpError(429, 'Too many attempts. Please wait a few minutes and try again.');
  if (code === 'failed-precondition') return new HttpError(503, 'The database is still preparing an index. Try again in a few minutes.');
  console.error(e);
  return new HttpError(500, 'Something went wrong. Please try again.');
}

export async function handle(method: string, path: string, q: Record<string, string>, body: Json = {}): Promise<unknown> {
  if (!navigator.onLine) throw new HttpError(0, 'offline');
  try {
    return await Promise.race([route(method, path, q, body), new Promise((_, no) => setTimeout(() => no(new HttpError(0, 'timeout')), 25_000))]);
  } catch (e) { throw mapError(e); }
}

async function route(method: string, path: string, q: Record<string, string>, b: Json): Promise<unknown> {
  const key = `${method} ${path}`;
  const m = (re: RegExp) => path.match(re);
  let x: RegExpMatchArray | null;

  // ===== auth =====
  if (key === 'GET /setup/status') return { needed: !(await getDoc(doc(db, 'config/setup'))).exists() };
  if (key === 'POST /auth/login') {
    const username = text(b.username, 64).toLowerCase(), password = String(b.password ?? '');
    const bad = () => fail(401, 'Invalid username or password');
    if (!USERNAME.test(username) || !password) bad();
    const login = (await getDoc(doc(db, 'logins', username))).data();
    if (!login?.email) bad();
    try { await signInWithEmailAndPassword(auth, login!.email, password); } catch (e) {
      const c = (e as { code?: string }).code ?? '';
      if (c === 'auth/too-many-requests' || c === 'auth/network-request-failed') throw e;
      bad();
    }
    meCache = null;
    const u = { ...(await me(true)) }; // as it was before this login
    // (`device` is removed: apps before v2.23 log out every other phone when it is there)
    await updateDoc(users(u.id), { lastLoginAt: serverTimestamp(), lastSeenAt: serverTimestamp(), device: deleteField(), deviceName: deviceName(), deviceAt: serverTimestamp(), ...phoneIn(u) }).catch((e) => console.warn('login not noted', (e as { code?: string }).code)); // never blocks a login
    // A phone this login was never used on (or its data was cleared): the admin sees it.
    if (u.device !== deviceId() && !u.phones?.[deviceId()] && (u.device || Object.keys(u.phones ?? {}).length)) void setDoc(auditRef(), auditDoc(u, { type: 'device', date: istToday(), oldDevice: u.deviceName, device: deviceName() })).catch(() => undefined);
    void notePassword(u.id, password);
    compactSoon(u, true);
    return { user: publicUser(u.id, u), csrfToken: '' };
  }
  if (key === 'POST /auth/logout') {
    // Off the admin's list first (needs the login); offline it stays there until this phone logs in again.
    const u = meCache?.u;
    if (u && navigator.onLine) await Promise.race([updateDoc(users(u.id), { [`phones.${deviceId()}.out`]: true }), new Promise((r) => setTimeout(r, 3000))]).catch(() => undefined);
    meCache = null; stopLive(); await signOut(auth); return { ok: true };
  }
  if (key === 'GET /auth/me') {
    const u = await me(true);
    const here = u.phones?.[deviceId()]; // (a phone logged in before v2.23 is not noted yet)
    if (!here || here.out || Date.now() - (here.at?.toMillis() ?? Date.now()) > 3600_000) void updateDoc(users(u.id), { lastSeenAt: serverTimestamp(), ...phoneIn(u) }).catch(() => undefined);
    compactSoon(u); // at most every 30 min (each app open used to run it)
    return { user: publicUser(u.id, u), csrfToken: '' };
  }
  if (key === 'POST /auth/change-password') {
    const u = await me();
    const next = String(b.newPassword ?? '');
    need(next.length >= 8 && next.length <= 128, 'Password must be at least 8 characters');
    const fu = auth.currentUser!;
    try { await reauthenticateWithCredential(fu, EmailAuthProvider.credential(fu.email!, String(b.currentPassword ?? ''))); } catch (e) {
      if ((e as { code?: string }).code === 'auth/network-request-failed') throw e;
      fail(400, 'Current password is incorrect');
    }
    await updatePassword(fu, next);
    await notePassword(u.id, next);
    await updateDoc(users(u.id), { phones: onlyHere() }).catch(() => undefined); // the other phones have to log in again
    return { ok: true, csrfToken: '' };
  }
  if (key === 'PUT /auth/preferences') {
    const u = await me();
    need(['en', 'gu', 'hi'].includes(String(b.language)), 'Invalid language');
    await updateDoc(users(u.id), { language: b.language });
    return { ok: true, language: b.language };
  }
  if (key === 'POST /auth/reset-password') return fail(400, 'Ask the admin to set a new password for you (Users → Edit).');

  // First admin. Allowed by the rules only while config/setup does not exist; afterwards it is locked forever.
  if (key === 'POST /bootstrap') {
    const username = text(b.username, 32).toLowerCase(), displayName = text(b.displayName, 60), password = String(b.password ?? '');
    need(USERNAME.test(username), 'Username: 3-32 letters, digits, . _ -');
    need(displayName, 'Name is required');
    need(!(await getDoc(doc(db, 'config/setup'))).exists(), 'Setup is already done. Log in instead.', 409);
    const acct = await createAccount(auth, username, password);
    const batch = writeBatch(db);
    batch.set(users(username), { username, displayName, role: 'admin', active: true, language: 'en', uid: acct.uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), lastLoginAt: serverTimestamp() });
    batch.set(doc(db, 'logins', username), { email: acct.email });
    batch.set(doc(db, 'config/setup'), { by: username, at: serverTimestamp() });
    // Seed only what is missing (setup can be re-opened for owner password recovery; menu and settings stay).
    if (!(await getDoc(MENU())).exists()) batch.set(MENU(), { categories: SEED_CATEGORIES, items: SEED_ITEMS });
    if (!(await getDoc(doc(db, 'hotelSettings/main'))).exists()) batch.set(doc(db, 'hotelSettings/main'), { ...DEFAULT_SETTINGS, updatedAt: serverTimestamp() });
    await batch.commit();
    meCache = null;
    const u = await me(true);
    return { user: publicUser(u.id, u), csrfToken: '' };
  }

  // ===== users (admin) =====
  if (key === 'GET /users') {
    await adminOnly();
    const [list, pws] = await Promise.all([getDocs(query(col('users'), orderBy('createdAt'))), getDocs(col('credentials')).catch(() => null)]); // (rules not deployed yet → no passwords)
    void saveNames(Object.fromEntries(list.docs.map((d) => [d.id, String(d.data().displayName)]))).catch(() => undefined);
    const pw = new Map(pws?.docs.map((d) => [d.id, String(d.data().password)]));
    return list.docs.map((d) => ({ ...publicUser(d.id, d.data()), password: pw.get(d.id),
      phones: Object.values((d.data().phones ?? {}) as Record<string, Phone>).filter((p) => !p.out && Date.now() - (p.at?.toMillis() ?? 0) < 30 * 86_400_000).map((p) => ({ name: p.name, at: iso(p.at) })).sort((p, r) => (r.at ?? '').localeCompare(p.at ?? '')) }));
  }
  if (key === 'POST /users') {
    const a = await adminOnly();
    const username = text(b.username, 32).toLowerCase(), displayName = text(b.displayName, 60), password = String(b.password ?? '');
    const role: Role = b.role === 'admin' ? 'admin' : 'waiter';
    need(USERNAME.test(username), 'Username: 3-32 letters, digits, . _ -');
    need(displayName, 'Name is required');
    need(!(await getDoc(users(username))).exists(), 'That username is already taken', 409);
    const acct = await withTempAuth((t) => createAccount(t, username, password));
    const batch = writeBatch(db);
    batch.set(users(username), { username, displayName, role, active: true, language: 'en', uid: acct.uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), createdBy: a.id });
    batch.set(doc(db, 'logins', username), { email: acct.email });
    await batch.commit();
    await notePassword(username, password);
    await saveNames({ [username]: displayName }).catch(() => undefined); // (else with the next look at the Users page)
    return publicUser(username, { username, displayName, role, active: true });
  }
  if ((x = m(/^\/users\/([\w.-]+)\/reset-link$/))) return fail(400, 'Use Edit → New password to set a new password.');
  if ((x = m(/^\/users\/([\w.-]+)$/)) && method === 'PATCH') {
    const a = await adminOnly();
    const id = x[1]!;
    if (id === a.id && (b.active === false || (b.role && b.role !== 'admin'))) fail(400, 'You cannot disable or demote your own account');
    const u = (await getDoc(users(id))).data() ?? fail(404, 'User not found');
    const patch: Json = { updatedAt: serverTimestamp() };
    if (b.displayName !== undefined) { patch.displayName = text(b.displayName, 60); need(patch.displayName, 'Name is required'); }
    if (typeof b.active === 'boolean') patch.active = b.active;
    if (b.active === false || b.password) patch.phones = id === a.id ? onlyHere() : {}; // logged out everywhere (else)
    if (b.role === 'admin' || b.role === 'waiter') patch.role = b.role;
    if (b.password) {
      const pw = String(b.password);
      if (id === a.id) {
        need(pw.length >= 8, 'Password must be at least 8 characters');
        await updatePassword(auth.currentUser!, pw).catch((e) => {
          if ((e as { code?: string }).code === 'auth/requires-recent-login') fail(400, 'For your own password, use Settings → Change password.');
          throw e;
        });
      } else {
        // A new hidden login replaces the old one; the old login stops working immediately (rules check the uid).
        const acct = await withTempAuth((t) => createAccount(t, id, pw));
        Object.assign(patch, { uid: acct.uid, passwordChangedAt: serverTimestamp() });
        await setDoc(doc(db, 'logins', id), { email: acct.email });
      }
    }
    await updateDoc(users(id), patch);
    if (patch.displayName) await saveNames({ [id]: String(patch.displayName) }).catch(() => undefined);
    if (b.password) await notePassword(id, String(b.password));
    return publicUser(id, { ...u, ...patch });
  }

  // Removes the profile, login name and noted password; their bills stay. The hidden Auth account can only be removed by its
  // owner or in the console, but without a profile the rules refuse it everything (and a new user of that name gets a new uid).
  if ((x = m(/^\/users\/([\w.-]+)$/)) && method === 'DELETE') {
    const a = await adminOnly();
    const id = x[1]!;
    need(id !== a.id, 'You cannot delete your own account');
    const gone = (await getDoc(users(id))).data(), batch = writeBatch(db);
    for (const ref of [users(id), doc(db, 'logins', id), credentials(id)]) batch.delete(ref);
    batch.set(auditRef(), removed(a, 'user', gone ? String(gone.displayName) : nameOf(id)));
    await batch.commit();
    return { ok: true };
  }

  // ===== menu (one document: config/menu) =====
  if (key === 'GET /menu') {
    const u = await me();
    const md = asMenu(await liveDoc('config/menu'));
    const categories = Object.entries(md.categories).map(([id, c]) => ({ id, ...c })).sort((p, r) => p.sort - r.sort);
    const all = Object.entries(md.items).map(([id, i]) => ({ id, ...i })).sort((p, r) => (p.sort ?? 0) - (r.sort ?? 0));
    if (u.role === 'admin') return { categories, items: all };
    const on = new Set(categories.filter((c) => c.active).map((c) => c.id));
    return { categories: categories.filter((c) => c.active), items: all.filter((i) => i.active && on.has(i.categoryId)) };
  }
  const readCategory = (p: Json, partial: boolean) => {
    const out: Json = {};
    if (!partial || p.name !== undefined) { out.name = text(p.name, 40); need(out.name, 'Name is required'); }
    if (!partial || p.active !== undefined) out.active = p.active !== false;
    if (!partial || p.sort !== undefined) out.sort = Math.max(0, Math.min(9999, Math.round(Number(p.sort ?? 100)) || 0));
    return out;
  };
  const readItem = (p: Json, partial: boolean) => {
    const out: Json = {};
    const money = (v: unknown) => { const n = Number(v); need(Number.isFinite(n) && n >= 0 && n <= 100_000, 'Invalid price'); return n; };
    if (!partial || p.name !== undefined) { out.name = text(p.name, 60); need(out.name, 'Name is required'); }
    if (!partial || p.price !== undefined) out.price = money(p.price ?? 0);
    if (!partial || p.acPrice !== undefined) out.acPrice = p.acPrice == null || p.acPrice === '' ? null : money(p.acPrice);
    if (!partial || p.type !== undefined) out.type = p.type === 'custom' ? 'custom' : 'fixed';
    if (!partial || p.isThali !== undefined) out.isThali = !!p.isThali;
    if (!partial || p.active !== undefined) out.active = p.active !== false;
    if (!partial || p.hideAc !== undefined) out.hideAc = p.hideAc === true;
    if (!partial || p.hideNonac !== undefined) out.hideNonac = p.hideNonac === true;
    if (out.hideAc && out.hideNonac) fail(400, 'Show the item in at least one hall');
    if (!partial || p.description !== undefined) out.description = text(p.description, 200);
    if (!partial || p.sort !== undefined) out.sort = Math.max(0, Math.min(9999, Math.round(Number(p.sort ?? 100)) || 0));
    if (!partial || p.categoryId !== undefined) { out.categoryId = String(p.categoryId ?? ''); need(ID.test(out.categoryId as string), 'Category not found'); }
    return out;
  };
  if (key === 'POST /menu/categories') {
    await adminOnly();
    const c = readCategory(b, false), id = newId('c');
    await setDoc(MENU(), { categories: { [id]: c } }, { merge: true });
    return { id, ...c };
  }
  if ((x = m(/^\/menu\/categories\/([\w-]+)$/))) {
    const a = await adminOnly();
    const id = x[1]!, md = asMenu((await getDoc(MENU())).data());
    if (!md.categories[id]) fail(404, 'Category not found');
    if (method === 'PATCH') {
      const next = { ...md.categories[id], ...readCategory(b, true) };
      await updateDoc(MENU(), { [`categories.${id}`]: next });
      return { id, ...next };
    }
    if (method === 'DELETE') {
      if (Object.values(md.items).some((i) => i.categoryId === id)) fail(409, 'Move or delete the items in this category first');
      const batch = writeBatch(db);
      batch.update(MENU(), { [`categories.${id}`]: deleteField() });
      batch.set(auditRef(), removed(a, 'category', md.categories[id]!.name));
      await batch.commit();
      return { ok: true };
    }
  }
  if (key === 'POST /menu') {
    await adminOnly();
    const it = readItem(b, false);
    if (it.type === 'fixed') need((it.price as number) > 0, 'Price must be greater than 0');
    need(asMenu((await getDoc(MENU())).data()).categories[it.categoryId as string], 'Category not found');
    const id = newId('m');
    await setDoc(MENU(), { items: { [id]: it } }, { merge: true });
    return { id, ...it };
  }
  if ((x = m(/^\/menu\/([\w-]+)$/))) {
    const a = await adminOnly();
    const id = x[1]!, md = asMenu((await getDoc(MENU())).data());
    const before = md.items[id] ?? fail(404, 'Menu item not found');
    if (method === 'PATCH') {
      const patch = readItem(b, true), next = { ...before, ...patch };
      if (next.type === 'fixed') need(next.price > 0, 'Price must be greater than 0');
      if (patch.categoryId) need(md.categories[patch.categoryId as string], 'Category not found');
      await updateDoc(MENU(), { [`items.${id}`]: next });
      return { id, ...next };
    }
    if (method === 'DELETE') {
      const batch = writeBatch(db);
      batch.set(auditRef(), removed(a, 'menuItem', before.name, { amount: before.price }));
      batch.update(MENU(), { [`items.${id}`]: deleteField() }); // past orders keep their own copy of name/price
      await batch.commit();
      return { ok: true };
    }
  }

  // ===== orders =====
  if (key === 'POST /orders') {
    const u = await me();
    const idem = String(b.idempotencyKey ?? '').toLowerCase();
    need(/^[0-9a-f-]{36}$/.test(idem), 'Invalid idempotency key');
    const lines = readLines(b.items);
    const offline = !!b.offline;
    const ref = orderRef(idem);
    const priceCategory: PriceCategory = b.hall === 'ac' ? 'ac' : 'nonac';
    // Table: must exist in that hall's layout (an offline order whose table was removed meanwhile keeps no table).
    let tableId = '', tableLabel = '', seats = 0;
    const hallTables = b.tableId ? asLayout(await liveDoc('config/layout')).halls[priceCategory].tables : [];
    if (b.tableId) {
      const tb = hallTables.find((t) => t.id === String(b.tableId));
      if (tb) { tableId = tb.id; tableLabel = tb.label; seats = tb.seats; } else if (!offline) fail(400, 'Table not found. Refresh the table layout.');
    }
    // Split table: a separate order for another group at the same table (part B, C …), with persons + name.
    const split = !!b.split && !!tableId;
    const persons = tableId ? Math.max(0, Math.min(20, Math.round(Number(b.persons) || 0))) : 0;
    const seatName = tableId ? text(b.seatName, 30) : '';
    const parcel = !tableId && !!b.parcel; // take-away: printed as PARCEL, counted separately on the dashboard
    // Merge before ordering: more free tables of the same hall join this bill (one big group).
    const joinWanted = tableId && !split ? [...new Set((Array.isArray(b.joinTables) ? b.joinTables : []).map(String).filter((i) => ID.test(i) && i !== tableId))].slice(0, 20) : [];
    const joinTables = joinWanted.map((i) => hallTables.find((t) => t.id === i)).filter((t): t is NonNullable<typeof t> => !!t);
    if (!offline && joinTables.length < joinWanted.length) fail(400, 'Table not found. Refresh the table layout.');
    // Menu from the live listener (already on this phone, kept fresh): saves 1 read per order.
    const md = asMenu(await liveDoc('config/menu'));
    await loadSettings(); // current shift hours (live listener: no read)
    await Promise.race([syncClock(), new Promise((ok) => setTimeout(ok, 3000))]); // the server's time (done at app start)
    // Offline sale time is trusted only within [-72h, +5min]. The hotel's day + shift come from the sale time (so offline
    // bills agree): the running shift, or between shifts the next one, never a finished one. `createdAt` + `time` keep the
    // real date and time.
    const at = noted(offline ? b.clientCreatedAt : undefined), biz = bizNow(at), locks = await locksOf(biz.date);
    // Closed shift: the bill goes to the next one of the day. Sold offline before it was closed → still its own shift.
    const before = offline && at.toISOString() < (locks[biz.shift]?.at ?? '');
    const goesTo = before ? biz.shift : openShift(biz, locks) ?? (offline || u.role === 'admin' ? biz.shift : null);
    if (!offline && u.role !== 'admin' && goesTo && await prevOpen(biz.date, goesTo)) fail(423, 'prev'); // the shift before is completed first
    return runTransaction(db, async (tx) => {
      const existing = await tx.get(ref);
      if (existing.exists()) return { order: toOrder(existing), duplicate: true };
      const { items } = buildItems(lines, menuMap(md), priceCategory);
      const { date, time } = biz, shift = goesTo ?? fail(423, 'day');
      const day = (await tx.get(dayRef(date))).data() as (DaySummary & { seq?: number }) | undefined;
      const st = (tableId ? (await tx.get(TABLES())).data()?.t ?? {} : {}) as Record<string, DocumentData>;
      const taken = tableId ? keysOf(st, tableId) : [];
      // Split: next free part letter (one part per seat at most). Not split: the table must be free.
      const seat = split ? [...PARTS.slice(0, seats)].find((l) => !taken.includes(slotKey(tableId, l))) ?? fail(409, `Table ${tableLabel}: all ${seats} parts are in use.`) : 'A';
      const busy = split ? st[slotKey(tableId, seat)] : taken.length ? st[taken[0]!] : undefined;
      // Online: a busy table is refused. Offline (sent later): accepted but flagged so the admin can check.
      if (busy && !offline) fail(409, `Table ${tableLabel} is occupied (Order No ${tableOrderNo(busy as TableBusy)}). Choose another table.`);
      // First split of a table: part A's bill becomes "<table>-A" too (own bill, or the admin), so every part is labelled.
      const baseLabel = tableLabel;
      const partA = split && taken.length && st[tableId] && !st[tableId].group && (u.role === 'admin' || st[tableId].waiterId === u.id)
        ? await tx.get(orderRef(st[tableId].orderId)) : null;
      if (split && taken.length) tableLabel = `${tableLabel}-${seat}`;
      // Joined tables must be free (online: refuse; offline: keep only the ones still free).
      const joined = joinTables.filter((jt) => { const k = keysOf(st, jt.id); if (k.length && !offline) fail(409, `Table ${jt.label} is occupied (Order No ${tableOrderNo(st[k[0]!] as TableBusy)}). Choose another table.`); return !k.length; });
      const tableIds = joined.length ? [tableId, ...joined.map((jt) => jt.id)] : [];
      if (joined.length) tableLabel = [tableLabel, ...joined.map((jt) => jt.label)].join('+');
      const { no: seq, counters } = nextOrderNo(day, shift); // every shift starts at 1
      const order = {
        billNo: billNumber(seq, shift), orderNo: seq, date, time, shift, waiterId: u.id, waiterName: u.displayName, tableId, tableLabel,
        items, ...priceOrder(items), guest: false, payment: null, status: 'confirmed', printCount: 0, createdAt: Timestamp.fromDate(at),
        offline, conflict: !!busy, priceCategory, ...(persons ? { persons } : {}), ...(seatName ? { seatName } : {}), ...(parcel ? { parcel } : {}),
        ...(tableIds.length ? { tableIds } : {}),
      };
      tx.set(ref, { ...order, items: compactItems(items) });
      const asOrder = { ...order, id: idem, createdAt: at.toISOString() } as unknown as Order;
      // A late (offline) bill for an already closed day keeps that day closed (its totals are adjusted, not recounted).
      tx.set(dayRef(date), { ...applyToDay(day, null, asOrder), date, starts: withStart(day, shift, at.toISOString()) ?? {}, ...counters, ...((day as { closed?: boolean } | undefined)?.closed ? { closed: true } : {}), updatedAt: serverTimestamp() });
      if (tableId && !busy) {
        const entry = busyEntry({ orderId: idem, orderNo: seq, shift, waiterId: u.id, waiterName: u.displayName, since: Timestamp.fromDate(at), persons, seatName, group: tableIds.length ? tableLabel : undefined });
        tx.set(TABLES(), { t: Object.fromEntries([slotKey(tableId, seat), ...joined.map((jt) => jt.id)].map((k) => [k, entry])) }, { merge: true });
      }
      if (partA?.exists() && partA.data().tableLabel === baseLabel) tx.update(partA.ref, { tableLabel: `${baseLabel}-A` });
      return { order: asOrder, duplicate: false };
    }).then((r) => { if (!r.duplicate && Number((r.order as unknown as { orderNo?: number }).orderNo) === 1) compactSoon(u, true); return r; }); // first bill of a new day → close earlier days
  }
  if (key === 'GET /orders') {
    const u = await me();
    const r = await queryOrders(u, q);
    // One page of bills: the count/total line comes from today's day record (1 read) instead of every bill
    // (earlier days are closed every night, so today's bills are the only ones a page can show).
    const who = u.role === 'waiter' ? u.id : q.waiterId, plain = !q.tableId && !q.status && !q.menuItemId && !q.fromTime && !q.toTime && !q.payment && !q.orderNo;
    const today = istToday();
    if (q.limit && plain && r.from <= today && today <= r.to) {
      const day = (await getDoc(dayRef(today))).data() as Summary | undefined;
      const mine = who ? day?.byWaiter?.find((w) => w.key === who) : null;
      const s = summarize([]);
      if (u.role !== 'waiter' && day) Object.assign(s, mergeSummaries(summarize([]), day));
      if (who) Object.assign(s, { orderCount: mine?.orders ?? 0, totalAmount: mine?.amount ?? 0 });
      return { ...r, summary: s };
    }
    return { ...r, summary: summarize(r.orders) };
  }
  // Shift closing: mark bills Online / Cash, or reset them to "not paid" (`clear`), all at once (waiters: only their own).
  if (key === 'POST /orders/payments') {
    const u = await me();
    const ids = (v: unknown) => (Array.isArray(v) ? v : []).map(String).filter((i) => ID.test(i)).slice(0, 500);
    const online = new Set(ids(b.online)), cash = ids(b.cash).filter((i) => !online.has(i)), clear = ids(b.clear).filter((i) => !online.has(i) && !cash.includes(i));
    need(online.size + cash.length + clear.length > 0, 'No bills selected');
    let done = 0, skipped = 0;
    const all = [...[...online].map((i) => [i, 'online'] as const), ...cash.map((i) => [i, 'cash'] as const), ...clear.map((i) => [i, null] as const)];
    /** One bill on its own (fallback): its own transaction with the day record. */
    const closed = async (o: Order) => u.role === 'waiter' && (!dayOpen(o.date) || isLocked(await locksOf(o.date), orderShift(o)));
    let locked = 0; // bills of a closed shift: left as they are
    const one = (id: string, payment: 'online' | 'cash' | null) => runTransaction(db, async (tx) => {
      const snap = await tx.get(orderRef(id)).catch(() => null);
      if (!snap?.exists()) return false;
      const cur = toOrder(snap);
      if ((u.role === 'waiter' && cur.waiterId !== u.id) || cur.status === 'cancelled' || cur.guest || (cur.payment ?? null) === payment) return false;
      if (await closed(cur)) { locked++; return false; }
      const day = (await tx.get(dayRef(cur.date))).data() as DaySummary | undefined;
      tx.update(orderRef(id), { payment, paidAt: serverTimestamp() });
      tx.set(dayRef(cur.date), { ...applyToDay(day, cur, { ...cur, payment }), date: cur.date, updatedAt: serverTimestamp() }, { merge: true });
      return true;
    }).catch(() => false);
    // Groups of 50 bills per transaction: the day record is read and written ONCE per group instead of once per bill
    // (shift closing used to cost 2 reads + 2 writes per bill; now about 1 + 1). Same result, same checks.
    for (let k = 0; k < all.length; k += 50) {
      const group = all.slice(k, k + 50);
      const r = await runTransaction(db, async (tx) => {
        const snaps = await Promise.all(group.map(([id]) => tx.get(orderRef(id)).catch(() => null)));
        const open = group.map(([, payment], n) => ({ payment, snap: snaps[n] }))
          .filter((x) => x.snap?.exists()).map((x) => ({ payment: x.payment, cur: toOrder(x.snap!) }))
          .filter(({ cur, payment }) => !((u.role === 'waiter' && cur.waiterId !== u.id) || cur.status === 'cancelled' || cur.guest || (cur.payment ?? null) === payment));
        const todo: typeof open = [];
        for (const x of open) if (!(await closed(x.cur))) todo.push(x);
        if (todo.length < open.length) locked++;
        const days = new Map<string, DaySummary | undefined>();
        for (const d of new Set(todo.map((x) => x.cur.date))) days.set(d, (await tx.get(dayRef(d))).data() as DaySummary | undefined);
        for (const { cur, payment } of todo) {
          days.set(cur.date, applyToDay(days.get(cur.date), cur, { ...cur, payment }));
          tx.update(orderRef(cur.id), { payment, paidAt: serverTimestamp() });
        }
        for (const [d, day] of days) tx.set(dayRef(d), { ...day, date: d, updatedAt: serverTimestamp() }, { merge: true });
        return todo.length;
      }).catch(() => null);
      if (r !== null) { done += r; skipped += group.length - r; continue; }
      for (const [id, payment] of group) { if (await one(id, payment)) done++; else skipped++; } // group refused: bill by bill
    }
    if (!done && locked) fail(423, 'shift');
    return { done, skipped };
  }
  if (key === 'POST /orders/delete') {
    await adminOnly();
    const mode = String(b.mode);
    let docs: DocumentSnapshot[] = [];
    if (mode === 'ids') {
      const ids = (Array.isArray(b.ids) ? b.ids : []).map(String).filter((i) => ID.test(i)).slice(0, 500);
      need(ids.length, 'No orders selected');
      docs = (await Promise.all(ids.map((i) => getDoc(orderRef(i))))).filter((d) => d.exists());
    } else if (mode === 'range') {
      need(DATE.test(String(b.from ?? '')), 'Date is required');
      const { start, end } = istRange(String(b.from), String(b.to ?? b.from), undefined, undefined, dayOffset());
      docs = (await getDocs(query(col('orders'), where('createdAt', '>=', Timestamp.fromDate(start)), where('createdAt', '<', Timestamp.fromDate(end)), limit(5000)))).docs;
    } else if (mode === 'olderThan') {
      const days = Math.max(1, Math.min(3650, Math.round(Number(b.days ?? 30))));
      docs = (await getDocs(query(col('orders'), where('createdAt', '<', Timestamp.fromDate(istToUtc(addDays(istToday(), -days)))), limit(5000)))).docs;
    } else fail(400, 'Invalid mode');
    const total = docs.reduce((s, d) => s + (d.data()?.total ?? 0), 0);
    if (b.dryRun !== false) return { count: docs.length, total, more: docs.length === 5000 };
    need(b.confirm === 'DELETE', 'Type DELETE to confirm');
    if (!docs.length) return { count: 0 };
    const orders = docs.map(toOrder), dates = orders.map((o) => o.date).sort();
    const backupPath = await saveBackup(`orders_${mode}_${stamp()}.json`, toExportJson(orders, dates[0]!, dates.at(-1)!));
    for (let i = 0; i < docs.length; i += 400) {
      const batch = writeBatch(db);
      docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
    for (const d of new Set(dates)) await recomputeDay(d);
    // Noted per day + shift, so a missing order number has a reason.
    const a = await adminOnly(), gone = new Map<string, Order[]>();
    for (const o of orders) { const k = `${o.date}|${orderShift(o)}`; gone.set(k, [...(gone.get(k) ?? []), o]); }
    for (const [k, xs] of [...gone].slice(0, 100)) await setDoc(auditRef(), auditDoc(a, { type: 'delete', date: k.split('|')[0]!, shift: Number(k.split('|')[1]), nos: xs.map((o) => o.billNo).slice(0, 500), amount: Math.round(xs.reduce((s, o) => s + o.total * 100, 0)) / 100 })).catch(() => undefined);
    for (const o of orders) if (o.tableId) await freeTable(o.tableId, o.id).catch(() => undefined);
    return { count: docs.length, backupPath, more: docs.length === 5000 };
  }
  if ((x = m(/^\/orders\/([\w-]+)(?:\/(items|printed|shared|allow-print|cancel|settle|merge|split))?$/))) {
    const u = await me();
    const id = x[1]!;
    const load = async () => {
      const d = await getDoc(orderRef(id)).catch((e) => { if ((e as { code?: string }).code === 'permission-denied') fail(404, 'Order not found'); throw e; });
      if (!d.exists()) fail(404, 'Order not found');
      const o = toOrder(d);
      if (u.role === 'waiter' && o.waiterId !== u.id) fail(404, 'Order not found');
      return o;
    };
    /**
     * Saves a changed order and adjusts the day totals by the difference, in one transaction.
     * The checks of load() run here on the transaction's own copy (no separate read); the menu comes from the live listener.
     */
    const change = async (fn: (cur: Order, menu: Map<string, MenuItem>) => { next: Order; patch: Json; log?: DocumentData }) => {
      const md = asMenu(await liveDoc('config/menu'));
      return runTransaction(db, async (tx) => {
      const snap = await tx.get(orderRef(id)).catch((e) => { if ((e as { code?: string }).code === 'permission-denied') fail(404, 'Order not found'); throw e; });
      if (!snap.exists()) fail(404, 'Order not found');
      const cur = toOrder(snap);
      if (u.role === 'waiter' && cur.waiterId !== u.id) fail(404, 'Order not found');
      if (cur.status === 'cancelled') fail(409, 'Order is cancelled');
      await needBill(u, cur, b.queuedAt);
      const day = (await tx.get(dayRef(cur.date))).data() as DaySummary | undefined;
      const { next, patch, log } = fn(cur, menuMap(md));
      if (log) tx.set(auditRef(), log);
      tx.update(orderRef(id), patch);
      tx.set(dayRef(cur.date), { ...applyToDay(day, cur, next), date: cur.date, updatedAt: serverTimestamp() }, { merge: true });
      return next;
      });
    };
    if (!x[2] && method === 'GET') return load();
    if (x[2] === 'items' && method === 'POST') {
      const lines = readLines(b.items);
      return change((cur, menu) => {
        const { items } = mergeItems(cur.items, buildItems(lines, menu, cur.priceCategory ?? 'nonac').items);
        const p = priceOrder(items, cur.discount ?? 0, !!cur.guest);
        return { next: { ...cur, items, ...p, status: 'confirmed' }, patch: { items: compactItems(items), ...p, status: 'confirmed' } };
      });
    }
    // Edit bill: quantities, rates, removed lines, discount. Waiters: only before the first print; admin: any time.
    if (!x[2] && method === 'PUT') {
      const lines = readLines(b.items);
      const discount = b.discount === undefined ? undefined : Number(b.discount);
      return change((cur, menu) => {
        if (u.role !== 'admin' && (cur.printCount ?? 0) > 0) fail(409, 'This bill is already printed. Ask the admin to change it.');
        // Lines already on the bill stay editable even if the item was removed from the menu since.
        for (const i of cur.items) if (!menu.has(i.menuItemId)) menu.set(i.menuItemId, { id: i.menuItemId, name: i.name, price: i.unitPrice, type: i.type, isThali: i.isThali, active: true });
        const { items } = buildItems(lines, menu, cur.priceCategory ?? 'nonac', { override: true, allowInactive: true });
        const p = priceOrder(items, discount ?? cur.discount ?? 0, !!cur.guest);
        const off = takenOff(cur.items, items);
        return { next: { ...cur, items, ...p }, patch: { items: compactItems(items), ...p }, ...(off ? { log: removed(u, 'billItem', off, { date: cur.date, shift: orderShift(cur), no: cur.billNo, amount: Math.max(0, Math.round((cur.total - p.total) * 100) / 100) }) } : {}) };
      });
    }
    // Payment (cash / online / not yet), guest bill on/off and discount: before or after printing (a wrong tap can be undone).
    if (x[2] === 'settle' && method === 'POST') {
      const payment = b.payment === undefined ? undefined : b.payment === 'cash' || b.payment === 'online' ? b.payment : null;
      return change((cur) => {
        const guest = b.guest === undefined ? !!cur.guest : !!b.guest;
        const discount = b.discount === undefined ? cur.discount ?? 0 : Number(b.discount);
        const p = priceOrder(cur.items, discount, guest);
        const pay = guest ? null : payment === undefined ? cur.payment ?? null : payment;
        // Guest name / remark: kept only on guest bills.
        const guestName = guest ? (b.guestName === undefined ? cur.guestName ?? '' : text(b.guestName, 60)) : '';
        return { next: { ...cur, ...p, guest, payment: pay, guestName }, patch: { ...p, guest, payment: pay, guestName, paidAt: serverTimestamp() } };
      });
    }
    /** A bill that may be merged / split: waiters only their own and only before printing; the admin also after printing. */
    const openBill = (d: DocumentSnapshot | null) => {
      if (!d?.exists()) fail(404, 'A bill was not found. Refresh.');
      const o = toOrder(d!);
      if (u.role !== 'admin' && o.waiterId !== u.id) fail(403, 'You can change only your own bills');
      need(o.status !== 'cancelled', `Bill ${o.billNo} is cancelled`, 409);
      need(u.role === 'admin' || (o.status === 'confirmed' && !(o.printCount ?? 0)), `Bill ${o.billNo} is already printed. Ask the admin.`, 409);
      return o;
    };
    // Merge bills / tables: all chosen bills (same hall) become one, which keeps the LOWEST order number; free tables just join it.
    if (x[2] === 'merge' && method === 'POST') {
      const ids = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).map(String).filter((i) => ID.test(i)))].slice(0, 20);
      const srcIds = ids(b.orders).filter((i) => i !== id), freeIds = ids(b.tables);
      need(srcIds.length + freeIds.length, 'Choose the bills or tables to merge');
      need(srcIds.length <= 14, 'Merge at most 15 bills at a time');
      const halls = asLayout(await liveDoc('config/layout')).halls;
      return runTransaction(db, async (tx) => {
        const st = ((await tx.get(TABLES())).data()?.t ?? {}) as Record<string, DocumentData>;
        const bills: Order[] = [];
        for (const s of [id, ...srcIds]) bills.push(openBill(await tx.get(orderRef(s)).catch(() => null)));
        for (const o of bills) await needBill(u, o);
        const cur = mergeKeeper(bills), rest = bills.filter((o) => o !== cur);
        const labelOf = new Map(halls[cur.priceCategory ?? 'nonac'].tables.map((t) => [t.id, t.label]));
        need(!freeIds.length || !cur.parcel, 'A parcel bill has no table');
        for (const t of freeIds) { need(labelOf.has(t), 'Table not found. Refresh.'); need(!keysOf(st, t).length, `Table ${labelOf.get(t)} is no longer free`); }
        const days = new Map<string, DaySummary | undefined>();
        for (const d of new Set(bills.map((o) => o.date))) days.set(d, (await tx.get(dayRef(d))).data() as DaySummary | undefined);
        const tableIds = [...new Set([...[cur, ...rest].flatMap((o) => o.tableIds ?? (o.tableId ? [o.tableId] : [])), ...freeIds])];
        const tableId = cur.tableId || tableIds[0] || '', tableLabel = tableIds.map((t) => labelOf.get(t) ?? '?').join('+');
        const change = { ...mergeBills([cur, ...rest]), status: 'confirmed' as const, tableLabel, ...(tableIds.length ? { tableIds } : {}), ...(tableId !== cur.tableId ? { tableId } : {}) };
        const next: Order = { ...cur, ...change };
        // Day totals: add the bigger bill, take the merged ones out (same day → applied one after another).
        days.set(cur.date, applyToDay(days.get(cur.date), cur, next));
        for (const o of rest) days.set(o.date, applyToDay(days.get(o.date), o, null));
        tx.update(orderRef(cur.id), { ...change, items: compactItems(next.items) });
        // The admin's list of merged bills keeps the old number and amount (the rules refuse the merge without it).
        for (const o of rest) {
          tx.delete(orderRef(o.id));
          tx.set(auditRef(`merge_${o.id}`), auditDoc(u, { type: 'merge', date: o.date, shift: orderShift(o), no: o.billNo, amount: o.total, into: cur.billNo, total: next.total }));
        }
        for (const [d, day] of days) tx.set(dayRef(d), { ...day, date: d, updatedAt: serverTimestamp() }, { merge: true });
        // Every table of the merged bill now points to it (shown as "3+5" on the floor plan).
        const keys = keysToMerge(st, cur.id, rest.map((o) => o.id), freeIds);
        const since = keys.map((k) => st[k]?.since as Timestamp | undefined).filter((s) => !!s).sort((p, r) => p!.toMillis() - r!.toMillis())[0] ?? Timestamp.now();
        const entry = busyEntry({ orderId: cur.id, orderNo: cur.orderNo, shift: orderShift(cur), waiterId: cur.waiterId, waiterName: cur.waiterName, since, persons: next.persons, seatName: cur.seatName, group: tableIds.length > 1 ? tableLabel : undefined });
        if (keys.length) tx.update(TABLES(), Object.fromEntries(keys.map((k) => [`t.${k}`, entry])));
        return next;
      });
    }
    // Split a bill: some of its items move to a new bill (next order number, same day + shift). The new bill gets one of
    // a merged bill's tables (`tableId`), else the next free part (B, C …) of the same table.
    if (x[2] === 'split' && method === 'POST') {
      const newId = String(b.idempotencyKey ?? '').toLowerCase();
      need(/^[0-9a-f-]{36}$/.test(newId) && newId !== id, 'Invalid idempotency key');
      const take = (Array.isArray(b.take) ? b.take : []).map(Number);
      const halls = asLayout(await liveDoc('config/layout')).halls;
      return runTransaction(db, async (tx) => {
        const dup = await tx.get(orderRef(newId));
        const cur = openBill(await tx.get(orderRef(id)).catch(() => null));
        if (dup.exists()) return { order: cur, created: toOrder(dup) }; // sent twice (lost reply)
        await needBill(u, cur);
        const st = ((await tx.get(TABLES())).data()?.t ?? {}) as Record<string, DocumentData>;
        const day = (await tx.get(dayRef(cur.date))).data() as (DaySummary & { seq?: number }) | undefined;
        const { moved, left } = splitItems(cur.items, take);
        const { no: seq, counters } = nextOrderNo(day, orderShift(cur));
        const tables = halls[cur.priceCategory ?? 'nonac'].tables, labelOf = (t: string) => tables.find((z) => z.id === t)?.label ?? '?';
        const held = Object.keys(st).filter((k) => st[k]?.orderId === id);
        const own = cur.tableIds ?? [], wanted = String(b.tableId ?? '');
        const movedKeys = own.length > 1 && own.includes(wanted) ? held.filter((k) => k === wanted || k.startsWith(`${wanted}__`)) : [];
        let table = { tableId: cur.tableId, tableLabel: cur.tableLabel }, keep: Json = {};
        const set: Record<string, DocumentData> = {};
        const persons = Math.max(0, Math.min(20, Math.round(Number(b.persons) || 0))), seatName = text(b.seatName, 30);
        const entry = busyEntry({ orderId: newId, orderNo: seq, shift: orderShift(cur), waiterId: cur.waiterId, waiterName: cur.waiterName, since: Timestamp.now(), persons, seatName });
        if (movedKeys.length) { // one table of a merged bill leaves with the new bill
          const stay = own.filter((t) => t !== wanted), group = stay.map(labelOf).join('+');
          table = { tableId: wanted, tableLabel: labelOf(wanted) };
          keep = { tableIds: stay, tableLabel: group, ...(cur.tableId === wanted ? { tableId: stay[0]! } : {}) };
          for (const k of movedKeys) set[k] = entry;
          for (const k of held) if (!movedKeys.includes(k)) set[k] = busyEntry({ ...st[k], group: stay.length > 1 ? group : undefined });
        } else if (held.length && cur.tableId) { // same table: next free part
          const tb = tables.find((z) => z.id === cur.tableId), taken = keysOf(st, cur.tableId), base = tb?.label ?? cur.tableLabel;
          const seat = [...PARTS.slice(0, tb?.seats ?? 2)].find((l) => !taken.includes(slotKey(cur.tableId, l))) ?? fail(409, `Table ${base}: all parts are in use.`);
          table = { tableId: cur.tableId, tableLabel: `${base}-${seat}` };
          if (cur.tableLabel === base) keep = { tableLabel: `${base}-A` };
          set[slotKey(cur.tableId, seat)] = entry;
        }
        const patch = { items: left, ...priceOrder(left, cur.discount ?? 0, !!cur.guest), status: 'confirmed' as const, ...keep };
        const next = { ...cur, ...patch } as Order;
        const created: Order = {
          id: newId, billNo: billNumber(seq, orderShift(cur)), orderNo: seq, date: cur.date, time: cur.time, shift: orderShift(cur), waiterId: cur.waiterId, waiterName: cur.waiterName, ...table,
          items: moved, ...priceOrder(moved, 0, !!cur.guest), guest: !!cur.guest, payment: cur.payment ?? null, status: 'confirmed', printCount: 0,
          createdAt: new Date(Date.parse(cur.createdAt) + 1).toISOString(), // listed next to the bill it came from
          offline: false, conflict: false, priceCategory: cur.priceCategory ?? 'nonac', ...(cur.parcel ? { parcel: true } : {}), ...(persons ? { persons } : {}), ...(seatName ? { seatName } : {}),
        };
        const { id: _id, ...data } = created;
        tx.update(orderRef(id), { ...patch, items: compactItems(left) });
        tx.set(orderRef(newId), { ...data, items: compactItems(moved), createdAt: Timestamp.fromDate(new Date(created.createdAt)) });
        tx.set(dayRef(cur.date), { ...applyToDay(applyToDay(day, cur, next), null, created), date: cur.date, ...counters, updatedAt: serverTimestamp() }, { merge: true });
        if (Object.keys(set).length) tx.update(TABLES(), Object.fromEntries(Object.entries(set).map(([k, v]) => [`t.${k}`, v])));
        return { order: next, created };
      });
    }
    if (x[2] === 'printed' && method === 'POST') {
      // No pre-read: the rules refuse a cancelled bill; the table comes from the bill on screen (only this bill's
      // own table entries are ever freed, so a wrong hint cannot free someone else's table).
      if (typeof b.tableId === 'string') {
        await updateDoc(orderRef(id), printPatch(u.id, b.copy, noted(b.at))).catch((e) => {
          if ((e as { code?: string }).code === 'permission-denied' || (e as { code?: string }).code === 'not-found') fail(409, 'Order is cancelled');
          throw e;
        });
        await freeTable(b.tableId, id).catch(() => undefined);
        return { ok: true };
      }
      const o = await load();
      if (o.status === 'cancelled') fail(409, 'Order is cancelled');
      await markPrinted(o.id, o.tableId, u.id, b.copy);
      return { ok: true };
    }
    // Sent as PDF: counts for the waiters' print limit like a print.
    if (x[2] === 'shared' && method === 'POST') {
      await updateDoc(orderRef(id), { ...(u.role === 'admin' ? {} : { shareCount: increment(1) }), prints: arrayUnion({ at: noted(b.at).toISOString(), by: u.id, kind: 'share' } satisfies BillPrint) });
      return { ok: true };
    }
    // Admin: one more print for the waiter although the limit is used up.
    if (x[2] === 'allow-print' && method === 'POST') {
      const a = await adminOnly(), o = await load(), batch = writeBatch(db);
      const max = printLimits(await loadSettings()).bill.max, extra = Math.max(0, (o.printCount ?? 0) + (o.shareCount ?? 0) - max + 1); // so exactly one is left
      batch.update(orderRef(id), { printExtra: extra });
      batch.set(auditRef(), auditDoc(a, { type: 'allow', date: o.date, shift: orderShift(o), no: o.billNo }));
      await batch.commit();
      return { ...o, printExtra: extra };
    }
    if (x[2] === 'cancel' && method === 'POST') {
      const a = await adminOnly();
      const o = await load();
      const reason = text(b.reason, 200);
      need(reason.length >= 3, 'Give a reason');
      if (o.status === 'cancelled') fail(409, 'Already cancelled');
      await change((cur) => ({ next: { ...cur, status: 'cancelled' }, patch: { status: 'cancelled', cancelReason: reason, cancelledBy: a.id, cancelledAt: serverTimestamp() },
        log: removed(a, 'bill', reason, { date: cur.date, shift: orderShift(cur), no: cur.billNo, amount: cur.total }) }));
      await freeTable(o.tableId, o.id).catch(() => undefined);
      return { ok: true };
    }
  }

  // ===== tables: layout (admin edits) + live status =====
  if (key === 'GET /tables') {
    await me();
    const [lay, st] = await Promise.all([liveDoc('config/layout'), liveDoc('tableStatus/main')]);
    return { layout: asLayout(lay), status: tableStatusView(st) };
  }
  if (key === 'PUT /layout') {
    const a = await adminOnly();
    const lay = readLayout(b), old = asLayout(await liveDoc('config/layout')), batch = writeBatch(db);
    const off = (['ac', 'nonac'] as const).flatMap((h) => old.halls[h].tables.filter((tb) => !lay.halls[h].tables.some((n) => n.id === tb.id)).map((tb) => tb.label));
    if (off.length) batch.set(auditRef(), removed(a, 'table', off.join(', ')));
    batch.set(doc(db, 'config/layout'), { ...lay, updatedAt: serverTimestamp() });
    await batch.commit();
    return lay;
  }
  // Manual free: with the bill's id → every table of that bill (a merged bill frees all its tables; a split part only itself).
  // The bill stays (not printed): it is marked "table freed without printing" with who/when, so the admin can check it.
  if ((x = m(/^\/tables\/([\w-]+)\/free$/)) && method === 'POST') {
    const u = await me(), orderId = ID.test(String(b.orderId ?? '')) ? String(b.orderId) : undefined;
    await freeTable(x[1]!, orderId);
    // Rules allow it only while the bill is open and unprinted; a printed bill needs no mark.
    if (orderId) await updateDoc(orderRef(orderId), { freedAt: serverTimestamp(), freedBy: u.id, freedByName: u.displayName }).catch(() => undefined);
    return { ok: true };
  }

  // ===== opening cash at the counter =====
  if (key === 'GET /opening-cash') {
    await me();
    const from = q.from ?? istToday(), to = q.to ?? from;
    need(DATE.test(from) && DATE.test(to), 'Date must be YYYY-MM-DD');
    return openingCash(from, to);
  }
  if (key === 'PUT /opening-cash') {
    const u = await me();
    const date = String(b.date ?? istToday()), shift = Number(b.shift ?? bizNow().shift), amount = Number(b.amount);
    need(validShift(shift), 'Invalid shift');
    // The cash left for tomorrow's first shift is counted when tonight's last one is closed.
    need(DATE.test(date) && (date <= istToday() || (shift === shifts()[0]!.id && date === addDays(istToday(), 1))), 'Choose a valid date (not in the future)');
    need(Number.isFinite(amount) && amount >= 0 && amount <= 1_000_000 && Math.round(amount * 100) === amount * 100, 'Enter an amount between ₹0 and ₹10,00,000');
    if (u.role !== 'admin') {
      // Opening cash of a shift that has started, or (the same record) closing cash of the shift before it while that is not closed.
      const n = bizNow(noted(b.queuedAt)), now = waiterShifts(await locksOf(n.date), n), it = { date, shift }, before = prevShift(date, shift);
      const may = async (s: { date: string; shift: Shift }) => now.some((v) => sameShift(v, s)) && await hasStarted(s, n);
      const closing = await may(before) && !isLocked(await locksOf(before.date), before.shift);
      if (!closing && !await may(it)) fail(423, 'late');
      await needOpen(u, date, shift);
      const of = closing ? before : it;
      if (!b.queuedAt && await prevOpen(of.date, of.shift)) fail(423, 'prev');
    }
    await runTransaction(db, async (tx) => {
      const old = (await tx.get(cashRef(date, shift))).data()?.amount as number | undefined;
      if (old === amount) return;
      if (old !== undefined && u.role !== 'admin') fail(423, 'set'); // entered once: then only the admin changes it
      tx.set(cashRef(date, shift), { date, shift, amount, by: u.id, byName: u.displayName, at: serverTimestamp() });
      tx.set(auditRef(), auditDoc(u, { type: 'opening', date, shift, from: old ?? null, to: amount }));
    });
    return { date, shift, amount, byName: u.displayName };
  }

  // ===== shift report (one shift's totals; waiters read the day totals, admin reads the bills) =====
  if (key === 'GET /shift-report') {
    const u = await me();
    const date = q.date ?? istToday();
    need(DATE.test(date), 'Date must be YYYY-MM-DD');
    const shift = validShift(Number(q.shift)) ? Number(q.shift) : bizNow().shift;
    const admin = u.role === 'admin', sk = String(shift);
    const after = nextShift(date, shift);
    const dayOf = (d: string) => getDoc(dayRef(d)).then((x) => x.data() as (DaySummary & { closed?: boolean }) | undefined);
    const [locks0, day, cash, nextCash, nextDay, expenses] = await Promise.all([
      locksOf(date),
      dayOf(date),
      getDoc(cashRef(date, shift)),
      getDoc(cashRef(after.date, after.shift)),
      after.date !== date && after.date < istToday() ? dayOf(after.date) : undefined, // a closed next day keeps its opening cash in its own record
      // everyone's expenses, for waiters too (the POS is usually logged in as one): only their sum leaves this function
      queryExpenses(u, date, date, true).then((xs) => xs.filter((e) => e.shift === shift)),
    ]);
    if (day && lostLocks(day, locks0, date).length) await heal(u, date, day);
    const locks = await locksOf(date); // (live: no read)
    // The day record keeps each shift's totals up to date with every bill (same transaction), so nobody needs to
    // read the bills themselves (that was up to 2,000 reads per open on a busy day).
    let summary = day?.shifts?.[sk] ?? summarize([]);
    // Bills counted before halls kept their cash / online part: the admin's report counts that day once more.
    // The same for the admin's numbers per user (at most every 30 minutes, in case a phone still has an older app).
    const recount = admin && day && !day.closed && (!paidSplitOk(summary) || (!(userCountsOk(summary) && userMoreOk(summary)) && Date.now() - Number(localStorage.getItem(RECOUNTED)) > 30 * 60_000));
    if (recount) { localStorage.setItem(RECOUNTED, String(Date.now())); summary = (await recountDay(date)).shifts[sk] ?? summary; }
    const opening = ((cash.data()?.amount as number | undefined) ?? 0) + (day?.openingCashByShift?.[sk] ?? 0);
    const spent = Math.round((sumOf(expenses) + (day?.expensesByShift?.[sk] ?? 0)) * 100) / 100;
    const prints: ShiftPrint[] = day?.prints?.[sk] ?? [];
    const nextOpening = (nextCash.data()?.amount as number | undefined) ?? (after.date === date ? day : nextDay)?.openingCashByShift?.[String(after.shift)] ?? null;
    const lock = locks[sk], nextStart = after.date === date ? day?.starts?.[after.shift] : undefined;
    return { date, shift, ...(lock ? { lock } : {}), summary: { ...mergeSummaries(summarize([]), summary), ...(admin ? {} : { byWaiter: [] }) }, openingCash: opening, expensesTotal: spent, nextOpening, cashAdjust: day?.cashAdjust?.[sk] ?? 0, dayShifts: Object.keys(day?.shifts ?? {}).map(Number), startAt: startIn(day?.starts?.[sk] ?? (day && !day.closed && summary.orderCount + summary.cancelledCount ? await firstSale(date, shift) : null), date, shift), endAt: endIn(prints, date, shift, nextStart), ...(nextStart ? { nextStart } : {}), waiterPrints: waiterPrints(prints, lock?.reopenedAt), ...(admin ? { prints } : {}) };
  }
  // Round off of the cash in hand (+ / −), kept in the day record like the print log (1 write, no extra read). 0 removes it.
  if (key === 'PUT /shift-report/adjust') {
    const u = await me();
    const date = String(b.date ?? ''), shift = Number(b.shift), amount = Number(b.amount);
    need(DATE.test(date) && validShift(shift), 'Invalid shift');
    need(Number.isFinite(amount) && Math.abs(amount) <= 1_000_000 && Math.abs(Math.round(amount * 100) - amount * 100) < 1e-6, 'Enter an amount between ₹0 and ₹10,00,000');
    if (u.role !== 'admin') { const n = bizNow(); if (!waiterShifts(await locksOf(n.date), n).some((s) => sameShift(s, { date, shift }))) fail(423, 'late'); await needOpen(u, date, shift); }
    await runTransaction(db, async (tx) => {
      const day = (await tx.get(dayRef(date))).data() as DaySummary | undefined, old = day?.cashAdjust?.[shift] ?? 0;
      if (old === amount) return;
      if (day) tx.update(dayRef(date), { [`cashAdjust.${shift}`]: amount });
      else if (dayOpen(date)) tx.set(dayRef(date), { ...daySummary([]), date, cashAdjust: { [shift]: amount }, updatedAt: serverTimestamp() }); // no bill yet today
      else fail(404, 'No orders in this shift yet');
      tx.set(auditRef(), auditDoc(u, { type: 'adjust', date, shift, from: old, to: amount }));
    });
    return { ok: true };
  }
  // A shift report was printed or sent: noted in the day record, so the admin sees when and by whom. A waiter's report
  // closes the shift (once): from then on only the admin changes it or opens it again.
  if (key === 'POST /shift-report/printed') {
    const u = await me();
    const date = String(b.date ?? ''), shift = Number(b.shift), at = Date.parse(String(b.at ?? '')), now = hotelNow().getTime();
    need(DATE.test(date) && validShift(shift), 'Invalid shift');
    need(at > now - 72 * 3600_000 && at < now + 5 * 60_000, 'Invalid time');
    const when = new Date(at).toISOString(), batch = writeBatch(db);
    const entry: ShiftPrint = { at: when, by: u.displayName, user: u.id, ...(b.kind === 'pdf' || b.kind === 'whatsapp' ? { kind: b.kind } : {}), ...(u.role === 'admin' ? { admin: true } : {}) };
    batch.update(dayRef(date), { [`prints.${shift}`]: arrayUnion(entry) });
    if (u.role !== 'admin' && !isLocked(await locksOf(date), shift)) {
      batch.set(lockRef(date), { date, last: String(shift), s: { [shift]: { on: true, at: when, by: u.id } } }, { merge: true });
      batch.set(auditRef(), auditDoc(u, { type: 'lock', date, shift }));
    }
    await batch.commit();
    return { ok: true };
  }
  // Waiters: the shift that must be completed before the next bill can be taken (null = go on).
  if (key === 'GET /shift-ready') {
    const u = await me(), n = bizNow(), goes = u.role === 'admin' ? null : openShift(n, await locksOf(n.date));
    const prev = goes ? await prevOpen(n.date, goes) : null;
    if (!q.open) return { prev };
    // The Shift page: every shift of today and the day before that was not closed (2 reads; the locks are live).
    const dates = [addDays(n.date, -1), n.date], days = await Promise.all(dates.map(async (d) => [d, (await getDoc(dayRef(d))).data()] as const)), locks = await Promise.all(dates.map(async (d) => [d, await locksOf(d)] as const));
    return { prev, open: toClose(Object.fromEntries(days), Object.fromEntries(locks), n) };
  }
  if (key === 'GET /shift-lock') { const u = await me(), date = q.date ?? istToday(); need(DATE.test(date), 'Date must be YYYY-MM-DD'); if (u.role !== 'admin') await heal(u, date); return { date, locks: await locksOf(date) }; }
  // Admin: close a shift without printing, or open it again (its report may then be printed again).
  if (key === 'POST /shift-lock') {
    const a = await adminOnly(), date = String(b.date ?? ''), shift = Number(b.shift), on = !!b.locked, when = hotelNow().toISOString(), batch = writeBatch(db);
    need(DATE.test(date) && validShift(shift), 'Invalid shift');
    batch.set(lockRef(date), { date, last: String(shift), s: { [shift]: on ? { on, at: when, by: a.id } : { on, reopenedAt: when, reopenedBy: a.id } } }, { merge: true });
    batch.set(auditRef(), auditDoc(a, { type: on ? 'lock' : 'unlock', date, shift }));
    await batch.commit();
    return { ok: true };
  }

  // ===== the admin's checks: who changed what, merged bills, order numbers, prints =====
  if (key === 'GET /checks') {
    await adminOnly();
    const date = q.date ?? istToday();
    need(DATE.test(date), 'Date must be YYYY-MM-DD');
    const [dayDoc, aud, locks, open] = await Promise.all([getDoc(dayRef(date)), getDocs(query(col('audit'), where('date', '==', date))), locksOf(date), getDocs(query(col('orders'), where('date', '==', date), where('status', '==', 'confirmed')))]);
    const day = dayDoc.data() as (DaySummary & { closed?: boolean }) | undefined;
    const audit = aud.docs.map(toAudit).sort((p, r) => (r.at ?? '').localeCompare(p.at ?? ''));
    const log = day?.closed ? (await getDoc(doc(db, 'printLog', date))).data()?.missing as Record<string, number[]> | undefined : undefined;
    const numbers = [...new Set([...Object.keys(day?.seqs ?? {}), ...Object.keys(day?.shifts ?? {})])].map(Number).sort((p, r) => shiftPos(p) - shiftPos(r)).map((shift) => {
      const last = nextOrderNo(day, shift).no - 1, sum = day?.shifts?.[shift], have = (sum?.orderCount ?? 0) + (sum?.cancelledCount ?? 0);
      const of = audit.filter((x) => x.shift === shift), merged = of.flatMap((x) => (x.type === 'merge' ? [x.no!] : [])), deleted = of.flatMap((x) => (x.type === 'delete' ? x.nos ?? [] : []));
      const why = new Set([...merged, ...deleted]);
      return { shift, last, have, merged, deleted, missing: Math.max(0, last - have - why.size), ...(log?.[shift] ? { missingNos: log[shift]!.map((n) => billNumber(n, shift)).filter((n) => !why.has(n)) } : {}) };
    }).filter((n) => n.last);
    return { date, closed: !!day?.closed, audit, locks, numbers, waiters: day?.byWaiter ?? [],
      open: open.docs.map(toOrder).sort((p, r) => billSeq(p) - billSeq(r)).map((o) => ({ id: o.id, billNo: o.billNo, total: o.total, waiterName: o.waiterName, priceCategory: o.priceCategory, parcel: o.parcel, printCount: o.printCount ?? 0, shift: orderShift(o) })) } satisfies DayChecks;
  }
  // Everything deleted on a day (by the time it was deleted), and by whom.
  if (key === 'GET /deleted') {
    await adminOnly();
    const date = q.date ?? istToday();
    need(DATE.test(date), 'Date must be YYYY-MM-DD');
    const { start, end } = istRange(date, date, undefined, undefined, dayOffset());
    const rows = (await getDocs(query(col('audit'), where('at', '>=', Timestamp.fromDate(start)), where('at', '<', Timestamp.fromDate(end)), orderBy('at', 'desc')))).docs.map(toAudit);
    return { date, rows: rows.filter((r) => ['delete', 'merge', 'removed'].includes(r.type)) };
  }
  // Every print of a day: today's bills page by page, closed days from their own record (1 read).
  if (key === 'GET /checks/prints') {
    const a = await adminOnly(), date = q.date ?? istToday();
    const log = date < istToday() ? (await getDoc(doc(db, 'printLog', date))).data()?.rows as string[] | undefined : undefined;
    if (log) return { rows: log.map(readRow).sort((p, r) => p.billNo.localeCompare(r.billNo, undefined, { numeric: true })), more: false };
    const r = await queryOrders(a, { from: date, to: date, limit: '50', ...(q.before ? { before: q.before } : {}) });
    return { rows: r.orders.map((o) => ({ id: o.id, billNo: o.billNo, total: o.total, waiterId: o.waiterId, waiterName: o.waiterName, prints: o.prints ?? [] })), more: r.more, before: r.orders.at(-1)?.createdAt };
  }
  // Counts the bills themselves (1 read per bill, only when the admin asks) and compares with the saved totals.
  if (key === 'GET /checks/recount') {
    await adminOnly();
    const date = String(q.date ?? '');
    need(DATE.test(date), 'Date must be YYYY-MM-DD');
    const [dayDoc, docs] = await Promise.all([getDoc(dayRef(date)), getDocs(query(col('orders'), where('date', '==', date)))]);
    const day = dayDoc.data() as (DaySummary & { closed?: boolean }) | undefined;
    need(!day?.closed, 'This day is already closed: it was checked when it was closed', 409);
    const all = docs.docs.map(toOrder), real = daySummary(all), missing = missingOf(day, all) as Record<string, number[]>;
    return { rows: [...new Set([...Object.keys(day?.shifts ?? {}), ...Object.keys(real.shifts)])].map((s) => ({ shift: Number(s), saved: day?.shifts?.[s]?.totalAmount ?? 0, counted: real.shifts[s]?.totalAmount ?? 0, missing: (missing[s] ?? []).map((n) => billNumber(n, Number(s))) })) };
  }
  // Entries by others since the admin last looked (Dashboard hint; at most 20 reads).
  if (key === 'GET /checks/new') {
    const a = await adminOnly(), since = Date.parse(q.since ?? '');
    const xs = (await getDocs(query(col('audit'), where('at', '>', Timestamp.fromMillis(Number.isFinite(since) ? since : Date.now() - 86_400_000)), limit(20)))).docs.map(toAudit).filter((x) => x.by !== a.id && x.type !== 'removed'); // (deletions have their own page)
    return { count: xs.length, alerts: xs.filter((x) => x.type === 'device' || x.type === 'mismatch').length };
  }

  // ===== shared Bluetooth printer: one print station + a queue =====
  // Other phones only need to know if the station is online: they do not watch the queue (that costs reads).
  if (key === 'GET /print-station') { await me(); return { station: stationView(await liveDoc('printStation/main')), pending: lives.has('jobs:pending') ? await pendingJobs() : 0 }; }
  if (key === 'POST /print-station/heartbeat') {
    const u = await me();
    deviceOk(b.deviceId);
    const printerName = b.printerName == null ? null : text(b.printerName, 60);
    const cur = stationView(await liveDoc('printStation/main'));
    if (cur && cur.deviceId !== b.deviceId && cur.online && !b.takeover) fail(409, `${cur.userName}'s device is already the print station`);
    const changed = !cur || cur.deviceId !== b.deviceId || cur.printerName !== printerName;
    if (changed || Date.now() - lastPersist > HEARTBEAT_SAVE_MS) {
      lastPersist = Date.now();
      await setDoc(doc(db, 'printStation/main'), { deviceId: b.deviceId, userId: u.id, userName: u.displayName, printerName, lastSeen: Timestamp.now() });
    }
    return { station: { deviceId: b.deviceId, userName: u.displayName, printerName, lastSeen: new Date().toISOString(), online: true }, pending: await pendingJobs() };
  }
  if (key === 'POST /print-station/leave') {
    await me();
    if ((await liveDoc('printStation/main'))?.deviceId === b.deviceId) await deleteDoc(doc(db, 'printStation/main'));
    return { ok: true };
  }
  if (key === 'POST /print-jobs') {
    const u = await me();
    const oid = String(b.orderId ?? '');
    need(ID.test(oid), 'Invalid id');
    const od = await getDoc(orderRef(oid));
    if (!od.exists()) fail(404, 'Order not found');
    const o = toOrder(od);
    if (u.role === 'waiter' && o.waiterId !== u.id) fail(404, 'Order not found');
    if (o.status === 'cancelled') fail(409, 'Order is cancelled');
    await needBill(u, o); // completed shift: waiters only look at its bills
    need(o.items.length > 0, 'This bill has no items');
    const copy = b.copy === 'customer' ? 'customer' : 'desk';
    const jobRef = (c: string) => doc(db, 'printJobs', `${o.id}-p${o.printCount ?? 0}-${c}`), ref = jobRef(copy);
    const left = printsLeft(await loadSettings(), 'bill', u.role, billUsed(o));
    await runTransaction(db, async (tx) => {
      const j = (await tx.get(ref)).data();
      if (j && j.status !== 'failed') return; // already queued / printing / done
      // The admin's print limit: the other copy still waiting in the queue counts too.
      const other = left === 1 ? (await tx.get(jobRef(copy === 'desk' ? 'customer' : 'desk'))).data() : undefined;
      if (left !== null && left - (other && other.status !== 'failed' ? 1 : 0) < 1) fail(409, 'This bill was already printed as often as the admin allows. Ask the admin.');
      // The job carries a copy of the bill, so the station can print any waiter's order.
      tx.set(ref, {
        orderId: o.id, billNo: o.billNo, tableLabel: o.tableLabel, order: clean(o), copy, requestedBy: u.id, requestedByName: u.displayName,
        status: 'queued', attempts: 0, error: null, leaseUntil: null, createdAt: Timestamp.now(), expiresAt: Timestamp.fromMillis(Date.now() + 86_400_000),
      });
    });
    return { job: { id: ref.id, orderId: o.id, billNo: o.billNo, tableLabel: o.tableLabel, status: 'queued', attempts: 0, error: null, requestedByName: u.displayName, createdAt: new Date().toISOString(), printedAt: null }, station: stationView(await liveDoc('printStation/main')) };
  }
  if (key === 'GET /print-jobs') {
    await me();
    return (await getDocs(query(col('printJobs'), where('status', 'in', ['queued', 'printing']), orderBy('createdAt'), limit(20)))).docs.map(jobView);
  }
  if (key === 'POST /print-jobs/claim') {
    await me();
    deviceOk(b.deviceId);
    if ((await liveDoc('printStation/main'))?.deviceId !== b.deviceId) fail(409, 'This device is not the print station');
    // Only one station exists (checked above) and it prints one job at a time, so a job is taken straight from the
    // live copy: no query, no transaction, no "printing" write. Printed → the job is deleted (deletes have room to spare).
    const jobs = (await pendingDocs()).filter((d) => d.exists()).sort((p, r) => (p.data()!.createdAt?.toMillis?.() ?? 0) - (r.data()!.createdAt?.toMillis?.() ?? 0));
    for (const c of jobs.slice(0, 5)) {
      const j = c.data()!;
      const free = j.status === 'queued' || (j.status === 'printing' && (!j.leaseUntil || j.leaseUntil.toMillis() < Date.now()));
      if (!free) continue;
      if (j.attempts >= MAX_ATTEMPTS) { await updateDoc(c.ref, { status: 'failed', error: j.error ?? 'Printer did not confirm the bill' }); continue; }
      claimed.set(c.id, { orderId: j.orderId, tableId: (j.order?.tableId as string) ?? '', attempts: j.attempts + 1, by: j.requestedBy as string, copy: j.copy as string });
      return { job: { ...jobView(c), status: 'printing', attempts: j.attempts + 1 }, order: j.order, copy: j.copy ?? 'desk', by: j.requestedBy, settings: await loadSettings() };
    }
    return { job: null };
  }
  if ((x = m(/^\/print-jobs\/([\w-]+)\/result$/)) && method === 'POST') {
    await me();
    deviceOk(b.deviceId);
    const ref = doc(db, 'printJobs', x[1]!);
    const mine = claimed.get(x[1]!);
    claimed.delete(x[1]!);
    // Claimed by this phone just now: write the result straight away (no read).
    const out = mine ? await (async () => {
      if (b.ok) { await deleteDoc(ref); return { status: 'done', ...mine }; }
      const failed = mine.attempts >= MAX_ATTEMPTS;
      await updateDoc(ref, { status: failed ? 'failed' : 'queued', attempts: mine.attempts, error: text(b.error, 200) || 'Print failed', leaseUntil: null });
      return { status: failed ? 'failed' : 'retry', ...mine, tableId: '' };
    })() : await runTransaction(db, async (tx) => {
      const j = (await tx.get(ref)).data() ?? fail(404, 'Print job not found');
      if (j.status !== 'printing' || j.claimedBy !== b.deviceId) fail(409, 'This print job is no longer assigned to this device');
      if (b.ok) { tx.update(ref, { status: 'done', printedAt: Timestamp.now(), error: null, leaseUntil: null }); return { status: 'done', orderId: j.orderId as string, tableId: (j.order?.tableId as string) ?? '', by: j.requestedBy as string, copy: j.copy as string }; }
      const failed = j.attempts >= MAX_ATTEMPTS;
      tx.update(ref, { status: failed ? 'failed' : 'queued', error: text(b.error, 200) || 'Print failed', leaseUntil: null });
      return { status: failed ? 'failed' : 'retry', orderId: j.orderId as string, tableId: '', by: '', copy: '' };
    });
    if (out.status === 'done') await markPrinted(out.orderId, out.tableId, out.by, out.copy).catch(() => undefined);
    return { status: out.status };
  }
  if ((x = m(/^\/print-jobs\/([\w-]+)$/)) && method === 'GET') {
    await me();
    const d = await getDoc(doc(db, 'printJobs', x[1]!));
    if (!d.exists()) fail(404, 'Print job not found');
    return { job: jobView(d), station: stationView(await liveDoc('printStation/main')) };
  }

  // ===== dashboard & history (admin) =====
  if (key === 'GET /dashboard') {
    const a = await adminOnly();
    compactSoon(a);
    const from = q.from ?? istToday(), to = q.to ?? from;
    need(DATE.test(from) && DATE.test(to), 'Date must be YYYY-MM-DD');
    need(from <= to, 'Start date is after end date');
    const filtered = !!(q.waiterId || q.tableId || q.menuItemId || q.fromTime || q.toTime || q.status);
    const { start, end } = istRange(from, to, undefined, undefined, dayOffset());
    const [range, recent] = await Promise.all([
      rangeSummary(from, to),
      getDocs(query(col('orders'), where('createdAt', '>=', Timestamp.fromDate(start)), where('createdAt', '<', Timestamp.fromDate(end)), orderBy('createdAt', 'desc'), limit(5))), // Dashboard: latest 5 bills
    ]);
    // Filters (waiter / item / time) need the bills themselves: only today's bills still exist.
    const summary = filtered ? summarize((await queryOrders(a, q)).orders) : range.summary;
    return { from, to, summary, halls: filtered ? undefined : range.halls, wholeMonths: range.wholeMonths, recent: recent.docs.map(toOrder), expensesTotal: range.expensesTotal, openingCash: range.openingCash };
  }
  // Admin report totals for any period (closed days / months / years + today).
  if (key === 'GET /report') {
    await adminOnly();
    const from = q.from ?? istToday(), to = q.to ?? from;
    need(DATE.test(from) && DATE.test(to), 'Date must be YYYY-MM-DD');
    need(from <= to, 'Start date is after end date');
    return { from, to, ...(await rangeSummary(from, to)) };
  }
  // Monthly History: this year's closed months (+ this month so far) and every closed year.
  if (key === 'GET /history' || key === 'GET /monthly') {
    await adminOnly();
    const today = istToday(), curMonth = today.slice(0, 7);
    const [months, years, days] = await Promise.all([
      getDocs(query(col('monthlySummaries'), orderBy('month', 'desc'))),
      getDocs(query(col('yearlySummaries'), orderBy('year', 'desc'))),
      rangeSummary(`${curMonth}-01`, today),
    ]);
    const row = (d: DocumentData) => ({ ...mergeSummaries(summarize([]), d as Summary), expensesTotal: d.expensesTotal ?? 0, openingCash: d.openingCash ?? 0, halls: d.halls ?? {} });
    const current = { month: curMonth, current: true, ...row({ ...days.summary, expensesTotal: days.expensesTotal, openingCash: days.openingCash, halls: days.halls }) };
    const monthRows = [current, ...months.docs.filter((d) => d.id !== curMonth).map((d) => ({ month: d.id, ...row(d.data()) }))];
    if (key === 'GET /monthly') return monthRows;
    return { months: monthRows, years: years.docs.map((d) => ({ year: d.id, ...row(d.data()) })) };
  }
  // Cash book: date, shift, cash in hand + the admin's notes. Ended months come from their own record (1 read).
  if (key === 'GET /cash-book') {
    await adminOnly();
    const month = q.month ?? istToday().slice(0, 7);
    need(/^\d{4}-\d{2}$/.test(month), 'Invalid month');
    const book = await monthCash(month);
    const rows = Object.entries(book.rows).map(([k, cash]) => ({ date: k.slice(0, 10), shift: Number(k.slice(11)), cash, online: book.online[k], note: book.notes[k] }))
      .sort((p, r) => p.date.localeCompare(r.date) || shiftPos(p.shift) - shiftPos(r.shift));
    // Ended before the shifts kept their online money: the month's own total is still there.
    const old = month < istToday().slice(0, 7) && (!rows.length || rows.some((r) => r.online === undefined)) ? (await getDoc(doc(db, 'monthlySummaries', month))).data() : undefined;
    const missing = !rows.length && !!old;
    return { month, rows, total: cashTotal(rows), onlineTotal: old ? Number(old.onlineAmount ?? 0) : onlineTotal(rows), ...(missing ? { missing } : {}) } satisfies CashBook;
  }
  if (key === 'PUT /cash-book/note') {
    await adminOnly();
    const date = String(b.date ?? ''), shift = Number(b.shift), note = text(b.note, 200);
    need(DATE.test(date) && validShift(shift), 'Invalid shift');
    await setDoc(cashBookRef(date.slice(0, 7)), { notes: { [cashKey(date, shift)]: note || deleteField() } }, { merge: true });
    return { ok: true };
  }
  if (key === 'POST /maintenance/rollup') { await adminOnly(); return runCompaction(); }


  // ===== expenses (daily hotel costs; admin + waiters) =====
  if (key === 'GET /expenses') {
    const u = await me();
    const from = q.from ?? istToday(), to = q.to ?? from;
    const expenses = await queryExpenses(u, from, to);
    return { from, to, expenses, total: sumOf(expenses) };
  }
  if (key === 'POST /expenses') {
    const u = await me();
    const description = text(b.description, 120) || DEFAULT_EXPENSE, amount = Number(b.amount), date = String(b.date ?? ''), time = String(b.time ?? '');
    const shift = expenseShift({ time, shift: Number(b.shift) });
    need(Number.isFinite(amount) && amount > 0 && amount <= 1_000_000 && Math.round(amount * 100) === amount * 100, 'Enter an amount between ₹0.01 and ₹10,00,000');
    need(DATE.test(date) && date <= istToday(), 'Choose a valid date (not in the future)');
    need(TIME.test(time), 'Choose a valid time');
    if (u.role !== 'admin') { // waiters: only the shift that is running or ended last, and not once it is closed
      const n = bizNow(noted(b.queuedAt));
      if (!waiterShifts(await locksOf(n.date), n).some((s) => sameShift(s, { date, shift }))) fail(423, 'late');
      await needOpen(u, date, shift);
    }
    // clientId: given by the offline queue so a resend after a lost reply never adds the expense twice.
    const id = typeof b.clientId === 'string' && ID.test(b.clientId) ? b.clientId : newId('e');
    if (b.clientId) {
      const old = await getDoc(doc(db, 'expenses', id)).catch(() => null);
      if (old?.exists()) return { id, ...(old.data() as object) };
    }
    await setDoc(doc(db, 'expenses', id), { description, amount, date, time, shift, addedBy: u.id, addedByName: u.displayName, createdAt: serverTimestamp() });
    return { id, description, amount, date, time, shift, addedBy: u.id, addedByName: u.displayName };
  }
  if ((x = m(/^\/expenses\/([\w-]+)$/)) && method === 'DELETE') {
    const u = await me(), ref = doc(db, 'expenses', x[1]!);
    const e = (await getDoc(ref)).data();
    if (!e) return { ok: true }; // already deleted
    const shift = expenseShift(e as { time: string; shift?: number });
    if (u.role !== 'admin') { if (!dayOpen(e.date, bizNow(noted(b.queuedAt)))) fail(423, 'late'); await needOpen(u, e.date, shift); }
    const batch = writeBatch(db);
    batch.delete(ref); // rules: admin, or the person who added it, only together with its line in the admin's list
    batch.set(auditRef(`expense_${ref.id}`), removed(u, 'expense', e.description, { date: e.date, shift, amount: e.amount }));
    await batch.commit();
    return { ok: true };
  }

  // ===== settings, backups =====
  if (key === 'GET /settings') { await me(); return loadSettings(); }
  if (key === 'PUT /settings') {
    await adminOnly();
    // Each Settings section sends only its own fields; the rest stay as saved.
    const cur = await loadSettings();
    b = { ...cur, ...b };
    const s = {
      hotelName: text(b.hotelName, 60), address: text(b.address, 160), phone: text(b.phone, 40), gstin: text(b.gstin, 20),
      footer: text(b.footer, 120), paperWidth: Number(b.paperWidth) === 80 ? 80 : 58,
      printFont: printFont(b as Pick<Settings, 'printFont'>),
      shiftReport: shiftSetup(b as Pick<Settings, 'shiftReport'>),
      printLimit: printLimits(b as Pick<Settings, 'printLimit'>),
      shifts: checkShifts(b.shifts) ?? fail(400, 'Check the shift times: each shift must start after the one before it ends, and the last one must end before the first one starts.'),
    };
    const forOldApps = oldShiftTimes(s.shifts);
    need(s.hotelName, 'Hotel name is required');
    await setDoc(doc(db, 'hotelSettings/main'), { ...s, ...((cur as { names?: Names }).names ? { names: (cur as { names?: Names }).names } : {}), ...(forOldApps ? { shiftTimes: forOldApps } : {}), updatedAt: serverTimestamp() });
    setShifts(s.shifts);
    return s;
  }
  if (key === 'GET /backups') {
    await adminOnly();
    return (await getDocs(query(col('backups'), orderBy('createdAt', 'desc'), limit(100)))).docs.map((d) => ({ name: d.id, size: d.data().size ?? 0, created: iso(d.data().createdAt) }));
  }
  if ((x = m(/^\/backups\/(.+)$/))) {
    await adminOnly();
    const name = decodeURIComponent(x[1]!);
    need(/^[A-Za-z0-9_.-]+\.json$/.test(name), 'Invalid backup name');
    const parts = await getDocs(collection(db, 'backups', name, 'chunks'));
    if (parts.empty) fail(404, 'Backup not found');
    const bufs = parts.docs.sort((p, r) => Number(p.id) - Number(r.id)).map((d) => (d.data().data as Bytes).toUint8Array());
    const all = new Uint8Array(bufs.reduce((s, p) => s + p.length, 0));
    let off = 0;
    for (const p of bufs) { all.set(p, off); off += p.length; }
    return new Blob([await gunzip(all)], { type: 'application/json' });
  }

  // ===== Android app update (config/apkUpdate; live listener: repeat checks are free) =====
  if (key === 'GET /apk-update') {
    await me();
    const d = await liveDoc('config/apkUpdate');
    return d ? { versionCode: d.versionCode, versionName: d.versionName, url: d.url, notes: d.notes ?? '', updatedAt: iso(d.updatedAt) } : null;
  }
  if (key === 'PUT /apk-update') { // the admin only gives the Drive link; the version number goes up by itself
    await adminOnly();
    const v = nextApkUpdate(b.url, (await liveDoc('config/apkUpdate'))?.versionCode as number | undefined);
    if (typeof v === 'string') fail(400, v);
    await setDoc(doc(db, 'config/apkUpdate'), { ...(v as object), updatedAt: serverTimestamp() });
    return v;
  }

  return fail(404, 'Not found');
}
