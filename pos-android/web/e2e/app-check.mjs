import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
// Android-app flows of the POS copy against a fake native bridge (mock backend).
// Run: npx vite --config vite.mock.config.ts --port 5180, then node e2e/app-check.mjs
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const APP = process.env.APP_URL ?? 'http://localhost:5180';
const OUT = fileURLToPath(new URL('../test-results/app/', import.meta.url));
mkdirSync(OUT, { recursive: true });
const UA_APP = 'Mozilla/5.0 (Linux; Android 13; B1008 Build/TP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0 Mobile Safari/537.36 SRBHPOS/2.0.0';
const UA_ANDROID = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
const ok = (s) => console.log('  ✓ ' + s);
const browser = await chromium.launch({ channel: 'chrome' });

/** What the Android app gives the page: window.SRBHAndroid (contract in src/printing/native.ts), no Web Bluetooth. */
function fakeApp() {
  const ls = localStorage, get = (k, d) => JSON.parse(ls.getItem(k) ?? JSON.stringify(d)), put = (k, v) => ls.setItem(k, JSON.stringify(v));
  const log = (x) => put('fake.log', [...get('fake.log', []), x]);
  const done = (id, p) => setTimeout(() => window.srbhNative.done(id, JSON.stringify(p)), 50);
  window.SRBHAndroid = {
    info: () => JSON.stringify({ versionCode: 1, versionName: '1.0.0', builtin: true, bluetooth: 'ok', canInstall: true }),
    printers: () => JSON.stringify([{ id: 'builtin', name: 'Built-in printer', kind: 'builtin' }]),
    selected: () => JSON.stringify(get('fake.printer', null)),
    choosePrinter: (id) => { const p = { id: 'builtin', name: 'Built-in printer', kind: 'builtin' }; put('fake.printer', p); done(id, { ok: true, printer: p }); },
    forgetPrinter: () => put('fake.printer', null),
    print: (id, b64) => { log({ f: 'print', text: atob(b64) }); const e = get('fake.printError', null); done(id, e ? { ok: false, error: e, detail: 'fake' } : { ok: true }); },
    requestBluetooth: (id) => done(id, { ok: true, permanent: false }),
    openAppSettings: () => log({ f: 'appSettings' }), openInstallSettings: () => log({ f: 'installSettings' }),
    downloadUpdate: (url) => { log({ f: 'download', url }); put('fake.update', { state: 'downloading', progress: 40 }); },
    updateStatus: () => JSON.stringify(get('fake.update', { state: 'idle', progress: 0 })),
    saveFile: (n, m, d) => { log({ f: 'save', n, m, head: atob(d).slice(0, 5) }); return 'saved'; },
    shareFile: (n, m, d) => { log({ f: 'share', n, m, head: atob(d).slice(0, 5) }); return 'shared'; },
  };
  delete Navigator.prototype.bluetooth; delete window.showDirectoryPicker;
}

async function login(page, user) {
  await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('mock.db') ?? 'null'); if (d) { d.me = null; localStorage.setItem('mock.db', JSON.stringify(d)); } });
  await page.goto(`${APP}/login`);
  await page.locator('input[name=username]').fill(user); await page.locator('input[type=password]').fill('secret123'); await page.keyboard.press('Enter');
  await page.waitForURL(/dashboard|new|orders/);
}
async function session(ua, user, { app = false, w = 360 } = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 800 }, userAgent: ua, isMobile: w < 800, hasTouch: w < 800 });
  if (app) await ctx.addInitScript(fakeApp);
  const page = await ctx.newPage();
  await page.clock.setFixedTime(new Date(new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10) + 'T19:00:00+05:30')); // same result at any time of the day
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(`${APP}/login`); await page.evaluate(() => { localStorage.clear(); });
  await login(page, user);
  return { page, ctx, errs, log: () => page.evaluate(() => JSON.parse(localStorage.getItem('fake.log') ?? '[]')), set: (k, v) => page.evaluate(([k, v]) => localStorage.setItem(k, JSON.stringify(v)), [k, v]) };
}
async function newOrder(page) {
  await page.goto(`${APP}/new`); await page.getByTestId('hall-nonac').click(); await page.getByTestId('no-table').click();
  await page.waitForTimeout(400); if (await page.getByTestId('ask-shift').isVisible()) await page.getByTestId('ask-shift-ok').click(); // no shift running now
  const full = page.getByTestId('menu-thali-full'); await full.getByRole('button', { name: '+' }).click(); await full.getByRole('button', { name: '+' }).click();
  await page.locator('button.btn-primary.px-6').click();
  await page.getByTestId('confirm-order').click(); await page.waitForURL(/\/orders\/[0-9a-f-]{36}/);
}

