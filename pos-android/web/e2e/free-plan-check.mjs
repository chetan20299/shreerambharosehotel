// Free-plan (Firestore + Firebase Auth, no server) end-to-end check against the local emulators.
// Run: npm run test:free   (repo root) — starts the Auth + Firestore emulators and the Vite dev server.
// Drives the REAL browser backend (src/services/api.ts → firebaseBackend.ts) in Chromium, and attacks
// firestore.rules directly over REST to prove the database refuses what the app would never send.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { spawn, execSync } from 'node:child_process';

const APP = process.env.APP_URL ?? 'http://localhost:5173';
const AUTH = 'http://127.0.0.1:9099', FS = 'http://127.0.0.1:8080', PROJECT = 'demo-srbh';
const DOCS = `${FS}/v1/projects/${PROJECT}/databases/(default)/documents`;
const step = (s) => console.log(`  ✓ ${s}`);

// Vite dev server in emulator mode (serves src/ so the page can import the real api module)
let vite;
if (!process.env.APP_URL) {
  vite = spawn('npx', ['vite', '--mode', 'emulator', '--port', '5173', '--strictPort'], { cwd: new URL('..', import.meta.url), shell: true, stdio: 'ignore' });
  for (let i = 0; i < 60 && !(await fetch(APP).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 1000));
}
const stopVite = () => { if (vite) try { process.platform === 'win32' ? execSync(`taskkill /pid ${vite.pid} /T /F`, { stdio: 'ignore' }) : vite.kill(); } catch { /* gone */ } };
process.on('exit', stopVite);

// fresh emulator data
await fetch(`${FS}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
await fetch(`${AUTH}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });

const browser = await chromium.launch({ channel: process.env.AUDIT_CHANNEL ?? 'msedge' });
const page = await browser.newPage();
await page.goto(`${APP}/login`);
await page.getByText('First-time setup').waitFor({ timeout: 30_000 });
step('login page shows first-time setup on an empty database');

/** Calls the app's own api() inside the page. Returns { ok, data } or { ok:false, status, message }. */
const api = (path, opts = {}) => page.evaluate(async ([path, opts]) => {
  const { api } = await import('/src/services/api.ts');
  try { return { ok: true, data: await api(path, opts) }; } catch (e) { return { ok: false, status: e.status, message: e.message }; }
}, [path, opts]);
const must = async (path, opts) => { const r = await api(path, opts); assert.ok(r.ok, `${path}: ${r.status} ${r.message}`); return r.data; };
const uuid = () => crypto.randomUUID();

// ---- owner setup + admin flows ----
await must('/bootstrap', { method: 'POST', body: { username: 'owner', displayName: 'Owner', password: 'Owner@1234' } });
assert.equal((await must('/setup/status')).needed, false);
const again = await api('/bootstrap', { method: 'POST', body: { username: 'evil', displayName: 'Evil', password: 'Evil@12345' } });
assert.equal(again.ok, false);
step('owner account created; setup is locked afterwards');

assert.equal((await must('/auth/login', { method: 'POST', body: { username: 'owner', password: 'Owner@1234' } })).user.role, 'admin');
assert.equal((await api('/auth/login', { method: 'POST', body: { username: 'owner', password: 'wrong-pass' } })).status, 401);
assert.equal((await must('/auth/login', { method: 'POST', body: { username: 'owner', password: 'Owner@1234' } })).user.username, 'owner');
step('username + password login works; wrong password → 401');

const menu = await must('/menu');
assert.ok(menu.items.length >= 8 && menu.categories.length >= 6);
await must('/users', { method: 'POST', body: { username: 'ramesh', displayName: 'Ramesh', password: 'Waiter@123', role: 'waiter' } });
await must('/users', { method: 'POST', body: { username: 'suresh', displayName: 'Suresh', password: 'Waiter@123', role: 'waiter' } });
assert.equal((await api('/users', { method: 'POST', body: { username: 'ramesh', displayName: 'X', password: 'Waiter@123' } })).status, 409);
assert.equal((await must('/auth/me')).user.username, 'owner', 'admin stays logged in after creating users');
step('admin created 2 waiters (and is still logged in)');

await must('/menu/thali-full', { method: 'PATCH', body: { acPrice: 160 } });
await must('/settings', { method: 'PUT', body: { hotelName: 'Shree Ram Bharose Hindu Hotel', address: 'Highway', phone: '99', gstin: '', footer: 'Thanks', paperWidth: 58 } });
step('admin edits menu price and settings');

// ---- waiter flows ----
await must('/auth/logout', { method: 'POST' });
await must('/auth/login', { method: 'POST', body: { username: 'ramesh', password: 'Waiter@123' } });
const wmenu = await must('/menu');
assert.ok(!wmenu.items.some((i) => i.categoryId === 'chinese'), 'waiter does not see disabled category');
const k1 = uuid();
const o1 = (await must('/orders', { method: 'POST', body: { idempotencyKey: k1, hall: 'ac', items: [{ menuItemId: 'thali-full', quantity: 2 }, { menuItemId: 'extra', quantity: 1, unitPrice: 20, description: 'Chaas' }] } })).order;
assert.equal(o1.total, 340); // 2 × 160 (AC) + 20
assert.equal(o1.billNo, `S${o1.shift}-01`);
const dup = await must('/orders', { method: 'POST', body: { idempotencyKey: k1, hall: 'ac', items: [{ menuItemId: 'thali-full', quantity: 2 }] } });
assert.equal(dup.duplicate, true);
const o2 = (await must('/orders', { method: 'POST', body: { idempotencyKey: uuid(), hall: 'nonac', items: [{ menuItemId: 'thali-small', quantity: 3 }] } })).order;
assert.equal(o2.total, 150);
assert.equal(o2.billNo, `S${o1.shift}-02`);
const added = await must(`/orders/${o2.id}/items`, { method: 'POST', body: { items: [{ menuItemId: 'cold-drink', quantity: 1 }] } });
assert.equal(added.total, 190);
const mine = await must('/orders');
assert.equal(mine.orders.length, 2);
assert.equal(mine.summary.totalAmount, 530);
assert.equal((await api('/dashboard')).status, 403);
assert.equal((await api('/users')).status, 403);
step('waiter: AC/Non-AC prices, bill numbers, duplicate-safe, add items, own orders only, no admin pages');

// print station (waiter phone next to the printer) prints a bill queued by another waiter
await must('/auth/logout', { method: 'POST' });
await must('/auth/login', { method: 'POST', body: { username: 'suresh', password: 'Waiter@123' } });
const o3 = (await must('/orders', { method: 'POST', body: { idempotencyKey: uuid(), hall: 'nonac', items: [{ menuItemId: 'dal-bati', quantity: 1 }] } })).order;
const job = (await must('/print-jobs', { method: 'POST', body: { orderId: o3.id } })).job;
assert.equal(job.status, 'queued');
await must('/auth/logout', { method: 'POST' });
await must('/auth/login', { method: 'POST', body: { username: 'ramesh', password: 'Waiter@123' } });
const dev = 'device-ramesh-0001';
await must('/print-station/heartbeat', { method: 'POST', body: { deviceId: dev, printerName: 'BT-58' } });
const claimed = await must('/print-jobs/claim', { method: 'POST', body: { deviceId: dev } });
assert.equal(claimed.order.billNo, o3.billNo);
assert.equal(claimed.settings.paperWidth, 58);
assert.equal((await must(`/print-jobs/${claimed.job.id}/result`, { method: 'POST', body: { deviceId: dev, ok: true } })).status, 'done');
assert.equal((await must('/print-station')).station.printerName, 'BT-58');
step('print station: claims another waiter’s bill, prints, marks it billed');

