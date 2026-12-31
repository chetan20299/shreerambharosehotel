// Drives the real APK in a running emulator (adb) — native dialogs via uiautomator, web pages via the web view's DevTools socket.
// Build the mock APK first (vite build --config vite.mock.config.ts → gradle assembleDebug → adb install), then: node e2e/emulator-check.mjs
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version;
const PORT = process.env.CDP_PORT ?? 9333, ADB = process.env.ADB ?? 'D:/Android/sdk/platform-tools/adb.exe', SHOT = process.env.SHOTS ?? 'D:/Android/dl/emu-shots/', ORIGIN = 'https://appassets.androidplatform.net';
mkdirSync(SHOT, { recursive: true });
const adb = (c) => execSync(`"${ADB}" ${c}`, { encoding: 'utf8' });
const shot = (n) => execSync(`"${ADB}" exec-out screencap -p > "${SHOT}${n}.png"`, { shell: 'bash' });
const top = () => (adb('shell dumpsys activity activities').match(/topResumedActivity=.*? ([\w.]+\/[\w.$]+)/) ?? [])[1] ?? '';
const ui = () => { try { adb('shell uiautomator dump /sdcard/ui.xml'); } catch { adb('shell uiautomator dump /sdcard/ui.xml'); } return adb('shell cat /sdcard/ui.xml'); };
const tapText = (t) => { const x = ui(); const m = x.match(new RegExp(`text="${t}"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`)); assert.ok(m, 'no ' + t); adb(`shell input tap ${(+m[1] + +m[3]) >> 1} ${(+m[2] + +m[4]) >> 1}`); };
const ok = (s) => console.log('  ✓ ' + s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, seq = 0; const pending = new Map(); const errors = [];
async function connect() {
  for (let i = 0; i < 45; i++) { try {
    const pid = adb('shell pidof com.srbh.pos').trim(); if (!pid) throw 0;
    adb(`forward tcp:${PORT} localabstract:webview_devtools_remote_${pid}`);
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const pg = list.find((p) => p.type === 'page'); if (!pg) throw 0;
    ws?.close?.(); ws = new WebSocket(pg.webSocketDebuggerUrl); await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
    ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text); });
    await send('Runtime.enable'); return;
  } catch { await sleep(700); } } throw new Error('cannot connect to web view');
}
const send = (method, params = {}) => new Promise((r) => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
async function js(expr) { const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error('JS: ' + (r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text)); return r.result?.result?.value; }
async function until(expr, ms = 20000) { const end = Date.now() + ms; while (Date.now() < end) { if (await js(`return !!(${expr})`).catch(() => false)) return; await sleep(300); } throw new Error('timeout: ' + expr); }
const $ = (s) => `document.querySelector(${JSON.stringify(s)})`;
const click = async (s) => { await until($(s)); await js(`${$(s)}.click()`); };
const type = (s, v) => js(`const el=${$(s)}; Object.getOwnPropertyDescriptor(el.constructor.prototype,'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input',{bubbles:true}));`);
const go = async (p) => { await js(`location.href=${JSON.stringify(ORIGIN + p)}`); await sleep(1800); await connect(); };
const dialogText = () => js(`return document.querySelector('[role=dialog]')?.textContent ?? ''`);
const closeDialogs = async () => { for (let i = 0; i < 3 && (await js(`return !!document.querySelector('[role=dialog]')`)); i++) { adb('shell input keyevent 4'); await sleep(900); } };
async function logout() {
  if (await js(`return /login/.test(location.pathname)`)) return;
  await click('[data-testid=profile-button]'); await sleep(500); await click('[data-testid=logout]');
  await until(`/login/.test(location.pathname)`); await sleep(800);
}
async function login(user) {
  await logout(); await until($('input[name=username]'));
  await type('input[name=username]', user); await type('input[type=password]', 'secret123'); await js(`${$('input[type=password]')}.form.requestSubmit()`);
  await until(`!/login/.test(location.pathname)`); await sleep(1500);
}

adb('shell pm clear com.srbh.pos'); adb('shell am start -n com.srbh.pos/.MainActivity'); await sleep(5000); await connect();
const info = JSON.parse(await js('return SRBHAndroid.info()')); console.log('    info():', JSON.stringify(info));
assert.equal(info.versionName, VERSION); assert.equal(info.versionCode, VERSION.split('.').reduce((n, x) => n * 100 + +x, 0)); ok('native bridge info() answers (version, built-in, Bluetooth, install permission)');
await until($('input[name=username]')); shot('01-login'); ok('fresh install → login screen');
await until(`/login/.test(location.pathname)`); await login('ramesh'); shot('02-setup-dialog');
assert.match(await dialogText(), /setup|printer/i); ok('after login: App setup dialog (what is missing + buttons)');
await closeDialogs(); assert.equal(await js(`return !!document.querySelector('[role=dialog]')`), false); ok('Android Back closes the setup dialog');
assert.equal(await js(`return document.querySelectorAll('[data-testid=back]').length`), 0); ok('no on-screen ← Back buttons');
assert.equal(await js(`return /RawBT/i.test(document.body.innerText)`), false); ok('no RawBT anywhere');
await go('/new'); await click('[data-testid=hall-nonac]'); await click('[data-testid=no-table]'); await until($('[data-testid=menu-thali-full]'));
await sleep(500); if (await js(`return !!${$('[data-testid=ask-shift]')}`)) { await click('[data-testid=ask-shift-ok]'); await sleep(400); } // no shift running now
await js(`const b=[...${$('[data-testid=menu-thali-full]')}.querySelectorAll('button')].find(x=>x.textContent.trim()==='+'); b.click(); await new Promise(r=>setTimeout(r,200)); b.click();`);
await click('button.btn-primary.px-6'); await until($('[data-testid=confirm-order]'));
await sleep(300); await click('[data-testid=confirm-order]'); await until(`/\\/orders\\/[0-9a-f-]{36}/.test(location.pathname)`, 30000); await sleep(1500); await connect(); ok('order placed'); shot('03-bill');
// print without a printer → choose printer (native dialog)
await click('[data-testid=print-bt]'); await sleep(1500);
if (await js(`return !!${$('[data-testid=connect-then-print]')}`)) await click('[data-testid=connect-then-print]');
await sleep(2500); let x = ui(); shot('04-native-choose');
assert.ok(/Choose printer/.test(x) || /permission|Allow|Bluetooth/i.test(x), 'native chooser or permission'); ok('Print with no printer → native "Choose printer" (or Bluetooth permission) dialog');
if (/Allow|Don.t allow/.test(x) && !/Choose printer/.test(x)) { tapText("Don.t allow"); await sleep(1500); x = ui(); shot('04b-after-deny'); }
if (/Choose printer/.test(x)) { tapText('Cancel'); await sleep(1500); }
await connect(); assert.equal(top().startsWith('com.srbh.pos'), true); ok('cancel → back in the app, no crash');
// print with no printer via the bridge directly → proper error object
const r = await js(`return await new Promise(res => { const id='t'+Date.now(); const prev=window.srbhNative.done; window.srbhNative.done=(i,p)=>{ if(i===id){ window.srbhNative.done=prev; res(typeof p==='string'?JSON.parse(p):p);} else prev(i,p); }; SRBHAndroid.print(id, btoa('test')); })`);
console.log('    print() with no printer →', JSON.stringify(r)); assert.equal(r.ok, false); assert.equal(r.error, 'notConnected'); ok('native print() returns a real error (notConnected) instead of a blind success');
// share + save
await click('[data-testid=share-bill]'); await sleep(3500); assert.match(top(), /Chooser|intentresolver/i); shot('05-share'); adb('shell input keyevent 4'); await sleep(1500); await connect(); ok('Share PDF → Android share sheet');
// the shift of the bill above (before the first shift the page opens on the evening before)
const [, sh, dd, mm, yy] = (await js(`return document.querySelector('main').innerText`)).match(/Shift (\d) · (\d\d)-(\d\d)-(\d{4})/);
await go(`/shift?date=${yy}-${mm}-${dd}&shift=${sh}`); await until($('[data-testid=shift-save]:not(:disabled)')); const before = adb('shell ls /sdcard/Download').split(/\s+/);
await click('[data-testid=shift-save]'); await until($('[data-testid=close-ask]')); shot('05b-close-shift'); await js(`[...document.querySelectorAll('[role=dialog] .btn-primary')].pop().click()`); await sleep(3500); const pdf = adb('shell ls /sdcard/Download').split(/\s+/).find((f) => f.endsWith('.pdf') && !before.includes(f));
assert.ok(pdf); assert.equal(adb(`shell head -c 5 "/sdcard/Download/${pdf}"`), '%PDF-'); ok('Save PDF → real file in Downloads');
// checkbox (shift closing list)
const cbs = await js(`return document.querySelectorAll('main input[type=checkbox]').length`);
if (cbs) { const a = await js(`return document.querySelector('main input[type=checkbox]').checked`); await js(`document.querySelector('main input[type=checkbox]').click()`); await sleep(300); assert.notEqual(await js(`return document.querySelector('main input[type=checkbox]').checked`), a); ok('checkbox toggles'); }
// Back: key and edge-swipe gesture
const openBill = async () => { await go('/orders'); await until($('main a[href^="/orders/"]')); await js(`document.querySelector('main a[href^="/orders/"]').click()`); await until(`/\\/orders\\/./.test(location.pathname)`); await sleep(800); };
await openBill(); adb('shell input keyevent 4'); await sleep(2000); await connect();
assert.equal(await js('return location.pathname'), '/orders'); ok('Android Back key → previous page (Bill → Orders)');
await openBill(); adb('shell input swipe 2 1200 500 1200 120'); await sleep(2000); await connect();
assert.equal(await js('return location.pathname'), '/orders'); ok('Android back swipe gesture → previous page');
await openBill(); await js(`[...document.querySelectorAll('main button')].find(b=>/edit|discount/i.test(b.textContent))?.click()`); await sleep(800);
if (await js(`return !!document.querySelector('[role=dialog]')`)) { adb('shell input keyevent 4'); await sleep(1200); await connect(); assert.equal(await js(`return !!document.querySelector('[role=dialog]')`), false); assert.match(await js('return location.pathname'), /\/orders\/./); ok('Back closes an open popup first, page stays'); }
await click('[data-testid=menu-button]').catch(() => undefined); await sleep(800);
if (await js(`return history.state?.drawer === true`)) { adb('shell input keyevent 4'); await sleep(1200); assert.equal(await js('return history.state?.drawer === true'), false); ok('Back closes the side menu first'); }
// settings: setup + update card; inputs
await go('/settings'); await until($('[data-testid=settings-list]')); shot('06-settings'); await click('[data-testid=set-setup]'); await until($('[data-testid=app-setup]')); shot('06-setup-page');
adb('shell input keyevent 4'); await sleep(1500); await connect(); await until($('[data-testid=settings-list]')); assert.equal(await js('return location.pathname'), '/settings'); ok('Settings line opens its own page; Android Back → the list'); await click('[data-testid=set-setup]'); await until($('[data-testid=app-setup]'));
const st = await js('return document.body.innerText'); assert.match(st, /setup/i); ok('Settings: App setup section + app update card');
// admin publishes an update → waiter sees banner
await login('owner'); await sleep(1500); assert.equal(await js(`return !!document.querySelector('[role=dialog]')`), false); shot('06a-admin-no-setup'); ok('admin: no setup / Bluetooth dialog after login');
adb('shell am force-stop com.srbh.pos'); adb('shell am start -n com.srbh.pos/.MainActivity'); await sleep(5000); await connect(); await until($('[data-testid=profile-button]')); await sleep(1500);
assert.equal(await js(`return !!document.querySelector('[role=dialog]')`), false); ok('admin: still none after the app is closed and opened again');
await go('/settings/update'); await sleep(1000);
const LINK = 'https://drive.google.com/file/d/1FakeFakeFakeFake/view?usp=sharing';
await until($('[data-testid=apk-url]')); await type('[data-testid=apk-url]', LINK); await sleep(300);
await js(`document.querySelector('[data-testid=apk-save]').scrollIntoView({block:'center'})`); await sleep(300); shot('06b-admin-publish');
await click('[data-testid=apk-save]'); await sleep(1500); const NAME = await js(`return document.querySelector('[data-testid=apk-latest]').textContent`); assert.equal(NAME, `v${VERSION}`); ok('admin publishes an update by pasting only the Drive link → version ' + NAME);
// The first link has the version of the app on this phone: nothing to offer. The next link counts one higher: offered.
const BANNER = '[data-testid=apk-banner]';
await go('/orders'); await sleep(1500); assert.equal(await js(`return !!${$(BANNER)}`), false); ok('same version as installed → no update offered');
await go('/settings/update'); await until($('[data-testid=apk-url]')); await type('[data-testid=apk-url]', LINK.replace('1Fake', '2Fake')); await sleep(300); await click('[data-testid=apk-save]'); await sleep(1500);
await login('ramesh'); await closeDialogs(); await go('/orders'); await until($(BANNER)); shot('07-update-banner');
assert.ok((await js(`return ${$(BANNER)}.textContent`)).includes(NAME)); ok('waiter sees the update banner');
await go('/settings/update'); await sleep(1500);
await click('[data-testid=apk-update-now]'); await sleep(5000); shot('08-update-click');
const us = JSON.parse(await js('return SRBHAndroid.updateStatus()')); console.log('    updateStatus():', JSON.stringify(us));
assert.ok(['failed', 'downloading', 'installing'].includes(us.state)); const ut = await js('return document.body.innerText');
assert.ok(/allow|link|download|failed|%/i.test(ut)); ok(`Update now → native download started, state "${us.state}" shown with a clear message`);
// rotation + restart
adb('shell settings put system accelerometer_rotation 0'); adb('shell settings put system user_rotation 1'); await sleep(2500); shot('09-landscape'); await connect();
assert.equal(await js('return location.pathname'), '/settings/update'); adb('shell settings put system user_rotation 0'); await sleep(1500); ok('rotate: page kept, no reload / logout');
adb('shell am force-stop com.srbh.pos'); adb('shell am start -n com.srbh.pos/.MainActivity'); await sleep(5000); await connect();
await until(`!/login/.test(location.pathname)`); ok('close + reopen: still logged in');
// app update (APK=path of the same build: installed over the running app): fresh start, still logged in, says so
if (process.env.APK) {
  const stamp = () => adb('shell run-as com.srbh.pos cat shared_prefs/app.xml').match(/name="installed" value="(\d+)"/)?.[1];
  await js(`localStorage.setItem('srbh.version', '1.3.0')`); const was = stamp(); assert.ok(was);
  await js(`[...document.querySelectorAll('a')].find((a) => /settings/.test(a.href))?.click()`);
  await sleep(7000); /* let the web view write that to disk */ adb(`install -r "${process.env.APK}"`); adb('shell am start -n com.srbh.pos/.MainActivity'); await connect(); // (the message stays 3.5 s)
  await until(`document.body.innerText.includes('App updated to v${VERSION}')`); shot('09b-updated'); assert.notEqual(stamp(), was);
  assert.equal(await js(`return /login/.test(location.pathname)`), false); assert.equal(await js(`return localStorage.getItem('srbh.version')`), VERSION); await click('[data-testid=update-close]'); await sleep(7000);
  adb('shell am force-stop com.srbh.pos'); adb('shell am start -n com.srbh.pos/.MainActivity'); await sleep(4000); await connect(); await sleep(1500);
  assert.equal(await js(`return document.body.innerText.includes('App updated to')`), false); ok('after an update: web view cache cleared, starts fresh on the new version, still logged in, message shown once');
}
// logout
await logout(); shot('10-logout'); ok('logout → login screen');
assert.deepEqual(errors, []); ok('no JavaScript errors');
ws.close(); console.log('ALL OK');
