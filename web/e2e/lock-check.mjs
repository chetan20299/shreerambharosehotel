// Closed shifts, print / share limits, who printed, the admin's checks, own phone — on the mock backend, in one language.
//   npx vite --config vite.mock.config.ts --port 5179    then: node e2e/lock-check.mjs http://localhost:5179 gu [shots dir]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';
const [BASE = 'http://localhost:5179', LANG = 'en', SHOTS = ''] = process.argv.slice(2);
const browser = await chromium.launch({ channel: process.env.AUDIT_CHANNEL ?? 'msedge' });
const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true });
await ctx.addInitScript(() => { delete Navigator.prototype.bluetooth; delete Navigator.prototype.share; delete Navigator.prototype.canShare; delete window.showDirectoryPicker; }); // a browser that cannot print by itself
const page = await ctx.newPage();
const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.setDefaultTimeout(15000);
const T = (id) => page.locator(`[data-testid="${id}"]`), ok = (s) => console.log(`  ✓ [${LANG}] ${s}`);
const db = () => page.evaluate(() => JSON.parse(localStorage.getItem('mock.db')));
const edit = (f, a) => page.evaluate(`(() => { const d = JSON.parse(localStorage.getItem('mock.db')); (${f})(d, ${JSON.stringify(a ?? null)}); localStorage.setItem('mock.db', JSON.stringify(d)); })()`);
const call = (method, path, body) => page.evaluate(async ([m, p, b]) => { const { handle } = await import('/e2e/mock/mockBackend.ts'); try { return await handle(m, p, {}, b ?? {}); } catch (e) { return { status: e.status, message: e.message }; } }, [method, path, body]);
const go = async (p) => { await page.goto(BASE + p); await page.waitForLoadState('networkidle'); };
const until = async (f, m) => { for (let i = 0; i < 60; i++) { if (await f().catch(() => false)) return; await page.waitForTimeout(100); } assert.fail('timeout: ' + m); };
const yes = async () => { await page.locator('[role=dialog] .btn-primary').last().click(); await page.locator('[role=dialog]').waitFor({ state: 'detached' }); await page.waitForTimeout(150); };
const KEYS = '(?:srow|close|bill|exp|cash|limit|set|shift|users|pay|lock|checks|deleted|login|clock|adjust|orders|order|uwise|upd|update|apk)\\.[a-z]\\w+';
const look = async (name) => {
  const bad = await page.evaluate((keys) => { const W = document.documentElement.clientWidth, out = [], raw = document.body.innerText.match(new RegExp(`\\b${keys}\\b`));
    if (document.documentElement.scrollWidth > W + 1) out.push('page wider');
    for (const e of document.querySelectorAll('main button, [role=dialog] button')) if (e.offsetWidth && e.scrollWidth > e.clientWidth + 2 && !e.querySelector('.truncate')) out.push('cut: ' + e.textContent);
    if (raw) out.push('raw text key: ' + raw[0]); return out; }, KEYS);
  assert.deepEqual(bad, [], name); if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/${LANG}-lock-${name}.png`, fullPage: true }); }
};
const login = async (u) => {
  await edit((d) => { d.me = null; }).catch(() => undefined);
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (!/^mock|lang|deviceId/.test(k)) localStorage.removeItem(k); });
  await go('/login'); await page.fill('input[name=username]', u); await page.fill('input[type=password]', 'secret123');
  await page.locator('form button.btn-primary').click(); await page.waitForURL(/dashboard|new/); await page.waitForLoadState('networkidle'); await page.waitForTimeout(400);
};
const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10), clock = (t) => page.clock.setFixedTime(new Date(`${today}T${t}:00+05:30`));

await clock('15:00'); await go('/login'); await page.evaluate((l) => { localStorage.clear(); localStorage.setItem('srbh.lang', l); }, LANG); await go('/login'); await call('GET', '/setup/status'); await edit((d, l) => { d.users.forEach((u) => { u.language = l; }); }, LANG);

// nobody is logged out for not using the app; nothing is asked after the login
for (const who of ['owner', 'ramesh']) { await clock('10:00'); await login(who); assert.equal(await T('own-phone').count(), 0); await clock('22:00'); await page.mouse.click(5, 300); await page.waitForTimeout(300); await go('/orders'); await page.waitForTimeout(300); assert.match(page.url(), /orders/, who); }
ok('admin and waiter stay logged in, also after 12 hours without use'); await clock('15:00');

// waiter: a parcel has the Non-AC price, no choice; the browser's own print is only for the admin
await login('ramesh'); await go('/new?hall=ac&table=none'); await T('menu-thali-full').waitFor(); assert.equal(await T('parcel-price').count() + await T('both-prices-thali-full').count(), 0); assert.match(await T('menu-thali-full').innerText(), /130/);
const place = async (table = 'none') => { await go(`/new?hall=nonac&table=${table}`); await T('menu-thali-full').locator('button', { hasText: /^\+$/ }).click(); await page.locator('button.btn-primary.px-6').click(); await T('confirm-order').click(); await page.waitForURL(/orders\/[0-9a-f-]{36}/); await page.waitForTimeout(300); return (await db()).orders[0]; };
const a = await place(), b = await place(); assert.deepEqual([a.billNo, a.total, a.priceCategory], ['S1-04', 130, 'nonac']);
assert.match(await T('slip-preview').first().innerText(), /Printed by:? +Ramesh Kumar/i); await T('print-bt').click(); await T('print-result').waitFor(); await page.waitForTimeout(300); assert.equal((await db()).orders[0].printCount, 0); assert.equal(await page.locator('[role=dialog]').count(), 0); await look('no-print'); ok('waiter: Non-AC price for a parcel; "Printed by" on the bill; no browser print, no question');

// the first report closes the shift, after a warning
await go('/shift'); await T('shift-1').click(); await T('cash-table').waitFor(); assert.ok(await T('expense-form').count() && await T('shift-payments').count() && await T('adjust-edit').count()); assert.equal(await T('lock-close').count(), 0);
await T('shift-save').click(); await T('close-ask').waitFor(); assert.match(await T('ask-unprinted').innerText(), /2/); assert.ok(await T('ask-closing').count()); await look('ask'); await page.locator('[role=dialog] .btn-ghost').last().click(); await T('close-ask').waitFor({ state: 'detached' }); assert.equal((await db()).locks, undefined); await page.waitForTimeout(200);
await T('next-cash-edit').click(); await T('next-cash-amount').fill('300'); await T('next-cash-save').click(); await until(async () => (await db()).cash.some((x) => x.shift === 2 && x.amount === 300), 'closing cash'); await page.waitForTimeout(400);
await T('shift-save').click(); await T('close-ask').waitFor(); assert.equal(await T('ask-closing').count(), 0); await yes(); await until(async () => (await db()).locks?.[today]?.[1]?.on, 'locked'); await T('shift-locked').waitFor();
await until(async () => !(await T('expense-form').count()), 'closed'); assert.deepEqual([await T('shift-payments').count(), await T('adjust-edit').isDisabled(), await T('opening-cash').count() + await T('next-cash').count()], [0, true, 0]); for (const x of ['shift-save', 'shift-share', 'shift-whatsapp']) assert.ok(await T(x).isDisabled(), x);
assert.match(await T('shift-endAt').innerText(), /\d+ [A-Z][a-z]{2} 3:00 PM/); await look('closed'); ok('waiter: warned about open bills and missing closing cash; report given → shift closed: no cash cards, payments, expenses, round off or second report');
for (const [m, p, body] of [['POST', `/orders/${a.id}/settle`, { payment: 'cash' }], ['POST', `/orders/${a.id}/settle`, { payment: 'online' }], ['POST', `/orders/${a.id}/settle`, { guest: true }], ['POST', `/orders/${a.id}/settle`, { discount: 5 }], ['PUT', `/orders/${a.id}`, { items: [] }], ['PUT', '/opening-cash', { date: today, shift: 1, amount: 1 }], ['PUT', '/opening-cash', { date: today, shift: 2, amount: 1 }], ['PUT', '/shift-report/adjust', { date: today, shift: 1, amount: 1 }], ['POST', '/expenses', { date: today, shift: 1, time: '12:00', amount: 5 }]]) assert.equal((await call(m, p, body)).status, 423, p);
await go('/orders/' + a.id); await T('bill-locked').waitFor(); for (const x of ['bill-add-item', 'bill-edit', 'bill-merge', 'bill-split', 'pay-cash', 'pay-online', 'guest-toggle', 'discount-button']) assert.ok(await T(x).isDisabled(), x); assert.equal(await T('print-bt').count() + await T('print-customer').count() + await T('share-bill').count(), 0, 'only to look at'); await T('slip-preview').first().waitFor(); await look('bill');
await go('/new'); await T('shift-goes').waitFor(); await look('goes-to'); const c = await place(); assert.deepEqual([c.billNo, c.shift], ['S2-03', 2]); await T('menu-button').click(); assert.equal(await page.locator('nav a[href$="/expenses"], aside a[href$="/expenses"]').count(), 0, 'no Expenses in the menu'); await go('/expenses'); await T('expense-shift-2').waitFor(); assert.equal(await T('expense-shift-1').count(), 0); assert.equal(await T('expense-date').count(), 0); await look('expense'); ok('bills of the closed shift cannot be changed; a new customer goes to the next shift');

// the admin sees it and opens the shift again
await login('owner'); await T('checks-new').waitFor(); await look('hint'); await go('/shift'); await T('shift-1').click(); await T('shift-locked').waitFor(); assert.match(await T('shift-locked').innerText(), /3:00 PM[^]*Ramesh Kumar/); assert.match(await T('shift-prints').innerText(), /PDF[^]*Ramesh Kumar/); for (const x of ['expense-form', 'opening-cash-edit', 'next-cash-edit', 'shift-payments', 'adjust-edit']) await T(x).waitFor(); await look('admin-closed'); // the admin may change everything
await T('lock-open').click(); await yes(); await until(async () => !(await db()).locks[today][1].on, 'open again'); await T('lock-close').waitFor(); await T('shift-payments').waitFor(); await T('opening-cash').waitFor();
// only the running shift can be filled in: not a coming one, not an earlier day (admin and waiter)
const only = async (n) => { for (const x of ['expense-form', 'opening-cash', 'next-cash', 'shift-payments', 'lock-close', ...(n.startsWith('owner') ? [] : ['user-counts'])]) assert.equal(await T(x).count(), 0, `${n}: ${x}`); if (!n.startsWith('owner')) assert.equal(await page.locator('[data-testid=adjust-edit]:enabled').count(), 0, n); };
await T('shift-2').click(); await until(async () => !(await T('expense-form').count()), 'coming shift'); await T('cash-table').waitFor(); assert.equal(await T('opening-cash').count(), 1); assert.equal(await T('shift-payments').count(), 0); assert.equal(await T('adjust-edit').count(), 1, 'the admin may always round off');
const cards = async (n) => { await until(async () => (await T('opening-cash').count()) && (await T('next-cash').count()), n); for (const x of ['opening-cash-edit', 'next-cash-edit', 'expense-form', 'shift-payments', 'adjust-edit']) assert.equal(await T(x).count(), 0, `${n}: ${x}`); }; // shown, not to be changed yet
const yday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10); await edit((d, y) => { const o = structuredClone(d.orders.at(-1)); d.orders.push({ ...o, id: 'old-bill-1', date: y }); }, yday);
for (const who of ['owner', 'ramesh']) { await login(who); await go('/shift'); await page.locator('[data-testid=shift-date] button').first().click(); for (const n of [1, 2]) { await T('shift-' + n).click(); await page.waitForTimeout(500); await only(`${who} yesterday ${n}`); } await T('shift-1').click(); await page.waitForTimeout(400); await T('cash-table').waitFor(); await T('slip-preview').waitFor(); await look('old-' + who); }
assert.equal((await call('POST', '/orders/old-bill-1/settle', { payment: 'online' })).status, 423); await go('/orders/old-bill-1'); await T('bill-locked').waitFor(); await edit((d) => { d.orders = d.orders.filter((o) => o.id !== 'old-bill-1'); }); ok('earlier days and coming shifts: only the report; an old bill cannot be changed by a waiter');
await clock('15:05'); await login('ramesh'); await go('/shift'); await T('shift-1').click(); await T('expense-form').waitFor(); assert.ok(await T('shift-save').isEnabled()); ok('admin opens the shift again: the waiter can change it and give the report once more');

// prints and shares count together; the admin allows one more
await edit((d) => { d.settings.printLimit = { bill: { on: true, max: 1 }, shift: { on: true, max: 1 } }; }); await go('/orders/' + a.id); assert.ok(await T('print-bt').isEnabled()); await T('share-bill').click(); await until(async () => (await db()).orders.find((o) => o.id === a.id).shareCount === 1, 'share counted'); await until(async () => (await T('share-bill').isDisabled()) && (await T('print-bt').isDisabled()), 'both locked'); await look('limit');
await login('owner'); await go('/orders/' + a.id); await T('print-history').waitFor(); assert.match(await T('print-history').innerText(), /3:05 PM[^]*Ramesh Kumar/); await look('history'); await T('allow-print').click(); await until(async () => (await db()).orders.find((o) => o.id === a.id).printExtra === 1, 'allowed'); await T('allow-print').waitFor({ state: 'detached' });
await call('POST', `/orders/${a.id}/printed`, { copy: 'desk' }); await call('POST', `/orders/${a.id}/items`, { items: [{ menuItemId: 'cold-drink', quantity: 1 }] }); await go('/orders'); assert.equal(await page.locator('[data-testid=order-card]', { hasText: 'S1-04' }).locator('.chip', { hasText: '🖨️' }).count(), 1); await look('orders'); ok('bill: print and share count together, the admin sees who and when, allows one more; "print pending" after items were added');

// merged bills, missing numbers, prints, extras
await login('ramesh'); await call('POST', `/orders/${b.id}/merge`, { orders: [] }); const d2 = await place(); assert.equal(d2.billNo, 'S1-06'); await call('POST', `/orders/${d2.id}/merge`, { orders: [b.id] }); await call('POST', `/orders/${b.id}/items`, { items: [{ menuItemId: 'extra', quantity: 1, unitPrice: 45 }] }); await edit((d, t) => { d.seq[`${t}_1`] = 8; }, today);
await login('owner'); await go('/checks'); await T('change-lock').first().waitFor(); for (const x of ['lock', 'unlock', 'opening', 'allow']) assert.ok(await T('change-' + x).count(), x); await look('checks');
await T('checks-tab-merged').click(); assert.match(await T('merged-S1-06').innerText(), /S1-06 ₹130[^]*S1-05[^]*₹260[^]*Ramesh Kumar/); await look('checks-merged');
await T('checks-tab-numbers').click(); assert.match(await T('missing-1').innerText(), /2/); await T('recount').click(); await until(async () => /S1-07, S1-08/.test(await T('missing-1').innerText()), 'which numbers'); await T('recount-1').waitFor(); await look('checks-numbers');
await T('checks-tab-open').click(); assert.ok(await T('open-S1-05').count() && await T('open-S1-04').count()); await look('checks-open'); await T('checks-tab-prints').click(); await T('prints-load').click(); await T('prints-S1-04').waitFor(); assert.match(await T('prints-S1-04').innerText(), /Ramesh Kumar[^]*Hotel Owner/); await look('checks-prints');
await T('checks-tab-waiters').click(); assert.match(await T('extra-ramesh').innerText(), /1[^]*₹45/); await look('checks-waiters'); await go('/dashboard'); await page.waitForTimeout(300); assert.equal(await T('checks-new').count(), 0); ok('admin: changes, merged bills, missing numbers, open bills, prints and extras per waiter');

// deleted things: what, by whom, when; opened from its own row in Settings
await login('ramesh'); const spent = await call('POST', '/expenses', { date: today, shift: 1, time: '12:00', amount: 77, description: 'Milk' }); assert.deepEqual(await call('DELETE', `/expenses/${spent.id}`), { ok: true });
await call('PUT', `/orders/${b.id}`, { items: [{ menuItemId: 'thali-full', quantity: 1, unitPrice: 130 }] }); await go('/deleted'); await page.waitForURL(/\/new/);
await login('owner'); await go('/settings'); await page.locator('a[href$="/deleted"]').click(); await T('deleted-expense').waitFor(); assert.match(await T('deleted-expense').innerText(), /₹77[^]*Milk[^]*Ramesh Kumar[^]*3:05 PM/); assert.match(await T('deleted-billItem').first().innerText(), /S1-05[^]*Ramesh Kumar/); await look('deleted');
await T('deleted-kind-bills').click(); assert.match(await T('deleted-merge').innerText(), /S1-06 → S1-05/); assert.equal(await T('deleted-expense').count(), 0); await T('deleted-kind-users').click(); await until(async () => !(await T('deleted-merge').count()), 'filter'); ok('admin: what was deleted and by whom, on its own page from Settings; a waiter cannot open it');

// a new shift: only after the shift before is completed; its first bill starts it, also before its time; cash is entered once
await edit((d, t) => { d.orders = d.orders.filter((o) => o.shift === 1 || o.date !== t); d.cash = d.cash.filter((c) => c.date !== t); d.locks = {}; d.prints = []; d.status = {}; }, today);
await clock('17:00'); await login('ramesh'); await go('/new?hall=nonac&table=none'); await T('prev-first').waitFor(); assert.equal(await T('menu-thali-full').count(), 0); await look('prev-first');
assert.deepEqual(await call('POST', '/orders', { idempotencyKey: 'x', hall: 'nonac', items: [{ menuItemId: 'thali-full', quantity: 1 }] }), { status: 423, message: 'prev' });
await go('/shift'); await T('shift-2').click(); await T('prev-first').waitFor(); await cards('shift before is open'); await T('prev-go').click(); await T('expense-form').waitFor();
for (const [x, v] of [['opening-cash', '100'], ['next-cash', '250']]) { await T(x + '-edit').click(); await T(x + '-amount').fill(v); await T(x + '-save').click(); await until(async () => !(await T(x + '-edit').count()), 'entered once: ' + x); } await look('cash-once');
assert.equal((await call('PUT', '/opening-cash', { date: today, shift: 1, amount: 5 })).message, 'set');
await T('shift-save').click(); await yes(); await T('shift-locked').waitFor(); await T('shift-2').click(); await until(async () => !(await T('prev-first').count()), 'completed'); await T('cash-later').waitFor(); await cards('not started yet'); await look('cash-later'); assert.equal((await call('PUT', '/shift-report/adjust', { date: today, shift: 1, amount: 3 })).status, 423); await T('shift-1').click(); await T('shift-locked').waitFor(); assert.equal(await page.locator("[data-testid=adjust-edit]:enabled").count(), 0);
await go('/new?hall=nonac&table=none'); await T('ask-shift-ok').click(); await T('menu-thali-full').locator('button', { hasText: /^\+$/ }).click(); await page.locator('button.btn-primary.px-6').click(); await T('confirm-order').click(); await page.waitForURL(/orders\/[0-9a-f-]{36}/); const early = (await db()).orders[0]; assert.equal(early.shift, 2); await go('/shift?date=' + today + '&shift=2'); await T('next-cash-edit').waitFor(); assert.equal(await T('opening-cash-edit').count(), 0); assert.match(await T('shift-startAt').innerText(), /5:00 PM/); await look('early-start');
await login('owner'); await go('/shift?date=' + today + '&shift=2'); await T('opening-cash-edit').waitFor(); await clock('15:05'); ok('next shift: only after the one before is completed; the first bill starts it before its time; a waiter enters cash once, the admin can change it');

// a report given by an older app (print noted, no lock): locked as soon as a waiter opens one of its bills; who and where on every order; numbers per user
await edit((d, t) => { delete d.locks[t][1]; d.prints = [{ date: t, shift: 1, at: `${t}T09:20:00.000Z`, by: 'Ramesh Kumar', user: 'ramesh' }]; }, today); await login('ramesh'); await go('/orders/' + a.id); await T('bill-locked').waitFor();
for (const x of ['bill-add-item', 'bill-edit', 'bill-merge', 'bill-split', 'pay-cash', 'pay-online', 'guest-toggle', 'discount-button']) assert.ok(await T(x).isDisabled(), x); assert.equal((await call('POST', `/orders/${a.id}/settle`, { payment: 'cash' })).status, 423);
assert.match(await T('order-by').innerText(), /Ramesh/); assert.match(await T('slip-preview').first().innerText(), /Hall: Non-AC Hall[^]*Order by: Ramesh/); await look('healed');
await go('/shift'); await T('shift-1').click(); await T('shift-locked').waitFor(); assert.ok(await T('adjust-edit').isDisabled()); assert.equal(await T('user-counts').count(), 0); await go('/orders'); await T('order-by').first().waitFor(); assert.equal(await T('user-filter').count(), 0); ok('shift closed by an older app: a waiter can change nothing; order by + hall on screen and on the bill');
await login('owner'); await go('/shift'); await T('shift-1').click(); await T('shift-locked').waitFor(); await T('user-counts').waitFor(); const u1 = async (k) => Number(await T('user-count-ramesh').locator(`[data-testid=user-${k}]`).innerText()); assert.ok(await u1('orders') > 0); assert.equal(await u1('ac') + await u1('nonac') + await u1('parcel'), await u1('orders'));
const cash0 = await T('cash-final').innerText(); await T('adjust-edit').click(); await T('adjust-amount').fill('7'); await T('adjust-save').click(); await until(async () => (await T('cash-row-adjust').count()) === 1 && (await T('cash-final').innerText()) !== cash0, 'admin rounds off a completed shift'); await look('user-counts');
await go('/orders'); await T('user-filter-ramesh').click(); await until(async () => { const xs = await T('order-by').allInnerTexts(); return xs.length > 0 && xs.every((x) => /Ramesh/.test(x)); }, 'only this user'); await look('user-filter'); await T('user-filter-all').click(); ok('admin: orders per user in the shift report, user filter on the orders, round off also after the shift is completed');

// update: the animation in the middle, then the new version says so once
await page.evaluate(() => window.__srbhUpdateReady()); await T('update-banner').locator('button').click(); await T('update-screen').waitFor(); await page.waitForTimeout(700); if (SHOTS) await page.screenshot({ path: `${SHOTS}/${LANG}-lock-updating.png` }); await look('updating-page');
await page.evaluate(() => localStorage.setItem('srbh.version', '2.0.0')); await go('/orders'); await T('update-done').waitFor(); await page.waitForTimeout(900); if (SHOTS) await page.screenshot({ path: `${SHOTS}/${LANG}-lock-updated.png` }); assert.match(await T('update-done').innerText(), /v\d+\.\d+\.\d+/);
await T('update-close').click(); await T('update-done').waitFor({ state: 'detached' }); await go('/orders'); assert.equal(await T('update-done').count(), 0); ok('update: animation in the middle of the screen, "updated to v…" once, closed by the user');

// users: which phone, several phones; a wrong clock is said
await go('/users'); assert.equal(await T('logins-ramesh').innerText(), '1'); await edit((d) => { d.users.find((u) => u.id === 'ramesh').phoneIds['second-phone'] = { name: 'SM-A125F (app)', at: new Date().toISOString() }; }); await go('/users'); await until(async () => (await T('logins-ramesh').innerText()) === '2', 'two phones'); assert.match(await T('phones-ramesh').innerText(), /SM-A125F/); await look('users');
// display name: a changed name is seen on old bills, prints, history too; the username only on the Users page
const row = page.locator('.card', { has: T('logins-ramesh') }); await row.locator('button').first().click(); await page.fill('input[name=display-name]', ' hotel owner '); await T('name-taken').waitFor(); assert.ok(await T('user-save').isDisabled()); await look('name-taken');
await page.fill('input[name=display-name]', 'Kishorbhai'); await T('user-save').click(); await T('user-save').waitFor({ state: 'detached' });
for (const p of ['/orders', '/shift?date=' + today + '&shift=1', '/checks', '/deleted', '/orders/' + a.id, '/dashboard', '/settings']) { await go(p); await page.waitForTimeout(400); const txt = await page.locator('body').innerText(); assert.doesNotMatch(txt, /ramesh/i, p); assert.doesNotMatch(txt, /@owner|\(owner\)/, p); if (p.startsWith('/orders')) assert.match(txt, /Kishorbhai/, p); }
ok('display name changed: shown on old entries everywhere, no username; two users cannot have the same name');
await page.evaluate(async () => { const u = (await (await fetch('/e2e/mock/mockBackend.ts')).text()).match(/"([^"]*functions\/src\/orders\.ts[^"]*)"/)[1]; (await import(u)).setClockSkew(-30 * 60_000); }); await T('clock-wrong').waitFor(); assert.match(await T('clock-wrong').innerText(), /30/); await look('clock'); ok('users: phone and "several phones"; a wrong phone clock is shown');
await login('ramesh'); await go('/checks'); await page.waitForURL(/\/new/); ok('waiter: no access to the checks');
assert.deepEqual(errors, []); await browser.close(); console.log(`LOCK OK ${LANG}`);