// ---- admin again: reports, cancel, password reset, delete with backup ----
await must('/auth/logout', { method: 'POST' });
await must('/auth/login', { method: 'POST', body: { username: 'owner', password: 'Owner@1234' } });
const dash = await must('/dashboard');
assert.equal(dash.summary.orderCount, 3);
assert.equal(dash.summary.totalAmount, 650);
const billed = (await must('/orders')).orders.find((o) => o.id === o3.id);
assert.equal(billed.status, 'billed');
await must(`/orders/${o1.id}/cancel`, { method: 'POST', body: { reason: 'Customer left' } });
assert.equal((await must('/dashboard')).summary.totalAmount, 310);
step('dashboard totals (₹650 → ₹310 after cancelling a ₹340 bill), billed status');

await must('/users/ramesh', { method: 'PATCH', body: { password: 'NewPass@123' } });
await must('/users/suresh', { method: 'PATCH', body: { active: false } });
assert.equal((await must('/auth/me')).user.username, 'owner');
step('admin set a new password for ramesh and disabled suresh');

const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const dry = await must('/orders/delete', { method: 'POST', body: { mode: 'ids', ids: [o1.id], dryRun: true } });
assert.equal(dry.count, 1);
const del = await must('/orders/delete', { method: 'POST', body: { mode: 'ids', ids: [o1.id], dryRun: false, confirm: 'DELETE' } });
assert.match(del.backupPath, /^backups\/orders_ids_/);
const backups = await must('/backups');
assert.equal(backups.length, 1);
const restored = await page.evaluate(async (name) => {
  const { api } = await import('/src/services/api.ts');
  return JSON.parse(await (await api(`/backups/${encodeURIComponent(name)}`)).text());
}, backups[0].name);
assert.equal(restored.transactions[0].billNo, o1.billNo);
await must('/maintenance/rollup', { method: 'POST' });
assert.deepEqual((await must('/monthly')).map((x) => x.current), [true]); // only this month so far
step(`delete with gzip backup in Firestore (restored ${restored.transactions.length} bill), monthly roll-up (${today})`);

await must('/auth/logout', { method: 'POST' });
assert.equal((await api('/auth/login', { method: 'POST', body: { username: 'ramesh', password: 'Waiter@123' } })).status, 401);
await must('/auth/login', { method: 'POST', body: { username: 'ramesh', password: 'NewPass@123' } });
assert.equal((await api('/auth/login', { method: 'POST', body: { username: 'suresh', password: 'Waiter@123' } })).status, 401);
step('ramesh: old password refused, new one works; disabled suresh cannot log in');

// ---- shift closing, merge / split, expenses, passwords, APK link: as waiter and as admin, through the rules ----
const login = async (username, password) => { await must('/auth/logout', { method: 'POST' }); await must('/auth/login', { method: 'POST', body: { username, password } }); };
const asOwner = () => login('owner', 'Owner@1234'), asRamesh = () => login('ramesh', 'NewPass@123');
const denied = async (path, method, body, status = 403) => { const r = await api(path, { method, body }); assert.equal(r.ok, false, `${method} ${path} must be refused`); assert.equal(r.status, status, `${path}: ${r.status} ${r.message}`); };
const passwords = async (want) => { // the login note is written in the background
  for (let i = 0; ; i++) {
    const got = Object.fromEntries((await must('/users')).map((u) => [u.username, u.password]));
    if (Object.entries(want).every(([k, v]) => got[k] === v)) return;
    assert.ok(i < 20, `passwords ${JSON.stringify(got)}`); await new Promise((r) => setTimeout(r, 250));
  }
};
await asOwner();
await must('/users', { method: 'POST', body: { username: 'mahesh', displayName: 'Mahesh', password: 'Mahesh@123', role: 'waiter' } });
await passwords({ owner: 'Owner@1234', ramesh: 'NewPass@123', suresh: 'Waiter@123', mahesh: 'Mahesh@123' });
const tables = [1, 2].map((n) => ({ id: `t${n}`, label: `T${n}`, seats: 4, x: n, y: 0 }));
await must('/layout', { method: 'PUT', body: { halls: { nonac: { cols: 6, rows: 8, tables }, ac: { cols: 6, rows: 8 } } } });
step('admin sees every password: own login, created, changed by the admin');
// delete a user: login, profile and password gone; bills stay; the name can be used again; not oneself, not by a waiter
assert.equal((await api('/users/owner', { method: 'DELETE' })).status, 400);
await login('mahesh', 'Mahesh@123'); assert.equal((await api('/users/ramesh', { method: 'DELETE' })).status, 403);
await login('owner', 'Owner@1234'); await must('/users/mahesh', { method: 'DELETE' });
assert.ok(!(await must('/users')).some((u) => u.username === 'mahesh')); await must('/auth/logout', { method: 'POST' });
assert.equal((await api('/auth/login', { method: 'POST', body: { username: 'mahesh', password: 'Mahesh@123' } })).status, 401);
await login('owner', 'Owner@1234'); await must('/users', { method: 'POST', body: { username: 'mahesh', displayName: 'Mahesh', password: 'Mahesh@123', role: 'waiter' } });
await login('mahesh', 'Mahesh@123'); await login('owner', 'Owner@1234');
step('admin deletes a user: cannot log in any more, same name can be created again');

// (o1's day + shift are used, so this also works when the clock is outside the shift hours)
const { date, shift } = o1, other = shift === 1 ? 2 : 1;
const shiftNow = async () => must('/shift-report', { query: { date, shift: String(shift) } });
const order = async (items, extra = {}) => (await must('/orders', { method: 'POST', body: { idempotencyKey: uuid(), hall: 'nonac', date, shift, items, ...extra } })).order;
const small = (quantity) => ({ menuItemId: 'thali-small', quantity }), chaas = (unitPrice) => ({ menuItemId: 'extra', quantity: 1, unitPrice, description: 'Chaas' });
await login('mahesh', 'Mahesh@123');
const foreign = await order([small(1)]);
await asRamesh();
const p1 = await order([small(1)]), p2 = await order([small(2), chaas(15)]), before = (await shiftNow()).summary;
assert.equal((await must('/orders/payments', { method: 'POST', body: { online: [p1.id], cash: [p2.id] } })).done, 2);
let now = (await shiftNow()).summary;
assert.deepEqual([now.onlineAmount - before.onlineAmount, now.cashAmount - before.cashAmount, before.unpaidAmount - now.unpaidAmount], [50, 115, 165]);
const mixed = await must('/orders/payments', { method: 'POST', body: { online: [foreign.id], clear: [p1.id, p2.id] } });
assert.deepEqual([mixed.done, mixed.skipped], [2, 1]); // another waiter's bill is skipped, the rest still saved
now = (await shiftNow()).summary;
assert.deepEqual([now.onlineAmount, now.cashAmount, now.unpaidAmount], [before.onlineAmount, before.cashAmount, before.unpaidAmount]);
assert.equal((await must(`/orders/${p1.id}`)).payment, null);
step('waiter: Online / Cash ticks and reset (clear) change the shift totals; another waiter’s bill is skipped');

