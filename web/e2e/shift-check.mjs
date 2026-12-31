// Shift report, payments, merge/split, expenses, passwords and the APK link on the mock backend, in one language.
//   npx vite --config vite.mock.config.ts --port 5179    then: node e2e/shift-check.mjs http://localhost:5179 gu
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';
const [BASE = 'http://localhost:5179', LANG = 'en', SHOTS = ''] = process.argv.slice(2);
const browser = await chromium.launch({ channel: process.env.AUDIT_CHANNEL ?? 'msedge' });
const page = await (await browser.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true })).newPage();
const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.setDefaultTimeout(15000);
const T = (id) => page.locator(`[data-testid="${id}"]`), ok = (s) => console.log(`  ✓ [${LANG}] ${s}`);
const db = () => page.evaluate(() => JSON.parse(localStorage.getItem('mock.db')));
const go = async (p) => { await page.goto(BASE + p); await page.waitForLoadState('networkidle'); };
const num = async (id) => Number((await T(id).innerText()).replace(/[^\d.-]/g, ''));
const row = async (k) => Number((await T(`cash-row-${k}`).locator('b').last().innerText()).replace(/[^\d.]/g, ''));
const until = async (f, m) => { for (let i = 0, end = performance.now() + 20000; i < 60 && performance.now() < end; i++) { if (await f().catch(() => false)) return; await page.waitForTimeout(100); } assert.fail('timeout: ' + m); };
const yes = async () => { await T('close-confirm').waitFor(); await page.locator('[role=dialog] .btn-primary').last().click(); await T('close-confirm').waitFor({ state: 'detached' }); };
const N = (n, s = 1) => `S${s}-${String(n).padStart(2, '0')}`; // order number as printed
const pay = async (n) => (await db()).orders.find((o) => o.billNo === N(n)).payment ?? null;
const overflow = async (name) => {
  const bad = await page.evaluate(() => { const W = document.documentElement.clientWidth, out = [];
    if (document.documentElement.scrollWidth > W + 1) out.push('page wider');
    for (const e of document.querySelectorAll('main button, [role=dialog] button')) if (e.offsetWidth && e.scrollWidth > e.clientWidth + 2 && !e.querySelector('.truncate')) out.push('cut: ' + e.textContent);
    if (/\b(?:srow|close|bill|exp|cash|cashbook|limit|set|shift|users|apk|pay|lock|checks|own|login|clock)\.[a-z]\w+\b/.test(document.body.innerText)) out.push('raw text key: ' + document.body.innerText.match(/\b(?:srow|close|bill|exp|cash|cashbook|limit|set|shift|users|apk|pay|lock|checks|own|login|clock)\.[a-z]\w+\b/)[0]);
    return out; });
  assert.deepEqual(bad, [], name); if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/${LANG}-${name}.png`, fullPage: true }); }
};
const login = async (u, pw = 'secret123') => {
  await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('mock.db') ?? 'null'); if (d) { d.me = null; localStorage.setItem('mock.db', JSON.stringify(d)); } for (const k of Object.keys(localStorage)) if (!/^mock|lang/.test(k)) localStorage.removeItem(k); });
  await go('/login'); await page.fill('input[name=username]', u); await page.fill('input[type=password]', pw);
  await page.locator('form button.btn-primary').click(); await page.waitForURL(/dashboard|new/); await page.waitForLoadState('networkidle'); await page.waitForTimeout(500);
};

const T0 = Date.now(), REAL = Date.parse(new Date(T0 + 5.5 * 3600_000).toISOString().slice(0, 10) + 'T19:00:00+05:30'); // Shift 2 runs, Shift 1 just ended
await page.clock.setFixedTime(new Date(REAL));
await go('/login'); await page.evaluate((l) => { localStorage.clear(); localStorage.setItem('srbh.lang', l); }, LANG);
await login('owner');
// 15 more Shift 1 bills (6…20), an Extra on bill 6, everyone's language
await page.evaluate((l) => {
  const d = JSON.parse(localStorage.getItem('mock.db')), b2 = d.orders.find((o) => o.billNo === 'S1-02');
  d.users.forEach((u) => { u.language = l; });
  for (let n = 6; n <= 20; n++) d.orders.unshift({ ...structuredClone(b2), id: crypto.randomUUID(), billNo: `S1-${String(n).padStart(2, '0')}`, orderNo: n, payment: null, status: 'confirmed', printCount: 0, tableId: '', tableLabel: '', time: '12:50:00' });
  const x = d.orders.find((o) => o.billNo === 'S1-06'); x.items.push({ menuItemId: 'extra', name: 'Extra', type: 'custom', isThali: false, quantity: 1, unitPrice: 45, amount: 45, description: '' }); x.subtotal += 45; x.total += 45;
  d.seq[`${x.date}_1`] = 20; localStorage.setItem('mock.db', JSON.stringify(d));
}, LANG);

// 1-3: payments
await go('/shift'); await T('shift-1').click(); await T('close-bill-S1-13').waitFor();
assert.equal(await page.locator('[data-testid^=close-bill-]').count(), 10); ok('10 bills per page');
const pick = (n) => T(`pick-${N(n)}`), on = async (n) => (await pick(n).getAttribute('aria-checked')) === 'true', state = (n) => T(`state-${N(n)}`).getAttribute('data-mark');
const mode = async (p) => { await T(`mode-${p}`).click(); assert.equal(await T(`mode-${p}`).getAttribute('aria-checked'), 'true'); };
assert.equal(await T('close-all-online').count() + await T('close-all-cash').count(), 0); assert.equal(await T('mode-online').getAttribute('aria-checked'), 'true'); ok('no All Online / All Cash buttons; Online is chosen first');
const [exp, pays] = [await T('expense-form').boundingBox(), await T('shift-payments').boundingBox()], cashes = await T('next-cash').boundingBox(); assert.ok(exp.y >= cashes.y + cashes.height && exp.y - cashes.y - cashes.height < 40 && pays.y > exp.y); ok('Add expense is right below opening / closing cash');
await pick(13).click(); assert.ok(await on(13)); await pick(13).click(); assert.ok(!(await on(13))); await pick(13).click(); await T('close-undo').click(); assert.ok(!(await on(13))); ok('tick, untick, undo');
await overflow('1-payments');
// Online: ticked orders → Online, every other not-marked order of this shift → Cash; orders already marked stay
const start = Object.fromEntries((await db()).orders.map((o) => [o.id, o.payment ?? null]));
assert.equal(await T('close-search').getAttribute('inputmode'), 'text'); await T('close-search').pressSequentially('7 s1-9 12 99'); assert.equal(await T('close-search').inputValue(), '7 S1-9 12 99'); assert.equal(await page.locator('[data-testid^=close-bill-]').count(), 3); assert.match(await T('close-missing').innerText(), /99/);
await T('close-tick-found').click(); for (const n of [7, 9, 12]) assert.ok(await on(n)); await overflow('2-search'); await T('close-search-clear').click();
const nos = (id) => T(id).locator('li').allInnerTexts();
await T('close-save').click(); await T('close-confirm').waitFor(); assert.deepEqual(await nos('confirm-online'), [N(7), N(9), N(12)]); const rest = await nos('confirm-cash'); assert.ok(rest.includes(N(6)) && rest.includes(N(20)) && !rest.includes(N(7))); await overflow('2b-popup');
await yes(); await until(async () => (await pay(20)) === 'cash', 'rest saved');
const live = (await db()).orders.filter((o) => o.time < '16' && o.status !== 'cancelled' && !o.guest); for (const o of live) assert.equal(o.payment, start[o.id] ?? ([N(7), N(9), N(12)].includes(o.billNo) ? 'online' : 'cash'), o.billNo);
assert.ok((await db()).orders.filter((o) => o.time > '18').every((o) => (o.payment ?? null) === start[o.id])); ok('Online: ticked → Online, the rest of this shift → Cash; marked orders and other shifts untouched');
assert.ok(await T('close-save').isDisabled());
// Reset only the searched orders, then the other way round: Cash ticked → the rest Online
await T('close-search').fill('9 10 11'); await T('close-reset').click(); await yes(); await until(async () => (await pay(9)) === null && (await pay(11)) === null, 'reset'); assert.equal(await pay(7), 'online'); await T('close-search-clear').click();
await mode('cash'); assert.ok(await on(8)); assert.ok(!(await on(7))); await pick(10).click(); await T('close-save').click(); await yes(); await until(async () => (await pay(9)) === 'online', 'cash mode'); assert.deepEqual([await pay(9), await pay(10), await pay(11), await pay(8)], ['online', 'cash', 'online', 'cash']); ok('Cash: ticked → Cash, the rest → Online; Reset changes only the searched orders');
// a wrong mark: untick it → the other one, the popup names it; ticks survive changing Online / Cash
await mode('online'); await pick(7).click(); assert.equal(await state(7), 'cash'); await pick(8).click(); await mode('cash'); assert.equal(await state(8), 'online'); await mode('online'); await T('close-save').click(); await T('close-confirm').waitFor(); assert.match(await T('confirm-was-online').innerText(), /: S1-07$/); assert.match(await T('confirm-was-cash').innerText(), /: S1-08$/); await yes(); await until(async () => (await pay(7)) === 'cash' && (await pay(8)) === 'online', 'corrected'); ok('corrections are named in the popup');
await T('close-search').fill('9'); await T('close-reset').click(); await yes(); await until(async () => (await pay(9)) === null, 'one open again'); await T('close-search-clear').click();

// Order numbers start at 1 in every shift: Shift 2 has its own 1 and 2, a search stays in the chosen shift
const s2 = (await db()).orders.filter((o) => o.time > '18').map((o) => o.billNo).sort(); assert.deepEqual(s2, [N(1, 2), N(2, 2)]);
await T('shift-2').click(); await until(async () => (await page.locator('[data-testid^=close-bill-]').count()) === 2, 'shift 2 list'); await T('close-search').fill('1 7'); assert.equal(await page.locator('[data-testid^=close-bill-]').count(), 1); assert.match(await T('close-missing').innerText(), /: 7$/);
assert.equal(await T('close-whole-day').count(), 0); await T('close-search-clear').click(); const listed = () => page.locator('[data-testid^=close-bill-]').evaluateAll((xs) => [...new Set(xs.map((x) => x.dataset.testid.slice('close-bill-'.length, -3)))]);
for (const s of [1, 2, 1]) { await T(`shift-${s}`).click(); await T(`close-bill-S${s}-01`).or(T(`close-bill-S${s}-13`)).first().waitFor(); assert.deepEqual(await listed(), [`S${s}`]); }
await T('close-bill-S1-13').waitFor(); ok('payments: each shift lists only its own orders');

// 4-5, 10: the calculation, expense for this shift, next shift's cash
await until(async () => (await row('extraCash')) === 45, 'extra cash');
assert.equal(await row('extraOnline'), 0); for (const p of ['Cash', 'Online']) assert.equal((await row('ac' + p)) + (await row('nonac' + p)) + (await row('extra' + p)), await row(p.toLowerCase())); ok('AC / Non-AC / Extra split by cash and online adds up to the totals');
const before = await num('cash-final'), exp0 = await row('expenses');
await T('expense-amount').fill('75.50'); await T('expense-save').click(); await until(async () => (await row('expenses')) === exp0 + 75.5, 'expense');
const e = (await db()).expenses.at(-1); assert.deepEqual([e.amount, e.shift], [75.5, 1]); ok('expense with only an amount counts in this shift');
const [ca, cb] = [await T('opening-cash').boundingBox(), await T('next-cash').boundingBox()]; assert.ok(ca.y === cb.y && Math.abs(ca.width - cb.width) < 2 && cb.x > ca.x, 'opening and closing cash side by side'); await T('next-cash-edit').click(); await T('next-cash-amount').fill('300'); await T('next-cash-save').click(); await until(async () => (await num('cash-final')) === before - 375.5, 'next cash');
assert.equal(await num('cash-final'), (await row('cash')) + (await row('opening')) - (await row('expenses')) - 300); ok('cash + opening − expenses − next opening = cash in hand');
// round off: − then +, live result, on the slip, kept per shift, removed again
const calcd = await num('cash-final'); await T('adjust-edit').click(); assert.equal(await T('adjust-minus').getAttribute('aria-checked'), 'true'); await T('adjust-amount').fill('10.5'); assert.equal(await num('adjust-result'), calcd - 10.5); await overflow('3a-round-off'); await T('adjust-save').click(); await until(async () => (await num('cash-final')) === calcd - 10.5, 'round off −');
assert.equal(await num('cash-counted'), calcd); assert.match(await T('slip-preview').innerText(), /Calculated cash[^]*- Round off +Rs\.10\.50[^]*CASH IN HAND/); await T('shift-2').click(); await until(async () => !(await T('cash-row-adjust').count()), 'other shift has none'); await T('shift-1').click(); await T('cash-row-adjust').waitFor();
await T('adjust-edit').click(); await T('adjust-plus').click(); await T('adjust-save').click(); await until(async () => (await num('cash-final')) === calcd + 10.5, 'round off +'); assert.match(await T('slip-preview').innerText(), /\+ Round off/); await overflow('3-report');
await T('adjust-edit').click(); await T('adjust-remove').click(); await until(async () => (await num('cash-final')) === calcd, 'removed'); assert.ok(!/Round off|Calculated/.test(await T('slip-preview').innerText())); ok('round off − / +: result at once, on screen and slip, only this shift, can be removed');
const slip = await T('slip-preview').innerText(); for (const w of ['Orders', 'Total thalis', 'AC Cash', 'AC Online', 'Non-AC Cash', 'Non-AC Online', 'Extra Cash', 'Extra Online', 'Total Cash', 'Total Online', 'TOTAL (+)', 'Opening cash', 'Expenses', 'Next shift opening', 'NOT IN CASH', 'Discount', 'Guest bills']) assert.ok(slip.includes(w), 'slip: ' + w); assert.match(slip, /Printed/i); ok('slip has every row and the print time');
const g0 = await num('cash-final'), gCash = await row('cash'); await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('mock.db')), b = d.orders.find((o) => o.billNo === 'S1-19'); b.guest = true; b.total = 0; localStorage.setItem('mock.db', JSON.stringify(d)); });
await go('/shift'); await T('shift-1').click(); await until(async () => (await row('cash')) === gCash - 150, 'guest bill'); assert.equal(await num('cash-final'), g0 - 150); assert.ok((await row('guest')) >= 150); ok('guest bill: shown, not in the cash');
// amounts of 6 digits: nothing is cut, on screen and on the slip
await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('mock.db')); window.__keep = localStorage.getItem('mock.db'); sessionStorage.setItem('keep', window.__keep); for (const [n, v] of [['S1-18', 123456.5], ['S1-07', 98765.75], ['S1-12', 345678.25], ['S1-09', 234567.5]]) { const b = d.orders.find((o) => o.billNo === n && o.time < '16'); b.items = [{ ...b.items[0], quantity: 1234, unitPrice: v / 1234, amount: v }]; b.subtotal = b.total = v; } d.cash = d.cash.map((c) => ({ ...c, amount: 123456.5 })); localStorage.setItem('mock.db', JSON.stringify(d)); });
await go('/shift'); await T('shift-1').click(); await until(async () => (await row('cash')) > 200000, 'big'); await overflow('3b-large');
const cutOff = await page.evaluate(() => [...document.querySelectorAll('main .whitespace-nowrap, main .truncate')].filter((e) => e.offsetWidth && (e.classList.contains('truncate') ? e.scrollWidth > e.clientWidth + 1 : (() => { const c = e.closest('.card > div, button, .card'), a = e.getBoundingClientRect(), b = c.getBoundingClientRect(); return a.right > b.right + 1; })())).map((e) => e.textContent)); assert.deepEqual(cutOff, [], 'cut amounts');
await page.evaluate(() => localStorage.setItem('mock.db', sessionStorage.getItem('keep'))); ok('large amounts fit their boxes and the slip');
await go('/expenses'); await T('expense-shift-2').click(); await T('expense-amount').fill('20'); await T('expense-name').fill('Milk'); await T('expense-save').click(); await until(async () => (await db()).expenses.at(-1).description === 'Milk', 'milk'); assert.equal((await db()).expenses.at(-1).shift, 2);
assert.equal(await page.locator('main select').count(), 0); await overflow('4-expenses'); ok('Expenses page: chosen shift, optional name, no dropdown');

// 5: admin setup
await go('/settings/report'); await T('srow-online-plus').click(); await T('srow-extraCash-show').click(); await T('srow-nonacCash-plus').click(); assert.ok(await T('srow-twice').isVisible()); await T('srow-nonacCash-none').click(); assert.equal(await T('srow-twice').count(), 0);
await overflow('5-settings'); await T('srow-save').click(); await until(async () => (await db()).settings.shiftReport?.rows.online.op === '+', 'setup');
await go('/shift'); await T('shift-1').click(); await T('cash-table').waitFor(); assert.equal(await T('cash-row-extraCash').count(), 0); await until(async () => (await num('cash-final')) === (await row('cash')) + (await row('opening')) + (await row('online')) - (await row('expenses')) - 300, 'new setup in the total'); ok('admin setup changes rows and calculation');

// 8: merge started from the higher number keeps the lower one; split
const idOf = async (n) => (await db()).orders.find((o) => o.billNo === N(n)).id;
await go('/orders/' + (await idOf(17))); await T('bill-merge').click(); await T('merge-bills-search').fill('15 S1-16'); await T('merge-bill-S1-15').click(); await T('merge-bill-S1-16').click(); assert.match(await T('merge-bills-result').innerText(), /15/); await overflow('6-merge'); await T('merge-bills-save').click();
await until(async () => (await db()).orders.find((o) => o.billNo === N(15)).total === 450, 'merge'); const m = (await db()).orders; assert.ok([16, 17].every((n) => m.find((o) => o.billNo === N(n))?.status !== 'confirmed')); await until(async () => page.url().endsWith(m.find((o) => o.billNo === N(15)).id), 'opens bill 15'); ok('merge 17+15+16 → bill 15');
await T('bill-split').click(); await T('split-plus-0').click(); await T('split-plus-0').click(); assert.equal(await num('split-new-total'), 100); await overflow('7-split'); await T('split-save').click();
await until(async () => (await db()).orders.some((o) => o.billNo === N(21) && o.total === 100), 'split'); assert.equal((await db()).orders.find((o) => o.billNo === N(15)).total, 350); ok('split → new bill 21, totals add up');

// settings: a list, every line opens its own page and comes back
await go('/settings'); await T('settings-list').waitFor(); await overflow('s0-settings-list'); const secs = await page.locator('[data-testid^=set-]').evaluateAll((xs) => xs.map((x) => [x.dataset.testid.slice(4), x.getAttribute('href')]));
for (const id of ['hotel', 'shifts', 'limits', 'printer', 'station', 'text', 'report', 'expenses', 'menu', 'users', 'history', 'checks', 'language', 'password', 'folder', 'update', 'closing', 'backups', 'data', 'about']) assert.ok(secs.some(([x]) => x === id), 'settings line: ' + id);
{ const at = (x) => secs.findIndex(([k]) => k === x); assert.ok([at('update'), at('printer'), at('hotel'), at('menu'), at('language')].every((n, i, a) => n >= 0 && (!i || n > a[i - 1])), 'order of the groups'); }
for (const [id, href] of secs) { await T('set-' + id).click(); await page.waitForURL(BASE + href); if (href.startsWith('/settings/')) { await T('settings-page-' + id).waitFor(); await page.waitForTimeout(150); await overflow('s-' + id); } await page.goBack(); await T('settings-list').waitFor(); }
await go('/dashboard'); await T('menu-button').click(); const tabs = async () => { await page.locator('[role=dialog] nav a').first().waitFor(); return page.locator('[role=dialog] nav a').evaluateAll((xs) => xs.map((x) => x.getAttribute('href'))); }; assert.deepEqual(await tabs(), ['/dashboard', '/new', '/orders', '/shift', '/reports', '/cash', '/settings']); await page.waitForTimeout(250); await overflow('s1-menu'); ok('admin menu: nothing that is also in Settings');
await go('/settings/nothing-here'); await page.waitForURL(BASE + '/settings'); ok(`settings: ${secs.length} lines, each opens its own page and goes back`);

// cash book: the same cash in hand as the shift report, day and month total, notes only when there are some
await go('/shift'); const cih = {}; for (const n of [1, 2]) { await T('shift-' + n).click(); await until(async () => (await T('opening-cash').innerText()).includes(String(n)) && (await T('cash-final').count()), 'shift ' + n); await page.waitForTimeout(500); cih[n] = await num('cash-final'); }
const onl = {}; for (const o of (await db()).orders) if (o.status !== 'cancelled' && !o.guest && o.payment === 'online') onl[`${o.date}_${o.shift ?? 1}`] = Math.round(((onl[`${o.date}_${o.shift ?? 1}`] ?? 0) + o.total) * 100) / 100;
await go('/cash'); const dayOf = (await db()).orders[0].date, line = (n) => T(`cash-line-${dayOf}-${n}`); await line(1).waitFor(); const amt = async (n) => Number((await line(n).getByTestId('line-cash').innerText()).replace(/[^\d.-]/g, ''));
assert.deepEqual([await amt(1), await amt(2)], [cih[1], cih[2]]); for (const id of [`cash-day-${dayOf}`, 'cash-month-total', 'cash-top-total']) assert.equal(await num(id), Math.round((cih[1] + cih[2]) * 100) / 100, id);
const onOf = async (n) => Number((await line(n).getByTestId('line-online').innerText()).replace(/[^\d.-]/g, '')), o12 = [onl[`${dayOf}_1`] ?? 0, onl[`${dayOf}_2`] ?? 0]; assert.deepEqual([await onOf(1), await onOf(2)], o12); assert.ok(o12[0] + o12[1] > 0, 'some online money'); for (const id of [`online-day-${dayOf}`, 'online-month-total', 'online-top-total']) assert.equal(await num(id), Math.round((o12[0] + o12[1]) * 100) / 100, id);
assert.equal(await T(`cash-note-${dayOf}-1`).count(), 0); await T(`cash-note-edit-${dayOf}-1`).click(); await T('cash-note-text').fill('Ramesh paid 200 less'); await overflow('t-note'); await T('cash-note-save').click(); await T(`cash-note-${dayOf}-1`).waitFor(); assert.match(await T(`cash-note-${dayOf}-1`).innerText(), /200 less/); assert.equal(await T(`cash-note-${dayOf}-2`).count(), 0); await overflow('t-cash-book');
await T(`cash-note-edit-${dayOf}-1`).click(); await T('cash-note-text').fill(''); await T('cash-note-save').click(); await T(`cash-note-${dayOf}-1`).waitFor({ state: 'detached' }); assert.ok((await line(1).innerText()).includes(dayOf.slice(8))); await T(`cash-open-${dayOf}-2`).click(); await page.waitForURL(/\/shift\?date=.*shift=2/); await until(async () => (await num('cash-final')) === cih[2] && /SHIFT 2/.test(await T('slip-preview').innerText()), 'report from the cash book'); await page.goBack(); await line(1).waitFor(); await T('cash-prev').click(); await T('empty-state').waitFor(); assert.ok(!(await T('cash-next').isDisabled())); ok('cash book: date, shift, cash in hand as in the shift report, day + month total, notes added and removed');

// print limits: default = bills without a limit, one shift report for waiters
await go('/settings/limits'); assert.deepEqual([await T('limit-bill-on').isChecked(), await T('limit-shift-on').isChecked(), await num('limit-shift-value')], [false, true, 1]); await T('limit-bill-on').check(); await T('limit-bill-plus').click(); assert.equal(await num('limit-bill-value'), 2); await overflow('u-limits'); await T('limit-save').click();
await until(async () => (await db()).settings.printLimit?.bill.on === true, 'limit saved'); assert.deepEqual((await db()).settings.printLimit, { bill: { on: true, max: 2 }, shift: { on: true, max: 1 } }); ok('print limits: switch and number, saved');

// 11: passwords
await go('/users'); await login('ramesh'); await login('owner'); await go('/users');
assert.match(await T('password-ramesh').innerText(), /ramesh[^]*secret123/); assert.doesNotMatch(await T('password-suresh').innerText(), /secret/); await overflow('8-users'); ok('admin sees usernames and passwords');
await page.locator('.card', { has: T('password-ramesh') }).last().locator('button.btn-ghost').first().click(); await page.locator('input[name=new-password]').fill('newpass456'); await T('user-save').click();
await until(async () => (await db()).users.find((u) => u.id === 'ramesh').password === 'newpass456', 'password'); ok('admin updates a password');
assert.equal(await T('delete-user-owner').count(), 0); const bills = (await db()).orders.length; await T('delete-user-suresh').click(); await overflow('8b-delete'); await page.locator('[role=dialog] button').last().click();
await until(async () => !(await db()).users.some((u) => u.id === 'suresh') && !(await T('password-suresh').count()), 'delete user'); assert.equal((await db()).orders.length, bills); ok('admin deletes a user; the bills stay, no delete on the own account');

// APK link
await go('/settings/publish'); await page.waitForTimeout(300);
if (await T('apk-url').count()) { await T('apk-url').fill('https://drive.google.com/file/d/1AbCdEfGhIjK_lm/view?usp=sharing'); await T('apk-save').click(); await until(async () => (await db()).settings.apkUpdate?.versionCode >= 2, 'apk'); await overflow('9-apk'); ok('APK update: only the Drive link'); }
else console.log('  - APK form: only inside the Android app (e2e/emulator-check.mjs)');

// shifts: a third one from 1 AM to 2 AM (29 Dec → 30 Dec), used everywhere
const clock = async (iso) => page.clock.setFixedTime(new Date(iso + '+05:30'));
await go('/settings/shifts'); await T('s2-end').fill('01:00'); await T('shift-add').click(); assert.deepEqual([await T('s3-start').inputValue(), await T('s3-end').inputValue()], ['01:00', '02:00']);
await T('s3-start').fill('00:30'); assert.ok(await T('shift-times-error').isVisible() && await T('shift-times-save').isDisabled()); await T('s3-start').fill('01:00'); await overflow('b-shifts'); await T('shift-times-save').click(); await until(async () => (await db()).settings.shifts?.length === 3, 'shifts saved');
await go('/shift'); await T('shift-3').click(); await until(async () => /SHIFT 3/i.test(await T('slip-preview').innerText()), 'shift 3 report'); assert.equal(await T('opening-cash').count(), 1, 'cash cards are shown'); assert.equal(await T('expense-form').count(), 0, 'not started yet'); await overflow('c-three-shifts'); ok('admin adds Shift 3 (1 AM - 2 AM): shown in the shift report');
const day0 = await page.evaluate(() => JSON.parse(localStorage.getItem('mock.db')).orders[0].date), day1 = new Date(Date.parse(day0) + 86400000).toISOString().slice(0, 10), dm = (d) => d.split('-').reverse().join('-');
const menu = async () => { await go('/new?hall=nonac&table=none'); await page.waitForTimeout(300); };
const add = async () => { await T('menu-thali-full').locator('button', { hasText: /^\+$/ }).click(); await page.locator('button.btn-primary.px-6').click(); await T('confirm-order').waitFor(); };
const save = async () => { await T('confirm-order').click(); await page.waitForURL(/orders\/[0-9a-f-]{36}/); await page.waitForTimeout(400); return (await db()).orders[0]; };
await clock(day0 + 'T17:00:00'); await menu(); await T('ask-shift').waitFor(); await overflow('d-ask'); assert.equal(await T('ask-shift-1').getAttribute('aria-disabled'), 'true'); await T('ask-shift-1').click({ force: true }); await page.waitForTimeout(300); assert.ok(await T('ask-shift').isVisible(), 'a finished shift cannot be chosen'); await T('ask-shift-3').click({ force: true }); assert.ok(await T('ask-shift').isVisible(), 'only the next one');
await T('ask-shift-2').click(); await T('ask-shift').waitFor({ state: 'detached' }); await add(); let o = await save(); assert.deepEqual([o.date, o.shift, o.time.slice(0, 5)], [day0, 2, '17:00']); ok('between shifts: asked before the order; only the next shift, a finished one is refused');
await clock(day1 + 'T01:30:00'); await menu(); assert.equal(await T('ask-shift').count(), 0); await add(); o = await save(); assert.deepEqual([o.date, o.shift, o.billNo, o.time.slice(0, 5)], [day0, 3, N(1, 3), '01:30']); const txt = await T('slip-preview').first().innerText(); assert.ok(txt.includes(`${dm(day1)} 1:30 AM`) && txt.includes('Shift 3'), txt); ok('1:30 AM: no question, Shift 3 of the evening before, No 1, real date and time on the bill');
await clock(day1 + 'T00:59:00'); await menu(); await add(); await clock(day1 + 'T02:05:00'); await T('confirm-order').click(); await T('ask-shift').waitFor(); await overflow('e-changed'); await T('ask-shift-ok').click(); await page.waitForURL(/orders\/[0-9a-f-]{36}/); await page.waitForTimeout(400); o = (await db()).orders[0]; assert.deepEqual([o.date, o.shift], [day1, 1]); ok('shift ended while ordering: asked again, saved in the next shift');
await go('/shift'); await until(async () => (await T('shift-1').getAttribute('aria-checked')) === 'true', 'opens on the next shift'); const goPrev = T('prev-first').filter({ hasText: 'Shift 3' }).or(T('prev-first').last()); await goPrev.last().locator('button').click(); await until(async () => (await T('shift-3').getAttribute('aria-checked')) === 'true', 'message leads to the shift not closed'); ok('2:05 AM: the shift report opens on the new day and its next shift; a message names the shift that is not closed');
await page.clock.setFixedTime(new Date(REAL + (Date.now() - T0))); await go('/settings/shifts'); await T('s3-name').fill('Late'); await T('shift-times-save').click(); await until(async () => (await db()).settings.shifts.at(-1).name === 'Late', 'renamed'); await T('s3-remove').click(); await page.locator('[role=dialog] button').last().click(); await until(async () => !(await T('shift-def-3').count()), 'removed'); await T('shift-times-save').click(); await until(async () => (await db()).settings.shifts.length === 2, 'two again');
await go('/shift'); await until(async () => (await T('shift-3').count()) === 1, 'its bills stay reachable'); ok('rename and remove a shift; a removed shift with bills can still be opened');

// waiter: print limits, no admin settings, no cash book
await login('ramesh', 'newpass456'); await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('mock.db')), mine = d.orders.filter((o) => o.waiterId === 'ramesh' && o.shift === undefined && o.status !== 'cancelled'); mine[0].printCount = 1; mine[1].printCount = 2; sessionStorage.setItem('two', JSON.stringify([mine[0].id, mine[1].id])); localStorage.setItem('mock.db', JSON.stringify(d)); });
const [b1, bFull] = await page.evaluate(() => JSON.parse(sessionStorage.getItem('two'))); await go('/orders/' + b1); assert.match(await T('print-left').innerText(), /1/); await go('/orders/' + bFull); assert.ok((await T('print-bt').isDisabled()) && (await T('print-customer').isDisabled())); assert.ok(await T('share-bill').isDisabled(), 'sharing counts too'); assert.ok(await T('print-check').isVisible()); await overflow('v-bill-limit'); ok('waiter: a bill printed as often as allowed cannot be printed again');
await T('menu-button').click(); assert.deepEqual(await tabs(), ['/new', '/orders', '/shift', '/settings']);
await go('/settings'); await T('settings-list').waitFor(); await overflow('w-settings'); const wSecs = await page.locator('[data-testid^=set-]').evaluateAll((xs) => xs.map((x) => x.dataset.testid.slice(4))); assert.deepEqual(wSecs, ['update', 'about', 'printer', 'station', 'language', 'password', 'folder']);
for (const p of ['/settings/limits', '/settings/hotel', '/settings/data']) { await go(p); await page.waitForURL(BASE + '/settings'); } await go('/cash'); await page.waitForURL(/\/new/); ok('waiter: only their own settings; limits, hotel, data and the cash book are closed');
await go('/shift'); await T('shift-1').click(); await T('shift-print-left').waitFor(); assert.notEqual(await T('shift-startAt').innerText(), ''); assert.match(await T('slip-preview').innerText(), /Shift start +\d+ [A-Z][a-z]{2} \d+:\d\d [AP]M\s+Shift end +-/); const repDay = (await db()).orders.at(-1).date;
await page.evaluate((date) => { const d = JSON.parse(localStorage.getItem('mock.db')); d.prints = [{ date, shift: 1, at: `${date}T10:40:00.000Z`, by: 'Ramesh Kumar' }]; localStorage.setItem('mock.db', JSON.stringify(d)); }, repDay); await go('/shift'); await T('shift-1').click(); await until(async () => /4:10 PM/.test(await T('shift-endAt').innerText()), 'shift end'); assert.ok(await T('shift-print').isDisabled()); assert.match(await T('slip-preview').innerText(), /Shift end +\d+ [A-Z][a-z]{2} 4:10 PM/); await overflow('x-shift-printed'); ok('waiter: shift report once; shift start and end on screen and on the slip');
await go('/shift'); await T('shift-1').click(); await T('cash-table').waitFor(); assert.equal(await T('shift-prints').count(), 0); const wExp = (await db()).expenses.filter((e) => e.shift === 1 || (!e.shift && e.time < '17')).reduce((x, e) => x + e.amount, 0); assert.equal(await row('expenses'), wExp); assert.ok((await T('slip-preview').innerText()).includes('- Expenses')); await overflow('a-waiter-shift'); ok('waiter (POS login): the expenses are on screen and on the slip');
assert.deepEqual(errors, []); await browser.close(); console.log(`ALL OK ${LANG}`);