// ===== A. Inside the Android app (POS machine), waiter =====
{
  const s = await session(UA_APP, 'ramesh', { app: true });
  const { page } = s;
  // first start: no printer chosen → App setup opens by itself
  await page.getByTestId('app-setup').waitFor();
  assert.equal(await page.getByTestId('setup-row-printer').getAttribute('data-ok'), 'false');
  assert.equal(await page.getByTestId('printer-pill').getAttribute('aria-label'), 'Choose printer');
  await page.screenshot({ path: OUT + 'setup-dialog.png' });
  await page.getByTestId('setup-printer').click();
  await page.locator('[data-testid=setup-row-printer][data-ok=true]').waitFor();
  await page.getByTestId('setup-later').click(); await page.getByTestId('app-setup').waitFor({ state: 'detached' }); await page.waitForTimeout(300); // the closed dialog steps back in history
  assert.equal(await page.getByTestId('printer-pill').getAttribute('aria-label'), 'Built-in printer');
  ok('app: setup dialog after login, Choose printer → built-in printer chosen, header pill green with its name');

  await newOrder(page);
  await page.getByTestId('print-bt').click();
  await page.getByTestId('print-result').waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0, 'no "Printed?" question');
  assert.equal(await page.getByTestId('connect-printer-dialog').count(), 0);
  assert.match(await page.getByTestId('print-result').innerText(), /Built-in printer/);
  await page.getByText('Print again').waitFor();
  let prints = (await s.log()).filter((x) => x.f === 'print');
  assert.equal(prints.length, 1); assert.ok(prints[0].text.startsWith('\x1b@') && /Printed by: Ramesh Kumar/.test(prints[0].text) && prints[0].text.includes('Gujarati Thali') && /Order No/i.test(prints[0].text));
  ok('app: Print → ESC/POS bill through the bridge, marked printed WITHOUT a confirm dialog');
  await page.screenshot({ path: OUT + 'printed.png' });

  await s.set('fake.printError', 'paperOut');
  await page.getByTestId('print-customer').click();
  const help = page.getByTestId('printer-help'); await help.waitFor();
  assert.equal(await help.getAttribute('data-code'), 'paperOut');
  assert.match(await help.innerText(), /out of paper/i); assert.match(await help.innerText(), /paper roll.*Try again/is);
  await page.screenshot({ path: OUT + 'paper-out.png' });
  await page.evaluate(() => localStorage.removeItem('fake.printError'));
  await page.getByTestId('printer-retry').click();
  await page.getByTestId('print-result').waitFor();
  assert.equal((await s.log()).filter((x) => x.f === 'print').length, 3);
  ok('app: paperOut → "out of paper" with steps to fix; Retry prints the same copy again');

  await page.getByTestId('share-bill').click(); await page.waitForTimeout(1500);
  assert.ok((await s.log()).some((x) => x.f === 'share' && x.head === '%PDF-'));
  ok('app: Share → PDF handed to the Android share sheet');

  await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('mock.db')); d.settings.printLimit = { bill: { on: true, max: 4 }, shift: { on: true, max: 2 } }; localStorage.setItem('mock.db', JSON.stringify(d)); });
  await page.goto(`${APP}/shift`); await page.getByText('Prints left: 2').waitFor(); await page.getByTestId('shift-print').click(); await page.getByTestId('close-ask').waitFor(); await page.locator('[role=dialog] .btn-primary').last().click(); await page.waitForTimeout(1200);
  prints = (await s.log()).filter((x) => x.f === 'print'); assert.ok(prints.at(-1).text.includes('SHIFT') && /Printed by: Ramesh Kumar/.test(prints.at(-1).text) && /Shift end +\d+ [A-Z][a-z]{2} \d+:\d\d [AP]M/.test(prints.at(-1).text)); await page.getByText('Prints left: 1').waitFor();
  await s.set('fake.printError', 'coverOpen');
  await page.getByTestId('shift-print').click(); await page.getByTestId('printer-help').waitFor();
  assert.match(await page.getByTestId('printer-help').innerText(), /cover/i);
  await page.evaluate(() => localStorage.removeItem('fake.printError'));
  ok('app: Shift report prints through the bridge, the slip has the shift end; coverOpen shows steps');
  await page.getByTestId('shift-print').click(); await page.locator('[data-testid=shift-print]:disabled').waitFor(); await page.getByText('Ask the admin').waitFor(); await page.waitForTimeout(1500);
  await page.reload(); await page.getByText('Ask the admin').waitFor(); assert.ok(await page.getByTestId('shift-print').isDisabled());
  await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('mock.db')); delete d.locks; d.prints = []; localStorage.setItem('mock.db', JSON.stringify(d)); }); // (bills of the shift just closed are only to look at)
  await page.goto(`${APP}/orders`); await page.locator('a[href^="/orders/"]').first().click(); await page.getByText('Prints left: 1').waitFor(); await page.getByTestId('print-customer').click(); await page.locator('[data-testid=print-bt]:disabled').waitFor(); await page.waitForTimeout(1500);
  await page.reload(); await page.getByText('Ask the admin').waitFor(); assert.ok((await page.getByTestId('print-bt').isDisabled()) && (await page.getByTestId('print-customer').isDisabled())); await page.screenshot({ path: OUT + 'print-limit.png' });
  ok('app: print limits: failed prints do not count; after the last allowed print both buttons stay locked');

  const sec = async (id) => { await page.goto(`${APP}/settings`); await page.getByTestId('set-' + id).click(); await page.getByTestId('settings-page-' + id).waitFor(); };
  await sec('setup'); await page.getByTestId('app-setup').waitFor(); await sec('folder'); await page.getByTestId('report-folder-app').waitFor(); await sec('update'); await page.getByTestId('apk-update').waitFor();
  assert.equal(await page.getByTestId('print-mode').count(), 0); assert.equal(await page.getByTestId('auto-reconnect-help').count(), 0);
  assert.equal(await page.getByTestId('rawbt-test').count(), 0); assert.equal(await page.getByTestId('rawbt-install').count(), 0);
  assert.equal(await page.getByTestId('app-update').count(), 0); await page.getByTestId('apk-latest').getByText('None').waitFor(); assert.equal(await page.getByTestId('apk-publish').count(), 0, 'waiters cannot publish');
  await sec('printer');
  await page.getByTestId('printer-test').click(); await page.getByText('Test slip printed').waitFor();
  assert.ok((await s.log()).filter((x) => x.f === 'print').at(-1).text.includes('Test print'));
  assert.equal(await page.getByTestId('print-mode').count(), 0); assert.equal(await page.getByTestId('rawbt-test').count(), 0);
  await sec('station'); await page.getByTestId('station-toggle').waitFor(); await page.goto(`${APP}/settings`); await page.getByTestId('settings-list').waitFor();
  await page.screenshot({ path: OUT + 'settings.png', fullPage: true });
  ok('app: Settings → App setup, printer card (Test print works), APK update card, Downloads note, station allowed');
  assert.deepEqual(s.errs, []); await s.ctx.close();
}
// ===== B. App: admin publishes a new APK, a waiter on the same device gets the banner =====
{
  const s = await session(UA_APP, 'owner', { app: true });
  const { page } = s;
  await page.waitForTimeout(1500); assert.equal(await page.getByTestId('app-setup').count(), 0, 'no setup dialog for the admin');
  await page.goto(`${APP}/reports`); await page.getByTestId('export-pdf').click(); await page.waitForTimeout(2500);
  await page.getByTestId('share-pdf').click(); await page.waitForTimeout(2500);
  const br = await s.log();
  assert.ok(br.some((x) => x.f === 'save' && x.head === '%PDF-') && br.some((x) => x.f === 'share' && x.head === '%PDF-'));
  ok('app (admin): Reports Save PDF → Downloads, Share PDF → share sheet');
  await page.goto(`${APP}/settings/update`);
  await page.getByTestId('apk-check').click(); await page.waitForTimeout(700); assert.equal(await page.getByTestId('apk-progress').count(), 0); // nothing published yet
  await page.getByTestId('apk-url').fill('https://drive.google.com/file/d/1AbCdEfGhIjK_lmnop/view?usp=sharing');
  await page.getByTestId('apk-save').click();
  await page.getByTestId('apk-update-now').waitFor();
  const NAME = await page.getByTestId('apk-latest').innerText(); assert.match(NAME, /^v\d+\.\d+\.\d+$/);
  ok('app (admin): publish with only the Drive link → shows as latest with Update now');
  await page.screenshot({ path: OUT + 'apk-admin.png', fullPage: true });
  await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('srbh.cache')).forEach((k) => localStorage.removeItem(k)));
  await login(page, 'ramesh');
  await page.getByTestId('apk-banner').waitFor();
  assert.ok((await page.getByTestId('apk-banner').innerText()).includes(NAME));
  await page.locator('[data-testid=setup-later]').click({ timeout: 1500 }).catch(() => undefined);
  await page.getByTestId('apk-banner-update').click();
  await page.waitForURL(/\/settings/); await page.getByTestId('apk-progress').waitFor();
  assert.ok((await s.log()).some((x) => x.f === 'download' && x.url === 'https://drive.usercontent.google.com/download?id=1AbCdEfGhIjK_lmnop&export=download&confirm=t'));
  assert.match(await page.getByTestId('apk-progress').innerText(), /40%/);
  assert.match(await page.getByTestId('apk-screen').innerText(), /40%/); await page.waitForTimeout(700); await page.screenshot({ path: OUT + 'apk-screen.png' });
  await page.getByTestId('apk-screen-close').click(); assert.equal(await page.getByTestId('apk-screen').count(), 0);
  await page.screenshot({ path: OUT + 'apk-progress.png' });
  ok('app (waiter): "New app version" banner → Update downloads the APK (direct Drive link), progress shown');
  // Settings → Check for updates: a newer version is downloaded with that one tap; on the latest version nothing starts
  const downloads = async () => (await s.log()).filter((x) => x.f === 'download').length;
  await s.set('fake.update', { state: 'idle', progress: 0 }); await page.reload(); const n = await downloads();
  await page.getByTestId('apk-check').click(); await page.getByTestId('apk-progress').waitFor(); assert.equal(await downloads(), n + 1);
  await s.set('fake.update', { state: 'latest', progress: 100 }); await page.reload(); await page.getByTestId('apk-check').click(); await page.waitForTimeout(700);
  assert.equal(await downloads(), n + 1); assert.equal(await page.getByTestId('apk-update-now').count(), 0);
  ok('app: Settings → Check for updates: newer version downloads at once; latest version → says so');
  assert.deepEqual(s.errs, []); await s.ctx.close();
}
// ===== C. Android Chrome (no app): Bluetooth / RawBT exactly as before, no app extras =====
{
  const s = await session(UA_ANDROID, 'ramesh');
  const { page } = s;
  await page.addInitScript(() => { window.__opened = []; window.__srbhTestOpen = (u) => window.__opened.push(u); });
  const opened = () => page.evaluate(() => window.__opened);
  await page.goto(`${APP}/settings`); assert.equal(await page.getByTestId('set-setup').count(), 0); await page.goto(`${APP}/settings/printer`); await page.getByTestId('print-mode').waitFor();
  assert.equal(await page.getByTestId('print-mode-bt').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.getByTestId('app-setup').count(), 0); await page.goto(`${APP}/settings/update`); await page.getByTestId('app-update').waitFor(); assert.equal(await page.getByTestId('apk-update').count(), 0);
  await newOrder(page); await page.getByTestId('print-bt').click();
  await page.getByTestId('connect-printer-dialog').waitFor(); assert.equal((await opened()).length, 0);
  ok('Android Chrome + Bluetooth (default): Print asks to connect the Bluetooth printer (unchanged), no app-only parts');
  await page.getByTestId('connect-dismiss').click().catch(() => undefined);
  await page.goto(`${APP}/settings/printer`); await page.getByTestId('print-mode-rawbt').click();
  await page.getByTestId('rawbt-test').waitFor(); await page.getByTestId('rawbt-install').waitFor();
  await page.goto(`${APP}/orders`); await page.locator('a[href^="/orders/"]').first().click(); await page.getByTestId('print-bt').click();
  await page.getByTestId('print-result').waitFor(); assert.equal(await page.getByRole('dialog').count(), 0); const o = await opened(); assert.equal(o.length, 1);
  assert.ok(o[0].includes('scheme=rawbt;package=ru.a402d.rawbtprinter'));
  await page.getByTestId('print-result').waitFor(); assert.match(await page.getByTestId('print-result').innerText(), /Printed through RawBT/);
  ok('Android Chrome + RawBT chosen: Print → RawBT link, counted without a question (waiter)');
  await page.goto(`${APP}/settings/station`); await page.getByTestId('station-rawbt').waitFor(); await page.goto(`${APP}/settings/printer`);
  await page.getByTestId('print-mode-bt').click(); await page.getByTestId('rawbt-test').waitFor({ state: 'detached' });
  ok('Android Chrome: RawBT station note, switch back to Bluetooth works');
  assert.deepEqual(s.errs, []); await s.ctx.close();
}
// ===== D. Laptop: exactly as before =====
{
  const s = await session(undefined, 'owner', { w: 1280 });
  await s.page.goto(`${APP}/settings/update`); await s.page.getByTestId('app-update').waitFor(); await s.page.goto(`${APP}/settings`); await s.page.getByTestId('settings-list').waitFor(); assert.equal(await s.page.getByTestId('set-setup').count(), 0);
  await s.page.getByTestId('set-printer').click(); await s.page.getByTestId('printer-card').waitFor();
  assert.equal(await s.page.getByTestId('print-mode').count(), 0); assert.equal(await s.page.getByTestId('rawbt-test').count(), 0);
  await s.page.goto(`${APP}/settings/station`); await s.page.getByTestId('station-toggle').waitFor();
  ok('Laptop: Bluetooth printer card, service-worker App update and print station as before');
  assert.deepEqual(s.errs, []); await s.ctx.close();
}
await browser.close(); console.log('ALL OK');