// order numbers: every shift starts at 1 (yesterday's bills, sent now by an offline phone, both shifts mixed)
const yday = new Date(Date.now() + 5.5 * 3600_000 - 86_400_000).toISOString().slice(0, 10);
const late = async (hhmm) => (await must('/orders', { method: 'POST', body: { idempotencyKey: uuid(), hall: 'nonac', items: [small(1)], offline: true, clientCreatedAt: new Date(`${yday}T${hhmm}:00+05:30`).toISOString() } })).order;
const seen2 = []; for (const t of ['11:00', '20:00', '11:05', '20:05']) seen2.push(await late(t));
assert.deepEqual(seen2.map((o) => [o.date, o.shift, o.orderNo]), [[yday, 1, 1], [yday, 2, 1], [yday, 1, 2], [yday, 2, 2]]);
const burst = await Promise.all([1, 2, 3, 4].map(() => late('20:10'))); assert.deepEqual(burst.map((o) => o.orderNo).sort(), [3, 4, 5, 6]); // at the same moment
// a phone still on the old app saves the day without the per-shift counters: no number is used twice afterwards
const yUrl = `${DOCS}/dailyStats/${yday}`, yHead = { authorization: 'Bearer owner', 'content-type': 'application/json' }, yDoc = (await (await fetch(yUrl, { headers: yHead })).json()).fields;
delete yDoc.seqs; delete yDoc.seqShift; yDoc.seq = { integerValue: '7' };
assert.equal((await fetch(yUrl, { method: 'PATCH', headers: yHead, body: JSON.stringify({ fields: yDoc }) })).status, 200);
assert.equal((await late('20:20')).orderNo, 8); assert.ok((await late('11:30')).orderNo > 2);
const lateSplit = await late('20:30'), beforeOpen = new Date(Date.now() + 5.5 * 3600_000).getUTCHours() < 10; // (before the first shift starts the evening before is still open)
if (beforeOpen) await late('20:32'); else await denied(`/orders/${lateSplit.id}/items`, 'POST', { items: [small(1)] }, 423); // a waiter does not change bills of an earlier day
await asOwner(); await must('/maintenance/rollup', { method: 'POST' }); const own1 = await late('20:31'); // (the admin's login closes that day in the background: wait for it, then change a bill that came later)
const both = await must(`/orders/${own1.id}/items`, { method: 'POST', body: { items: [small(1)] } });
const cut = await must(`/orders/${own1.id}/split`, { method: 'POST', body: { idempotencyKey: uuid(), take: both.items.map(() => 1) } });
assert.deepEqual([cut.created.shift, cut.created.orderNo], [2, own1.orderNo + 1]); await asRamesh();
step('order numbers start at 1 in every shift; no number twice: bills at the same moment, late offline bills, split, phones on the old app');

// merge started from the HIGHER number: the lower one stays, tables follow
const status = async () => (await must('/tables')).status;
const m1 = await order([small(1)], { tableId: tables[0].id }), m2 = await order([small(2), chaas(20)], { tableId: tables[1].id });
const total0 = (await shiftNow()).summary.totalAmount;
const merged = await must(`/orders/${m2.id}/merge`, { method: 'POST', body: { orders: [m1.id] } });
assert.deepEqual([merged.id, merged.orderNo, merged.total], [m1.id, m1.orderNo, 170]);
assert.equal((await api(`/orders/${m2.id}`)).status, 404);
assert.equal((await shiftNow()).summary.totalAmount, total0);
let st = await status();
assert.ok(tables.every((t) => st[t.id]?.orderId === m1.id), 'both tables point to the merged bill');
await denied(`/orders/${m1.id}/merge`, 'POST', { orders: [foreign.id] }, 404);
step('waiter merges two table bills: lowest order number stays, totals unchanged; another waiter’s bill refused');

const splitKey = uuid(), take = merged.items.map((i) => (i.isThali ? 1 : 0));
const split = await must(`/orders/${m1.id}/split`, { method: 'POST', body: { idempotencyKey: splitKey, take, tableId: tables[1].id } });
assert.deepEqual([split.order.total, split.created.total, split.created.waiterId, split.created.tableId], [120, 50, 'ramesh', tables[1].id]);
assert.ok(split.created.orderNo > m2.orderNo);
await must(`/orders/${m1.id}/split`, { method: 'POST', body: { idempotencyKey: splitKey, take, tableId: tables[1].id } }); // sent twice
now = (await shiftNow()).summary; assert.equal(now.totalAmount, total0);
st = await status(); assert.deepEqual(tables.map((t) => st[t.id]?.orderId), [m1.id, splitKey]);
await must(`/orders/${m1.id}/printed`, { method: 'POST', body: { tableId: tables[0].id } });
await denied(`/orders/${m1.id}/merge`, 'POST', { orders: [splitKey] }, 409);
step('waiter splits it again (sent twice = once), each bill has its table; a printed bill is refused for waiters');

await asOwner();
const back = await must(`/orders/${splitKey}/merge`, { method: 'POST', body: { orders: [m1.id] } });
assert.deepEqual([back.id, back.total], [m1.id, 170]);
const adminSplit = await must(`/orders/${m1.id}/split`, { method: 'POST', body: { idempotencyKey: uuid(), take } });
assert.deepEqual([adminSplit.created.waiterId, adminSplit.created.total], ['ramesh', 50]); // stays the waiter's bill
assert.equal((await shiftNow()).summary.totalAmount, total0);
step('admin merges and splits printed bills of another waiter');

