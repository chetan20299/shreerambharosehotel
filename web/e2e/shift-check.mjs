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
const until = async (f, m) => { for (let i = 0; i < 60; i++) { if (await f().catch(() => false)) return; await page.waitForTimeout(100); } assert.fail('timeout: ' + m); };
const yes = async () => { await T('close-confirm').waitFor(); await page.locator('[role=dialog] .btn-primary').last().click(); await T('close-confirm').waitFor({ state: 'detached' }); };
const pay = async (n) => (await db()).orders.find((o) => o.billNo === String(n)).payment ?? null;
const overflow = async (name) => {
  const bad = await page.evaluate(() => { const W = document.documentElement.clientWidth, out = [];
    if (document.documentElement.scrollWidth > W + 1) out.push('page wider');
    for (const e of document.querySelectorAll('main button, [role=dialog] button')) if (e.offsetWidth && e.scrollWidth > e.clientWidth + 2 && !e.querySelector('.truncate')) out.push('cut: ' + e.textContent);
    if (/\b(?:srow|close|bill|exp|cash|shift|users|apk|pay)\.[a-z]\w+\b/.test(document.body.innerText)) out.push('raw text key: ' + document.body.innerText.match(/\b(?:srow|close|bill|exp|cash|shift|users|apk|pay)\.[a-z]\w+\b/)[0]);
    return out; });
  assert.deepEqual(bad, [], name); if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/${LANG}-${name}.png`, fullPage: true }); }
};
const login = async (u, pw = 'secret123') => {
  await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('mock.db') ?? 'null'); if (d) { d.me = null; localStorage.setItem('mock.db', JSON.stringify(d)); } for (const k of Object.keys(localStorage)) if (!/^mock|lang/.test(k)) localStorage.removeItem(k); });
  await go('/login'); await page.fill('input[name=username]', u); await page.fill('input[type=password]', pw);
  await page.locator('form button.btn-primary').click(); await page.waitForURL(/dashboard|new/); await page.waitForLoadState('networkidle'); await page.waitForTimeout(500);
};

await go('/login'); await page.evaluate((l) => { localStorage.clear(); localStorage.setItem('srbh.lang', l); }, LANG);
await login('owner');
// 15 more Shift 1 bills (6…20), an Extra on bill 6, everyone's language
await page.evaluate((l) => {
  const d = JSON.parse(localStorage.getItem('mock.db')), b2 = d.orders.find((o) => o.billNo === '2' && o.time < '16');
  d.users.forEach((u) => { u.language = l; });
  for (let n = 6; n <= 20; n++) d.orders.unshift({ ...structuredClone(b2), id: crypto.randomUUID(), billNo: String(n), orderNo: n, payment: null, status: 'confirmed', printCount: 0, tableId: '', tableLabel: '', time: '12:50:00' });
  const x = d.orders.find((o) => o.billNo === '6'); x.items.push({ menuItemId: 'extra', name: 'Extra', type: 'custom', isThali: false, quantity: 1, unitPrice: 45, amount: 45, description: '' }); x.subtotal += 45; x.total += 45;
  d.seq[`${x.date}_1`] = 20; localStorage.setItem('mock.db', JSON.stringify(d));
}, LANG);

// 1-3: payments
await go('/shift'); await T('shift-1').click(); await T('close-bill-13').waitFor();
assert.equal(await page.locator('[data-testid^=close-bill-]').count(), 10); ok('10 bills per page');
const mark = (p, n) => T(`mark-${p}-${n}`), on = async (p, n) => (await mark(p, n).getAttribute('aria-checked')) === 'true';
await mark('online', 13).click(); assert.ok(await on('online', 13)); await mark('cash', 13).click(); assert.ok(await on('cash', 13) && !(await on('online', 13)));
await mark('cash', 13).click(); assert.ok(!(await on('cash', 13)) && !(await on('online', 13))); ok('tick boxes: tick, change, untick');
await mark('online', 13).click(); await T('close-undo').click(); assert.ok(!(await on('online', 13)));
await mark('online', 13).click(); await T('close-save').click(); await yes(); await until(async () => (await pay(13)) === 'online', 'saved'); assert.equal(await pay(11), null); ok('undo and save');
await overflow('1-payments');
assert.equal(await T('close-search').getAttribute('inputmode'), 'text'); await T('close-search').pressSequentially('7 9 12 99'); assert.equal(await T('close-search').inputValue(), '7 9 12 99'); /* normal keyboard: has a space key */ assert.equal(await page.locator('[data-testid^=close-bill-]').count(), 3); assert.match(await T('close-missing').innerText(), /99/);
await T('close-all-online').click(); await yes(); await until(async () => (await pay(12)) === 'online', 'bulk'); assert.deepEqual([await pay(7), await pay(9), await pay(8), await pay(10)], ['online', 'online', null, null]);
// The popup lists every order under its new mark, in number order, and names those marked otherwise (saved or only ticked)
const nos = (id) => T(id).locator('li').allInnerTexts();
await T('close-search').fill('12 7 13 9 10'); await mark('cash', 10).click(); await T('close-all-online').click(); await T('close-confirm').waitFor();
assert.deepEqual(await nos('confirm-online'), ['7', '9', '10', '12', '13']); assert.equal(await T('confirm-cash').count(), 0); assert.match(await T('confirm-was-cash').innerText(), /: 10$/); await overflow('2b-popup');
await page.locator('[role=dialog] .btn-ghost').first().click(); await T('close-confirm').waitFor({ state: 'detached' }); await T('close-undo').click();
await mark('cash', 12).click(); await T('close-search').fill('12'); await T('close-all-online').click(); await until(async () => on('online', 12), 'All Online drops an unsaved Cash tick');
await T('close-search').fill('7 9 12'); await T('close-all-cash').click(); await T('close-confirm').waitFor(); assert.deepEqual(await nos('confirm-cash'), ['7', '9', '12']); assert.match(await T('confirm-was-online').innerText(), /: 7, 9, 12$/);
ok('All Online / All Cash popup: right orders in number order, changed ones named');
await yes(); await until(async () => (await pay(12)) === 'cash', 'bulk cash');
await T('close-search').fill('9'); await T('close-reset').click(); await yes(); await until(async () => (await pay(9)) === null, 'reset'); assert.equal(await pay(7), 'cash'); ok('several order numbers: Online / Cash / Reset change only those orders');
await overflow('2-search'); await T('close-search-clear').click();

// Order numbers start at 1 in every shift: Shift 2 has its own 1 and 2, a search stays in the chosen shift, "Whole day" says which shift
const s2 = (await db()).orders.filter((o) => o.time > '18').map((o) => o.billNo).sort(); assert.deepEqual(s2, ['1', '2']);
await T('shift-2').click(); await until(async () => (await page.locator('[data-testid^=close-bill-]').count()) === 2, 'shift 2 list'); await T('close-search').fill('1 7'); assert.equal(await page.locator('[data-testid^=close-bill-]').count(), 1); assert.match(await T('close-missing').innerText(), /: 7$/);
await T('close-whole-day').click(); await until(async () => (await T('close-bill-1').count()) === 2, 'both number 1'); assert.match(await T('close-bill-1').first().innerText(), /1 ·/); assert.match(await T('close-bill-1').last().innerText(), /2 ·/); await overflow('2c-whole-day');
await T('close-whole-day').click(); await T('close-search-clear').click(); await T('shift-1').click(); await T('close-bill-13').waitFor(); ok('order numbers per shift: search and list never mix the shifts');

// 4-5, 10: the calculation, expense for this shift, next shift's cash
await T('close-search').fill('6 8'); await T('close-all-cash').click(); await yes(); await until(async () => (await row('extraCash')) === 45, 'extra cash');
assert.equal(await row('extraOnline'), 0); for (const p of ['Cash', 'Online']) assert.equal((await row('ac' + p)) + (await row('nonac' + p)) + (await row('extra' + p)), await row(p.toLowerCase())); await T('close-search-clear').click(); ok('AC / Non-AC / Extra split by cash and online adds up to the totals');
const before = await num('cash-final'), exp0 = await row('expenses');
await T('expense-amount').fill('75.50'); await T('expense-save').click(); await until(async () => (await row('expenses')) === exp0 + 75.5, 'expense');
const e = (await db()).expenses.at(-1); assert.deepEqual([e.amount, e.shift], [75.5, 1]); ok('expense with only an amount counts in this shift');
const [ca, cb] = [await T('opening-cash').boundingBox(), await T('next-cash').boundingBox()]; assert.ok(ca.y === cb.y && Math.abs(ca.width - cb.width) < 2 && cb.x > ca.x, 'opening and closing cash side by side'); await T('next-cash-edit').click(); await T('next-cash-amount').fill('300'); await T('next-cash-save').click(); await until(async () => (await num('cash-final')) === before - 375.5, 'next cash');
assert.equal(await num('cash-final'), (await row('cash')) + (await row('opening')) - (await row('expenses')) - 300); ok('cash + opening − expenses − next opening = cash in hand');
await overflow('3-report');
const slip = await T('slip-preview').innerText(); for (const w of ['Orders', 'Total thalis', 'AC Cash', 'AC Online', 'Non-AC Cash', 'Non-AC Online', 'Extra Cash', 'Extra Online', 'Total Cash', 'Total Online', 'TOTAL (+)', 'Opening cash', 'Expenses', 'Next shift opening']) assert.ok(slip.includes(w), 'slip: ' + w); assert.match(slip, /Printed/i); ok('slip has every row and the print time');
await go('/expenses'); await T('expense-shift-2').click(); await T('expense-amount').fill('20'); await T('expense-name').fill('Milk'); await T('expense-save').click(); await until(async () => (await db()).expenses.at(-1).description === 'Milk', 'milk'); assert.equal((await db()).expenses.at(-1).shift, 2);
assert.equal(await page.locator('main select').count(), 0); await overflow('4-expenses'); ok('Expenses page: chosen shift, optional name, no dropdown');

// 5: admin setup
await go('/settings'); await T('srow-online-plus').click(); await T('srow-extraCash-show').click(); await T('srow-nonacCash-plus').click(); assert.ok(await T('srow-twice').isVisible()); await T('srow-nonacCash-none').click(); assert.equal(await T('srow-twice').count(), 0);
await overflow('5-settings'); await T('srow-save').click(); await until(async () => (await db()).settings.shiftReport?.rows.online.op === '+', 'setup');
await go('/shift'); await T('shift-1').click(); await T('cash-table').waitFor(); assert.equal(await T('cash-row-extraCash').count(), 0); await until(async () => (await num('cash-final')) === (await row('cash')) + (await row('opening')) + (await row('online')) - (await row('expenses')) - 300, 'new setup in the total'); ok('admin setup changes rows and calculation');

// 8: merge started from the higher number keeps the lower one; split
const idOf = async (n) => (await db()).orders.find((o) => o.billNo === String(n)).id;
await go('/orders/' + (await idOf(17))); await T('bill-merge').click(); await T('merge-bills-search').fill('15 16'); await T('merge-bill-15').click(); await T('merge-bill-16').click(); assert.match(await T('merge-bills-result').innerText(), /15/); await overflow('6-merge'); await T('merge-bills-save').click();
await until(async () => (await db()).orders.find((o) => o.billNo === '15').total === 450, 'merge'); const m = (await db()).orders; assert.ok(['16', '17'].every((n) => m.find((o) => o.billNo === n)?.status !== 'confirmed')); await until(async () => page.url().endsWith(m.find((o) => o.billNo === '15').id), 'opens bill 15'); ok('merge 17+15+16 → bill 15');
await T('bill-split').click(); await T('split-plus-0').click(); await T('split-plus-0').click(); assert.equal(await num('split-new-total'), 100); await overflow('7-split'); await T('split-save').click();
await until(async () => (await db()).orders.some((o) => o.billNo === '21' && o.total === 100), 'split'); assert.equal((await db()).orders.find((o) => o.billNo === '15').total, 350); ok('split → new bill 21, totals add up');

// 11: passwords
await go('/users'); await login('ramesh'); await login('owner'); await go('/users');
assert.match(await T('password-ramesh').innerText(), /ramesh[^]*secret123/); assert.doesNotMatch(await T('password-suresh').innerText(), /secret/); await overflow('8-users'); ok('admin sees usernames and passwords');
await page.locator('.card', { has: T('password-ramesh') }).last().locator('button.btn-ghost').first().click(); await page.locator('input[name=new-password]').fill('newpass456'); await T('user-save').click();
await until(async () => (await db()).users.find((u) => u.id === 'ramesh').password === 'newpass456', 'password'); ok('admin updates a password');
assert.equal(await T('delete-user-owner').count(), 0); const bills = (await db()).orders.length; await T('delete-user-suresh').click(); await overflow('8b-delete'); await page.locator('[role=dialog] button').last().click();
await until(async () => !(await db()).users.some((u) => u.id === 'suresh') && !(await T('password-suresh').count()), 'delete user'); assert.equal((await db()).orders.length, bills); ok('admin deletes a user; the bills stay, no delete on the own account');

// APK link
await go('/settings'); await T('srow-save').waitFor();
if (await T('apk-url').count()) { await T('apk-url').fill('https://drive.google.com/file/d/1AbCdEfGhIjK_lm/view?usp=sharing'); await T('apk-save').click(); await until(async () => (await db()).settings.apkUpdate?.versionCode >= 2, 'apk'); await overflow('9-apk'); ok('APK update: only the Drive link'); }
else console.log('  - APK form: only inside the Android app (e2e/emulator-check.mjs)');

// waiter
await login('ramesh', 'newpass456'); await go('/shift'); await T('shift-1').click(); await T('cash-table').waitFor(); assert.equal(await T('shift-prints').count(), 0); assert.equal(await T('cash-row-expenses').count(), 0); await overflow('a-waiter-shift'); ok('waiter: shift report without the hotel expenses');
assert.deepEqual(errors, []); await browser.close(); console.log(`ALL OK ${LANG}`);