// expenses for a chosen shift, next shift's opening cash, print log
await asRamesh();
await must('/expenses', { method: 'POST', body: { amount: 30.5, description: '', date, shift, time: shift === 1 ? '22:00' : '11:00' } }); // the clock says the other shift
await asOwner(); await must('/expenses', { method: 'POST', body: { amount: 12, description: 'Milk', date, shift: other, time: '11:00' } }); await asRamesh();
const next = shift === 1 ? { date, shift: 2 } : { date: new Date(Date.parse(date) + 86_400_000).toISOString().slice(0, 10), shift: 1 };
const today0 = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10), tomorrow = new Date(Date.parse(today0) + 86_400_000).toISOString().slice(0, 10);
assert.equal((await shiftNow()).nextOpening, null);
await asOwner(); await must('/opening-cash', { method: 'PUT', body: { date: tomorrow, shift: 1, amount: 500 } });
await must('/opening-cash', { method: 'PUT', body: { ...next, amount: 400 } }); // last: in Shift 2 this is the same record as the line above
await denied('/opening-cash', 'PUT', { date: tomorrow, shift: 2, amount: 500 }, 400); await asRamesh();
const printedAt = new Date().toISOString();
await must('/shift-report/adjust', { method: 'PUT', body: { date, shift, amount: -7.35 } }); await denied('/shift-report/adjust', 'PUT', { date, shift, amount: 'x' }, 400); // waiter rounds the cash in hand
await must('/shift-report/printed', { method: 'POST', body: { date, shift, at: printedAt } });
const wr = await shiftNow();
assert.deepEqual([wr.nextOpening, wr.expensesTotal, wr.prints, wr.waiterPrints, wr.endAt, wr.startAt], [400, 30.5, undefined, 1, printedAt, o1.createdAt]); // a waiter sees the shift's expenses (the POS prints the report), not the print log
await asOwner();
await must('/shift-report/printed', { method: 'POST', body: { date, shift, at: printedAt } });
await must('/shift-lock', { method: 'POST', body: { date, shift, locked: false } }); await order([small(1)]); // a later bill must not wipe the print log
const ar = await shiftNow();
assert.deepEqual([ar.nextOpening, ar.expensesTotal, ar.prints], [400, 30.5, [{ at: printedAt, by: 'Ramesh', user: 'ramesh' }, { at: printedAt, by: 'Owner', user: 'owner', admin: true }]]);
assert.deepEqual([ar.waiterPrints, ar.endAt, ar.startAt], [0, printedAt, o1.createdAt], 'an admin print does not count; start survives new bills');
assert.equal(ar.cashAdjust, -7.35, 'round off survives new bills');
const ex = ar.summary.byCategory.find((c) => c.key === 'nonac').extra;
assert.equal(ex, 35, 'extras (15 + 20) are counted separately');
step('shift report: chosen-shift expense, next opening cash, extras, print log (admin only, survives new bills)');

// shift start: the earliest bill, also when it is sent later
const ys = await must('/shift-report', { query: { date: yday, shift: '1' } }); assert.equal(ys.startAt, new Date(`${yday}T11:00:00+05:30`).toISOString()); assert.equal(ys.endAt, null);
// print limit: one print per bill for waiters; the other copy waiting in the queue counts; never the admin; saved by itself
await must('/settings', { method: 'PUT', body: { printLimit: { bill: { on: true, max: 1 }, shift: { on: true, max: 2 } } } });
await must('/settings', { method: 'PUT', body: { footer: 'Thanks' } }); await asRamesh();
assert.deepEqual((await must('/settings')).printLimit, { bill: { on: true, max: 1 }, shift: { on: true, max: 2 } });
const lim = await order([small(1)]), queue = (copy) => ['/print-jobs', { method: 'POST', body: { orderId: lim.id, copy } }];
await must(...queue('desk')); await must(...queue('desk')); await denied('/print-jobs', 'POST', { orderId: lim.id, copy: 'customer' }, 409);
await must(`/orders/${lim.id}/printed`, { method: 'POST', body: { tableId: '' } }); await denied('/print-jobs', 'POST', { orderId: lim.id, copy: 'desk' }, 409);
await denied('/settings', 'PUT', { printLimit: { bill: { on: false, max: 1 } } }); await denied('/cash-book', 'GET'); await denied('/cash-book/note', 'PUT', { date: yday, shift: 1, note: 'x' });
await asOwner(); await must(...queue('customer')); await must('/settings', { method: 'PUT', body: { printLimit: { bill: { on: false, max: 1 }, shift: { on: true, max: 1 } } } });
await asRamesh(); await must(...queue('desk')); await asOwner();
step('print limit: the waiter is stopped after the allowed number (queued copies count), the admin is not, switched off = no limit; shift start / end');

// the admin adds a third shift: every phone knows it, with its own opening cash, expenses and order numbers
const three = [{ id: 1, start: '10:00', end: '16:00' }, { id: 2, start: '18:00', end: '01:00' }, { id: 3, name: 'Night', start: '01:00', end: '02:00' }], two = (await must('/settings')).shifts;
assert.equal((await api('/settings', { method: 'PUT', body: { shifts: [three[0], { ...three[1], start: '15:00' }] } })).ok, false, 'overlapping shifts must be refused');
await must('/settings', { method: 'PUT', body: { shifts: three } });
await login('mahesh', 'Mahesh@123');
assert.deepEqual((await must('/settings')).shifts, three);
const nightDay = new Date(Date.parse(yday) - 86_400_000).toISOString().slice(0, 10); // 1:30 AM yesterday belongs to the day before
const n1 = await late('01:30'), n2 = await late('01:40');
assert.deepEqual([n1, n2].map((o) => [o.date, o.shift, o.orderNo]), [[nightDay, 3, 1], [nightDay, 3, 2]]);
const hotelDay = new Date(Date.now() + 3.5 * 3600_000).toISOString().slice(0, 10); // with Shift 3 a day ends at 2 AM
const nightNow = [{ date: hotelDay, shift: 3, amount: 700 }, { amount: 44, description: 'Tea', date: hotelDay, shift: 3, time: '12:00' }];
await asOwner(); await must('/opening-cash', { method: 'PUT', body: nightNow[0] }); await must('/expenses', { method: 'POST', body: nightNow[1] }); await login('mahesh', 'Mahesh@123');
const night = await must('/shift-report', { query: { date: hotelDay, shift: '3' } });
assert.deepEqual([night.openingCash?.amount ?? night.openingCash, night.expensesTotal], [700, 44]);
await denied('/settings', 'PUT', { shifts: two });
await asOwner(); await must('/settings', { method: 'PUT', body: { shifts: two } });
step('admin adds Shift 3 (1-2 AM): waiter gets it, bills after midnight stay on the day before, own numbers, opening cash and expenses');

// a day saved before halls kept their cash / online part: the admin's report counts it again and saves it
const pc = await order([small(2), chaas(25)]), po = await order([small(1), chaas(10)]);
await must('/orders/payments', { method: 'POST', body: { cash: [pc.id], online: [po.id], clear: [] } });
const ref = await shiftNow(), was = ar.summary.byCategory.find((c) => c.key === 'nonac'), paidNow = ref.summary.byCategory.find((c) => c.key === 'nonac');
assert.deepEqual(['cash', 'online', 'extraCash', 'extraOnline', 'thalisCash', 'thalisOnline'].map((k) => paidNow[k] - was[k]), [pc.total, po.total, 25, 10, 2, 1]);
const adminDb = { authorization: 'Bearer owner', 'content-type': 'application/json' }, dayUrl = `${DOCS}/dailyStats/${date}`;
const SPLIT = ['cash', 'online', 'extraCash', 'extraOnline', 'thalisCash', 'thalisOnline'];
const strip = (v) => (Array.isArray(v) ? v.map(strip) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => !SPLIT.includes(k)).map(([k, x]) => [k, strip(x)])) : v);
const saved = await (await fetch(dayUrl, { headers: adminDb })).json();
assert.match(JSON.stringify(saved.fields), /thalisOnline/, 'new bills save the split');
assert.equal((await fetch(dayUrl, { method: 'PATCH', headers: adminDb, body: JSON.stringify({ fields: strip(saved.fields) }) })).status, 200);
const adds = (m) => ['cash', 'online'].every((k) => Math.abs(m.byCategory.reduce((t, c) => t + (c[k] ?? 0), 0) - m[`${k}Amount`]) < 0.001);
assert.ok(adds(ref.summary), JSON.stringify([ref.summary.cashAmount, ref.summary.onlineAmount, ref.summary.byCategory]));
const healed = await shiftNow(), after = await (await fetch(dayUrl, { headers: adminDb })).json();
assert.ok(adds(healed.summary)); assert.deepEqual(healed.summary.byCategory, ref.summary.byCategory); assert.deepEqual([healed.summary.totalAmount, healed.prints, healed.cashAdjust], [ref.summary.totalAmount, ref.prints, -7.35]);
assert.match(JSON.stringify(after.fields), /thalisOnline/); assert.deepEqual(after.fields.seq, saved.fields.seq);
step('a day saved without the cash / online split is counted again for the admin; print log and order numbers stay');

// cash book: same cash in hand as the shift reports, the same after the days are closed, kept when a month ends
const month = today0.slice(0, 7), lastMonth = new Date(Date.parse(`${month}-01`) - 86_400_000).toISOString().slice(0, 7);
const enc = (v) => (v === null ? { nullValue: null } : typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }) : typeof v === 'string' ? { stringValue: v } : typeof v === 'boolean' ? { booleanValue: v } : { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)])) } });
const put = async (d, data) => assert.equal((await fetch(`${DOCS}/dailyStats/${d}`, { method: 'PATCH', headers: adminDb, body: JSON.stringify({ fields: enc({ date: d, closed: true, orderCount: 1, cancelledCount: 0, totalAmount: 1000, ...data }).mapValue.fields }) })).status, 200);
await put(`${lastMonth}-10`, { shifts: { 1: { orderCount: 1, cancelledCount: 0, cashAmount: 1000, onlineAmount: 70.5, totalAmount: 1070.5 } }, openingCashByShift: { 1: 200, 2: 300 }, expensesByShift: { 1: 50 }, cashAdjust: { 1: 0.5 } });
await put(`${lastMonth}-11`, { shifts: { 1: { orderCount: 1, cancelledCount: 0, cashAmount: 500, totalAmount: 500 } } });
const cashOf = (r) => Math.round(((r.summary.cashAmount ?? 0) + r.openingCash - r.expensesTotal - (r.nextOpening ?? 0) + r.cashAdjust) * 100) / 100, book = (m) => must('/cash-book', { query: { month: m } });
const plain = (b) => [b.onlineTotal, ...b.rows.map((r) => [r.date, r.shift, r.cash, r.online])], b0 = await book(month), l0 = await book(lastMonth);
for (const [d, s] of [[date, shift], [yday, 1], [yday, 2]].filter(([d]) => d.startsWith(month))) assert.equal(b0.rows.find((r) => r.date === d && r.shift === s)?.cash, cashOf(await must('/shift-report', { query: { date: d, shift: String(s) } })), `${d} ${s}`);
assert.equal(b0.rows.find((r) => r.date === date && r.shift === shift).online, (await must('/shift-report', { query: { date, shift: String(shift) } })).summary.onlineAmount, 'online as in the shift report');
const ten = l0.rows.filter((r) => r.date.endsWith('-10')); assert.deepEqual(ten.map((r) => [r.shift, r.cash]), [[1, 850.5], [2, 300]]); // 1000 + 200 − 50 − 300 + 0.5
await must('/cash-book/note', { method: 'PUT', body: { date: `${lastMonth}-10`, shift: 1, note: ' 200 short ' } });
await page.evaluate(() => localStorage.removeItem('srbh.compactFull')); await must('/maintenance/rollup', { method: 'POST' });
assert.equal((await fetch(`${DOCS}/dailyStats/${lastMonth}-10`, { headers: adminDb })).status, 404, 'last month is closed'); assert.deepEqual([plain(await book(month)), plain(await book(lastMonth))], [plain(b0), plain(l0)]);
const kept = await book(lastMonth); assert.deepEqual([kept.rows.find((r) => r.date.endsWith('-10')).note, kept.total, kept.rows[0].online], ['200 short', l0.total, 70.5]);
await must('/cash-book/note', { method: 'PUT', body: { date: `${lastMonth}-10`, shift: 1, note: '' } }); assert.equal((await book(lastMonth)).rows[0].note, undefined);
const late9 = await late('11:45'); assert.equal((await must('/shift-report', { query: { date: yday, shift: '1' } })).startAt, ys.startAt, 'the start stays when the day is closed'); assert.match(late9.billNo, /^S1-\d\d$/);
step('cash book: equals the shift reports, unchanged after days and months are closed, notes kept and removed, admin only');

const rows = { ...Object.fromEntries(['acCash', 'acOnline', 'nonacCash', 'nonacOnline', 'extraCash', 'extraOnline', 'cash', 'online', 'opening', 'expenses', 'nextOpening'].map((k) => [k, { show: true, op: '' }])), online: { show: false, op: '+' } };
await must('/settings', { method: 'PUT', body: { shiftReport: { rows, details: true } } });
const link = 'https://drive.google.com/file/d/1AbCdEfGhIjK_lm/view?usp=sharing';
const v1 = await must('/apk-update', { method: 'PUT', body: { url: link } }), v2 = await must('/apk-update', { method: 'PUT', body: { url: link.replace('1Ab', '2Ab') } });
assert.equal(v2.versionCode, v1.versionCode + 1);
await denied('/apk-update', 'PUT', { url: 'not a link' }, 400);
await must('/users/ramesh', { method: 'PATCH', body: { password: 'Third@1234' } });
await passwords({ ramesh: 'Third@1234', owner: 'Owner@1234' });
await must('/auth/logout', { method: 'POST' });
assert.equal((await api('/auth/login', { method: 'POST', body: { username: 'ramesh', password: 'NewPass@123' } })).status, 401);
await login('ramesh', 'Third@1234');
const ws = await must('/settings');
assert.deepEqual([ws.shiftReport.rows.online, ws.shiftReport.details], [{ show: false, op: '+' }, true]);
const seen = await must('/apk-update');
assert.deepEqual([seen.versionCode, seen.url], [v2.versionCode, link.replace('1Ab', '2Ab')]);
for (const [p, m, b] of [['/apk-update', 'PUT', { url: link }], ['/settings', 'PUT', { shiftReport: { rows } }], ['/users', 'GET'], ['/users/mahesh', 'PATCH', { password: 'Hacked@123' }]]) await denied(p, m, b);
await must('/auth/change-password', { method: 'POST', body: { currentPassword: 'Third@1234', newPassword: 'Own@12345' } });
await asOwner();
await passwords({ ramesh: 'Own@12345' });
step('admin sets the report rows, the APK link (version goes up by itself) and a new password; waiter: read only; own change is noted');

// ---- closed shifts, who printed, one phone per person, the admin's checks ----
const asWaiter = () => login('ramesh', 'Own@12345'), report = (kind) => must('/shift-report/printed', { method: 'POST', body: { date, shift, at: new Date().toISOString(), kind } });
await must('/shift-lock', { method: 'POST', body: { date, shift, locked: false } });
await must('/settings', { method: 'PUT', body: { printLimit: { bill: { on: true, max: 1 }, shift: { on: true, max: 1 } } } });
await asWaiter();
// everything deleted is noted with the person who did it
const gx = await must('/expenses', { method: 'POST', body: { amount: 12, date, shift, time: '12:00', description: 'Gone' } });
await must(`/expenses/${gx.id}`, { method: 'DELETE' }); await must(`/expenses/${gx.id}`, { method: 'DELETE' });
const less = await order([small(3)]); await must(`/orders/${less.id}`, { method: 'PUT', body: { items: [small(1)] } }); await denied('/deleted', 'GET');
await asOwner(); await must(`/orders/${less.id}/cancel`, { method: 'POST', body: { reason: 'Wrong table' } });
const cat = await must('/menu/categories', { method: 'POST', body: { name: 'Temp' } }), dish = await must('/menu', { method: 'POST', body: { name: 'Temp dish', price: 7, type: 'fixed', categoryId: cat.id } });
await must(`/menu/${dish.id}`, { method: 'DELETE' }); await must(`/menu/categories/${cat.id}`, { method: 'DELETE' });
const gone = (await must('/deleted', { query: { date } })).rows, line = (w, l) => { const xs = gone.filter((r) => r.what === w && (!l || r.label === l) && (!r.no || r.no === less.billNo)); assert.equal(xs.length, 1, `${w}: ${JSON.stringify(gone)}`); return xs[0]; };
assert.deepEqual([line('expense', 'Gone').by, line('expense', 'Gone').amount, line('billItem').by, line('billItem').no, line('billItem').amount, line('bill').by, line('bill').no, line('menuItem').label, line('category').label],
  ['ramesh', 12, 'ramesh', less.billNo, 100, 'owner', less.billNo, 'Temp dish', 'Temp']);
assert.ok(gone.some((r) => r.what === 'user' && /^mahesh/i.test(r.label) && !/\(/.test(r.label)));
const mine1 = (await must('/orders', { query: { from: date, to: date, shift: String(shift) } })).orders; assert.ok(mine1.length && mine1.every((o) => o.shift === shift));
step('deleted expense, dishes taken off a bill, cancelled bill, menu, category, user: the admin sees what and by whom; bills of one shift are read alone');
await asWaiter();
const lk = await order([small(1)]), mg = await order([small(2)]), into = await order([small(1)]);
assert.ok((await must('/orders', { query: { from: date, to: date, open: '1' } })).orders.some((o) => o.id === lk.id));
await must(`/orders/${lk.id}/shared`, { method: 'POST', body: { at: new Date().toISOString() } });
await denied('/print-jobs', 'POST', { orderId: lk.id, copy: 'desk' }, 409); // the share used the one print
await denied(`/orders/${lk.id}/allow-print`, 'POST', {}); await denied('/checks', 'GET'); await denied('/shift-lock', 'POST', { date, shift, locked: false });
await must(`/orders/${mg.id}/merge`, { method: 'POST', body: { orders: [into.id] } });
await must('/shift-report/adjust', { method: 'PUT', body: { date, shift, amount: 5 } });
await report('pdf');
const locked = await shiftNow(); assert.deepEqual([locked.lock.on, locked.lock.by, locked.waiterPrints], [true, 'ramesh', 1]); assert.ok(locked.endAt);
for (const [p, m, b] of [[`/orders/${lk.id}/settle`, 'POST', { payment: 'cash' }], [`/orders/${lk.id}/settle`, 'POST', { payment: 'online' }], [`/orders/${lk.id}/settle`, 'POST', { guest: true }], [`/orders/${lk.id}/settle`, 'POST', { discount: 5 }], [`/orders/${lk.id}`, 'PUT', { items: [small(2)] }], [`/orders/${lk.id}/items`, 'POST', { items: [small(1)] }], [`/orders/${lk.id}/merge`, 'POST', { orders: [mg.id] }], [`/orders/${lk.id}/split`, 'POST', { idempotencyKey: uuid(), take: [1] }], ['/orders/payments', 'POST', { cash: [lk.id] }],
  ['/print-jobs', 'POST', { orderId: lk.id, copy: 'desk' }], ['/shift-report/adjust', 'PUT', { date, shift, amount: 9 }], ['/opening-cash', 'PUT', { date, shift, amount: 9 }], ['/expenses', 'POST', { amount: 9, date, shift, time: '12:00' }]]) await denied(p, m, b, 423);
const after1 = await api('/orders', { method: 'POST', body: { idempotencyKey: uuid(), hall: 'nonac', items: [small(1)] } });
if (after1.ok) assert.ok(after1.data.order.shift !== shift && after1.data.order.date === date); else assert.equal(after1.status, 423);
step('a waiter\'s report (also as PDF) closes the shift: bills, payments, cash, expenses and round off are refused; a new bill goes to the next shift');
await asOwner();
const chk = await must('/checks', { query: { date } }); const kinds = new Set(chk.audit.map((x) => x.type)); for (const k of ['opening', 'adjust', 'merge', 'lock', 'unlock', 'delete']) assert.ok(kinds.has(k), k);
const mline = chk.audit.find((x) => x.type === 'merge' && [mg.billNo, into.billNo].includes(x.no)); assert.deepEqual([mline.no, mline.into, mline.amount, mline.total, mline.by], [into.billNo, mg.billNo, 50, 150, 'ramesh']);
assert.ok(chk.numbers.every((n) => n.missing === 0), JSON.stringify(chk.numbers)); assert.ok(chk.open.some((o) => o.id === lk.id)); assert.ok(chk.waiters.find((w) => w.key === 'ramesh').extras > 0);
assert.ok((await must('/checks/recount', { query: { date } })).rows.every((r) => r.saved === r.counted && r.missing.length <= chk.audit.length));
const pr = (await must('/checks/prints', { query: { date } })).rows.find((r) => r.id === lk.id); assert.deepEqual(pr.prints.map((p) => [p.by, p.kind]), [['ramesh', 'share']]);
assert.ok((await must('/checks/prints', { query: { date: yday } })).rows.length > 5, 'closed day keeps its print list'); assert.ok((await must('/checks/new')).count > 0);
for (const x of [{ payment: 'online' }, { discount: 5 }, { payment: null, discount: 0 }]) await must(`/orders/${lk.id}/settle`, { method: 'POST', body: x }); await must('/shift-report/adjust', { method: 'PUT', body: { date, shift, amount: 7 } }); // the admin changes a completed shift without opening it
const more = await must(`/orders/${lk.id}/allow-print`, { method: 'POST' }); assert.equal(more.printExtra, 1);
await must('/shift-lock', { method: 'POST', body: { date, shift, locked: false } }); assert.equal((await shiftNow()).waiterPrints, 0);
await asWaiter(); await must('/print-jobs', { method: 'POST', body: { orderId: lk.id, copy: 'desk' } }); assert.equal((await must(`/orders/${lk.id}/settle`, { method: 'POST', body: { payment: 'cash' } })).payment, 'cash'); await must(`/orders/${lk.id}/settle`, { method: 'POST', body: { payment: null } });
step('admin: who changed what, merged bills, numbers, prints (also of closed days), one more print allowed, shift opened again');
if (after1.ok && after1.data.order.orderNo === 1) { // the app was updated after the shift had started: the start comes from bill no. 1
  const f = (await (await fetch(dayUrl, { headers: adminDb })).json()).fields; delete f.starts; assert.equal((await fetch(dayUrl, { method: 'PATCH', headers: adminDb, body: JSON.stringify({ fields: f }) })).status, 200);
  assert.equal((await must('/shift-report', { query: { date, shift: String(after1.data.order.shift) } })).startAt, after1.data.order.createdAt); step('shift start is found again when it was not noted');
}
// one phone at a time
const ctx2 = await browser.newContext(), page2 = await ctx2.newPage(); await page2.goto(`${APP}/login`);
const on2 = (path, opts = {}) => page2.evaluate(async ([p, o]) => { const { api } = await import('/src/services/api.ts'); try { return { ok: true, data: await api(p, o) }; } catch (e) { return { ok: false, status: e.status }; } }, [path, opts]);
assert.ok((await on2('/auth/login', { method: 'POST', body: { username: 'ramesh', password: 'Own@12345' } })).ok);
await new Promise((r) => setTimeout(r, 800)); assert.ok((await on2('/menu')).ok && (await api('/menu')).ok && (await api('/auth/me')).ok, 'both phones stay logged in');
const phonesOf = async (id) => (await must('/users')).find((u) => u.id === id).phones; assert.equal((await api('/users')).status, 403); assert.ok(!('phones' in (await must('/auth/me')).user), 'only the admin sees the number of logins');
await must('/auth/login', { method: 'POST', body: { username: 'owner', password: 'Owner@1234' } }); assert.ok((await must('/checks', { query: { date: today0 } })).audit.some((x) => x.type === 'device' && x.by === 'ramesh'));
const count = async (n, why) => assert.equal((await phonesOf('ramesh')).length, n, why);
await count(2, 'on two phones'); await asWaiter(); await asOwner(); await count(1, 'logged out on the first phone'); await on2('/auth/logout', { method: 'POST' }); await count(0, 'logged out on both'); await asWaiter();
await ctx2.close(); step('one login on several phones: nobody is logged out; the admin sees on how many, a logout takes one off');
const orders0 = (await must('/orders', { query: { from: date, to: date } })).orders, open0 = orders0.find((o) => o.status === 'confirmed' && !o.printCount && o.shift === shift);
await report(); // closed again for the direct attacks below
// a report given by an older app: printed, but no lock was written. The next request of a waiter closes the shift.
assert.equal((await fetch(`${DOCS}/shiftLocks/${date}`, { method: 'DELETE', headers: adminDb })).status, 200); await page.reload(); await asWaiter();
for (const x of [{ payment: 'cash' }, { payment: 'online' }, { guest: true }, { discount: 5 }]) await denied(`/orders/${lk.id}/settle`, 'POST', x, 423);
await denied(`/orders/${lk.id}/items`, 'POST', { items: [small(1)] }, 423); await denied('/shift-report/adjust', 'PUT', { date, shift, amount: 9 }, 423);
assert.deepEqual((({ on, by, given }) => ({ on, by, given }))((await must('/shift-lock', { query: { date } })).locks[shift]), { on: true, by: 'ramesh', given: 'ramesh' }); assert.deepEqual((await shiftNow()).summary.byWaiter, [], 'waiters never get the numbers per user');
step('a shift whose report came from an older app (no lock) is closed at the first request of a waiter');
await asOwner(); const per = (await shiftNow()).summary; assert.ok(per.byWaiter.length); for (const w of per.byWaiter) assert.equal(w.ac + w.nonac + w.parcel, w.orders, w.key); for (const [k, n] of [['discounts', per.discountOrders], ['guests', per.guestCount]]) assert.equal(per.byWaiter.reduce((a, w) => a + (w[k] ?? 0), 0), n, k); assert.equal(per.byWaiter.reduce((n, w) => n + w.orders, 0), per.orderCount);
await must('/users/ramesh', { method: 'PATCH', body: { displayName: 'Ramesh Bhai' } }); await must('/settings', { method: 'PUT', body: { footer: 'Thanks' } }); assert.equal((await must('/settings')).names.ramesh, 'Ramesh Bhai', 'saving the settings keeps the names');
assert.equal((await must(`/orders/${lk.id}`)).order?.waiterName ?? (await must(`/orders/${lk.id}`)).waiterName, 'Ramesh Bhai', 'an old bill shows the new display name'); await must('/users/ramesh', { method: 'PATCH', body: { displayName: 'Ramesh' } }); step('display names: changed once by the admin, seen on old bills too, kept when settings are saved');
const mineOnly = await must('/orders', { query: { from: today0, to: today0, limit: '50', waiterId: 'ramesh' } }); assert.ok(mineOnly.orders.every((o) => o.waiterId === 'ramesh')); assert.equal(mineOnly.summary.orderCount, mineOnly.summary.byWaiter.find((w) => w.key === 'ramesh')?.orders ?? 0);
step('admin: orders per user (AC + Non-AC + parcel = total), and the list of one user'); await asWaiter();


// ---- direct attacks on the database (what a curious user could try with devtools) ----
const signIn = async (email, password) => (await (await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`,
  { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }) })).json()).idToken;
const signUp = async (email, password) => (await (await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`,
  { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }) })).json()).idToken;
const get = (path, token) => fetch(`${DOCS}/${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} }).then((r) => r.status);
const patch = (path, fields, token) => fetch(`${DOCS}/${path}?${Object.keys(fields).map((f) => `updateMask.fieldPaths=${f}`).join('&')}`, {
  method: 'PATCH', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
  body: JSON.stringify({ fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, typeof v === 'number' ? { integerValue: String(v) } : { stringValue: v }])) }),
}).then((r) => r.status);

assert.equal(await get('orders'), 403);
assert.equal(await get('users/owner'), 403);
assert.equal(await get('config/menu'), 403);
const stranger = await signUp('hacker@evil.com', 'Hacker@123');
assert.equal(await get('orders', stranger), 403);
assert.equal(await get('config/menu', stranger), 403);
const fake = await signUp('owner+99@srbh.example.com', 'Hacker@123'); // pretends to be "owner"
assert.equal(await get('orders', fake), 403);
assert.equal(await patch('users/owner', { uid: 'x' }, fake), 403);
const ramesh = await signIn('ramesh+2@srbh.example.com', 'Own@12345');
assert.ok(ramesh, 'ramesh token');
assert.equal(await get('users', ramesh), 403);
assert.equal(await get(`orders/${o3.id}`, ramesh), 403); // suresh's order
assert.equal(await patch('users/ramesh', { role: 'admin' }, ramesh), 403);
assert.equal(await patch(`orders/${o2.id}`, { waiterName: 'Someone else' }, ramesh), 403);
assert.equal(await patch('config/menu', { hacked: 'yes' }, ramesh), 403);
assert.equal(await get(`cashBook/${today.slice(0, 7)}`, ramesh), 403); assert.equal(await patch(`cashBook/${today.slice(0, 7)}`, { x: 'y' }, ramesh), 403);
assert.equal(await patch('config/apkUpdate', { url: 'https://evil.example/x.apk' }, ramesh), 403);
assert.equal(await patch('hotelSettings/main', { footer: 'hacked' }, ramesh), 403);
// passwords: nobody but the admin reads them (not even the own one); a waiter may only note the own one
const suresh = await signIn('suresh@srbh.example.com', 'Waiter@123'), owner = await signIn('owner@srbh.example.com', 'Owner@1234');
assert.ok(suresh && owner, 'tokens');
for (const t of [undefined, stranger, fake, suresh, ramesh]) for (const p of ['credentials', 'credentials/owner', 'credentials/mahesh', 'credentials/ramesh']) assert.equal(await get(p, t), 403, `${p} must be secret`);
assert.equal(await get('credentials/ramesh', owner), 200);
assert.equal(await patch('credentials/owner', { password: 'x' }, ramesh), 403);
assert.equal(await patch('credentials/mahesh', { password: 'x' }, ramesh), 403);
assert.equal(await patch('credentials/owner', { password: 'x' }, fake), 403);
assert.equal(await patch('credentials/suresh', { password: 'x' }, suresh), 403); // disabled
assert.equal(await patch('credentials/ramesh', { password: 'Own@12345' }, ramesh), 200);
assert.equal(await patch('credentials/ramesh', { password: 'Own@12345', role: 'admin' }, ramesh), 403);
// closed shift, print count, history: also refused when the app is bypassed
const wrote = async (path, fields, mask) => (await fetch(`${DOCS}/${path}?${mask.map((f) => `updateMask.fieldPaths=${encodeURIComponent(f)}`).join('&')}`, { method: 'PATCH', headers: { 'content-type': 'application/json', authorization: `Bearer ${ramesh}` }, body: JSON.stringify({ fields: enc(fields).mapValue.fields }) })).status;
const remove = async (path) => (await fetch(`${DOCS}/${path}`, { method: 'DELETE', headers: { authorization: `Bearer ${ramesh}` } })).status;
const target = open0 ?? orders0.find((o) => o.shift === shift);
assert.equal(await wrote(`orders/${target.id}`, { total: 1 }, ['total']), 403); assert.equal(await wrote(`orders/${target.id}`, { payment: 'cash' }, ['payment']), 403);
assert.equal(await wrote(`orders/${target.id}`, { status: 'billed', printCount: 7 }, ['status', 'printCount']), 403); assert.equal(await remove(`orders/${target.id}`), 403);
assert.equal(await wrote('expenses/hack1', { addedBy: 'ramesh', amount: 5, date, shift, description: 'x' }, ['addedBy', 'amount', 'date', 'shift', 'description']), 403);
assert.equal(await wrote(`dailyStats/${date}`, { cashAdjust: { [shift]: 99 } }, [`cashAdjust.\`${shift}\``]), 403); assert.equal(await wrote(`dailyStats/${date}`, { prints: {} }, ['prints']), 403);
assert.equal(await wrote(`shiftLocks/${date}`, { s: { [shift]: { on: false } } }, [`s.\`${shift}\`.on`]), 403); assert.equal(await remove(`shiftLocks/${date}`), 403);
assert.equal(await wrote('expenses/hack2', { addedBy: 'ramesh', amount: 5, date, shift: 77, description: 'x' }, ['addedBy', 'amount', 'date', 'shift', 'description']), 200); assert.equal(await remove('expenses/hack2'), 403); // not without a line in the admin's list
assert.equal(await get('audit', ramesh), 403); assert.equal(await get(`printLog/${yday}`, ramesh), 403); assert.equal(await wrote('audit/fake', { by: 'mahesh', type: 'merge' }, ['by', 'type']), 403);
step('closed shift, print count and history cannot be changed by going around the app');
const oldRamesh = await signIn('ramesh@srbh.example.com', 'Waiter@123');
assert.equal(await get(`orders/${o2.id}`, oldRamesh), 403);
assert.equal(await patch('config/setup', { by: 'hacker' }, stranger), 403);
step('rules block: anonymous, strangers, fake "owner" accounts, waiter → admin data, other waiters’ bills, old passwords, saved passwords');

// a new shift starts only when the one before is completed; opening / closing cash is entered once
const bare = { orderCount: 1, cancelledCount: 0, totalAmount: 10, grossAmount: 10, cashAmount: 10 }, prevS = shift === 1 ? { date: yday, shift: 2 } : { date, shift: 1 };
const setDay = async (d, data) => assert.equal((await fetch(`${DOCS}/dailyStats/${d}`, { method: 'PATCH', headers: adminDb, body: JSON.stringify({ fields: enc({ date: d, orderCount: 1, cancelledCount: 0, totalAmount: 10, ...data }).mapValue.fields }) })).status, 200);
for (const x of [`shiftLocks/${date}`, `shiftLocks/${yday}`, `openingCash/${date}_${shift}`, `openingCash/${next.date}_${next.shift}`]) await fetch(`${DOCS}/${x}`, { method: 'DELETE', headers: adminDb });
await setDay(date, { shifts: shift === 1 ? {} : { 1: bare }, seqs: { 1: 900, 2: 900 } }); await setDay(yday, { shifts: { 1: bare, 2: bare } });
await page.goto(`${APP}/login`); await login('ramesh', 'Own@12345');
assert.deepEqual((await must('/shift-ready')).prev, prevS);
const body1 = () => ({ idempotencyKey: uuid(), hall: 'nonac', items: [small(1)] }), try1 = await api('/orders', { method: 'POST', body: body1() }); assert.deepEqual([try1.status, try1.message], [423, 'prev']);
assert.equal((await api('/opening-cash', { method: 'PUT', body: { ...next, amount: 5 } })).status, 423);
await must('/orders', { method: 'POST', body: { ...body1(), offline: true, clientCreatedAt: new Date().toISOString() } }); // sold without internet: never refused
await setDay(date, { shifts: shift === 1 ? {} : { 1: bare }, seqs: { 1: 950, 2: 950 } });
await must('/shift-report/printed', { method: 'POST', body: { ...prevS, at: new Date().toISOString(), kind: 'pdf' } });
assert.equal((await must('/shift-ready')).prev, null); assert.equal((await must('/orders', { method: 'POST', body: body1() })).order.shift, shift);
assert.ok((await must('/shift-report', { query: { date, shift: String(shift) } })).startAt, 'the first bill starts the shift');
await must('/opening-cash', { method: 'PUT', body: { date, shift, amount: 100 } }); await must('/opening-cash', { method: 'PUT', body: { ...next, amount: 200 } });
for (const c of [{ date, shift }, next]) { const r = await api('/opening-cash', { method: 'PUT', body: { ...c, amount: 9 } }); assert.deepEqual([r.status, r.message], [423, 'set']); }
assert.equal(await wrote(`openingCash/${date}_${shift}`, { date, shift, amount: 1, by: 'ramesh' }, ['date', 'shift', 'amount', 'by']), 403);
await asOwner(); await must('/opening-cash', { method: 'PUT', body: { date, shift, amount: 150 } });
step('a new shift starts only when the one before is completed (offline bills always count); a waiter enters opening / closing cash once, the admin can change it');
await browser.close();

console.log('\nFREE PLAN CHECK PASSED');
process.exit(0);
