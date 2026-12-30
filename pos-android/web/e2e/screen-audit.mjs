// Screen audit: every screen, dialog and mode at 9 device sizes (+ Gujarati/Hindi), against the mock backend.
//   1) npx vite --config vite.mock.config.ts --port 5179     2) node e2e/screen-audit.mjs [sizeFilter]
// Checks each screen for: page wider than the screen, elements sticking out, cut-off text in controls,
// controls hidden under fixed bars (cannot be tapped), tap targets too small on touch screens, tiny text.
// Screenshots + report: docs/screens/audit-v2/
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';

const BASE = process.env.AUDIT_URL ?? 'http://localhost:5179';
const OUT = process.env.AUDIT_OUT ?? '../docs/screens/audit-v2';
const UA = process.env.AUDIT_UA; // e.g. the Android app's web view (… SRBHPOS/1.0.0)
const SIZES = [
  { name: '01-phone-320', width: 320, height: 640, touch: true },
  { name: '02-phone-360', width: 360, height: 780, touch: true },
  { name: '03-phone-390', width: 390, height: 844, touch: true },
  { name: '04-phone-412', width: 412, height: 915, touch: true },
  { name: '05-tablet-768', width: 768, height: 1024, touch: true },
  { name: '06-tablet-1024', width: 1024, height: 768, touch: true },
  { name: '07-laptop-1280', width: 1280, height: 800, touch: false },
  { name: '08-laptop-1440', width: 1440, height: 900, touch: false },
  { name: '09-desktop-1920', width: 1920, height: 1080, touch: false },
].filter((s) => !process.argv[2] || s.name.includes(process.argv[2]));

/** Runs in the page. Returns a list of problems. */
function inspect(touch) {
  const W = document.documentElement.clientWidth, H = innerHeight;
  const out = [];
  const name = (el) => `${el.tagName.toLowerCase()}${el.dataset.testid ? `[${el.dataset.testid}]` : ''} "${(el.getAttribute('aria-label') || el.textContent || el.value || '').trim().replace(/\s+/g, ' ').slice(0, 40)}"`;
  const clippedByAncestor = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if (s.overflowX !== 'visible' || s.overflowY !== 'visible') return true; } return false; };
  const visible = (el) => { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05 && !el.closest('details:not([open]) > :not(summary)'); };
  if (document.documentElement.scrollWidth > W + 1) out.push(`PAGE-WIDER: scrollWidth ${document.documentElement.scrollWidth} > ${W}`);
  for (const el of document.querySelectorAll('body *')) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    if ((r.right > W + 1 || r.left < -1) && !clippedByAncestor(el) && getComputedStyle(el).position !== 'fixed') out.push(`STICKS-OUT: ${name(el)} [${Math.round(r.left)}→${Math.round(r.right)} of ${W}]`);
  }
  // Bottom reach: scrolled to the very end, the last thing on the screen must sit fully above the bottom bar(s).
  {
    const bar = [...document.querySelectorAll('[data-testid=bottom-nav], .fixed.bottom-0, [class*="bottom-[var(--bottom-bar)]"]')]
      .filter((e) => visible(e) && getComputedStyle(e).position === 'fixed' && !e.closest('[role=dialog]'));
    const top = Math.min(H, ...bar.map((e) => e.getBoundingClientRect().top));
    const main = document.querySelector('main');
    if (main && !document.querySelector('[role=dialog]')) {
      const saved = scrollY; scrollTo(0, document.documentElement.scrollHeight);
      const inScrollBox = (e) => { for (let p = e.parentElement; p && p !== main; p = p.parentElement) { const s = getComputedStyle(p); if (/auto|scroll/.test(s.overflowY) && p.scrollHeight > p.clientHeight + 1) return true; } return false; };
      const last = [...main.querySelectorAll('*')].filter((e) => visible(e) && !e.children.length && getComputedStyle(e).position !== 'fixed' && !e.closest('.fixed') && !inScrollBox(e)).pop();
      if (last && last.getBoundingClientRect().bottom > top + 1) out.push(`BOTTOM-HIDDEN: ${name(last)} ends at ${Math.round(last.getBoundingClientRect().bottom)} but bars start at ${Math.round(top)}`);
      scrollTo(0, saved);
    }
  }
  // Boxes that need sideways scrolling to show everything (chip rows and the floor plan are meant to; tables usually not).
  for (const el of document.querySelectorAll('body *')) {
    if (!visible(el) || el.closest('[role=tablist], [data-testid=floor-plan], [data-testid=layout-toolbar], .sr-only')) continue;
    const ox = getComputedStyle(el).overflowX;
    if ((ox === 'auto' || ox === 'scroll' || ox === 'hidden') && el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 40)
      out.push(`H-SCROLL: ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} "${(el.textContent || '').trim().slice(0, 30)}" (${el.scrollWidth} > ${el.clientWidth})`);
  }
  const controls = [...document.querySelectorAll('button, a[href], input:not([type=checkbox]):not([type=radio]), select, [role=tab], [role=radio], label.card')].filter(visible);
  for (const el of controls) {
    const s = getComputedStyle(el);
    const intended = /truncate|line-clamp|text-ellipsis/.test(el.className) || el.closest('.truncate, .line-clamp-1') || /^fixture-(wall|door|window)$/.test(el.dataset.testid ?? ''); // wall lines reach into the gaps on purpose
    if (!intended && el.tagName !== 'INPUT' && el.tagName !== 'SELECT' && el.scrollWidth > el.clientWidth + 2 && s.overflowX !== 'auto' && s.overflowX !== 'scroll')
      out.push(`TEXT-CUT: ${name(el)} (${el.scrollWidth} > ${el.clientWidth})`);
    for (const c of el.querySelectorAll('span, div')) {
      if (!visible(c) || /truncate|line-clamp|sr-only/.test(c.className) || c.closest('.truncate, .line-clamp-1')) continue;
      if (c.scrollWidth > c.clientWidth + 2 && getComputedStyle(c).overflowX === 'hidden') out.push(`TEXT-CUT: inside ${name(el)} "${c.textContent.trim().slice(0, 30)}"`);
    }
    const r = el.getBoundingClientRect();
    if (touch && (r.height < 32 || r.width < 32) && !el.closest('[data-testid=floor-plan]') && el.tagName !== 'A') out.push(`SMALL-TAP: ${name(el)} ${Math.round(r.width)}×${Math.round(r.height)}`);
  }
  for (const el of document.querySelectorAll('body *')) {
    if (!el.childNodes.length || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    if (!visible(el)) continue;
    const fs = parseFloat(getComputedStyle(el).fontSize);
    if (fs < 10 && !el.closest('#print-area, [data-testid=slip-preview], svg')) out.push(`TINY-TEXT ${fs}px: ${name(el)}`);
  }
  return [...new Set(out)];
}

/** Every control must be reachable: scroll it into view, then the topmost element at its centre must be itself. */
async function covered(page) {
  return page.evaluate(async () => {
    const bad = [];
    // With a dialog open, only the dialog must be usable (the page behind it is meant to be covered).
    const dialogs = document.querySelectorAll('[role=dialog]');
    if (dialogs.length) dialogs[dialogs.length - 1].setAttribute('data-audit-top', '');
    const scope = dialogs.length ? '[data-audit-top]' : 'main';
    const ctrls = [...document.querySelectorAll(`${scope} button, ${scope} a[href], ${scope} input, ${scope} select`)]
      .filter((el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && !el.disabled && !el.closest('[aria-hidden=true]') && !el.closest('[data-testid=floor-plan]') && !el.closest('details:not([open]) > :not(summary)'); }).slice(0, 160);
    for (const el of ctrls) {
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      await new Promise((r) => requestAnimationFrame(() => r()));
      const r = el.getBoundingClientRect();
      const cx = Math.min(Math.max(r.left + r.width / 2, 1), innerWidth - 1), cy = Math.min(Math.max(r.top + r.height / 2, 1), innerHeight - 1);
      const hit = document.elementFromPoint(cx, cy);
      if (hit && hit !== el && !el.contains(hit) && !hit.contains(el) && !(el.labels && [...el.labels].some((l) => l.contains(hit)))) {
        bad.push(`COVERED: ${el.tagName.toLowerCase()}${el.dataset.testid ? `[${el.dataset.testid}]` : ''} "${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30)}" under ${hit.tagName.toLowerCase()}.${String(hit.className).slice(0, 50)}`);
      }
    }
    scrollTo(0, 0);
    return bad;
  });
}

const report = {};
const browser = await chromium.launch({ channel: process.env.AUDIT_CHANNEL ?? 'msedge' }); // installed Edge = Chromium engine, same as Android Chrome
for (const size of SIZES) {
  const ctx = await browser.newContext({ viewport: { width: size.width, height: size.height }, isMobile: size.touch && size.width < 900, hasTouch: size.touch, deviceScaleFactor: 1, ...(UA ? { userAgent: UA } : {}) });
  if (UA) await ctx.addInitScript(() => { window.__srbhTestOpen = () => undefined; delete Navigator.prototype.bluetooth; delete window.showDirectoryPicker; window.SRBHAndroid = { saveFile: () => 'saved', shareFile: () => 'shared' }; });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`JS-ERROR: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(`CONSOLE: ${m.text().slice(0, 160)}`); });
  mkdirSync(`${OUT}/${size.name}`, { recursive: true });
  const res = (report[size.name] = {});
  const settle = async () => { await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(350); };
  const shot = async (name, opts = {}) => {
    await settle();
    await page.screenshot({ path: `${OUT}/${size.name}/${name}.png`, fullPage: !opts.viewportOnly }); // before checks scroll anything
    const issues = await page.evaluate(inspect, size.touch);
    if (!opts.noCover) issues.push(...(await covered(page)));
    issues.push(...errors.splice(0));
    res[name] = issues;
    console.log(`${size.name} ${name}: ${issues.length ? issues.length + ' issue(s)' : 'ok'}`);
    writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  };
  const go = async (path, name, opts) => { await page.goto(BASE + path); await page.waitForLoadState('networkidle'); if (name) await shot(name, opts); };
  const tap = async (sel) => { await page.locator(sel).first().click(); await settle(); };
  const close = async () => { await page.keyboard.press('Escape'); await settle(); };
  const login = async (user, lang = 'en') => {
    await page.goto(BASE + '/login');
    await page.evaluate(([u, l]) => { localStorage.clear(); localStorage.setItem('srbh.lang', l); localStorage.setItem('mock.lang', l); }, [user, lang]);
    await page.goto(BASE + '/login'); await page.waitForLoadState('networkidle');
    if (lang !== 'en') await page.evaluate((l) => { const db = JSON.parse(localStorage.getItem('mock.db') ?? 'null'); if (db) { db.users.forEach((u) => { u.language = l; }); localStorage.setItem('mock.db', JSON.stringify(db)); } }, lang);
    await page.fill('input[name=username]', user); await page.fill('input[type=password]', 'secret123');
    await page.locator('form button.btn-primary').click(); await page.waitForURL(/dashboard|new/); await settle();
    if (lang !== 'en') { // apply the user's language (mock db created at login)
      await page.evaluate((l) => { const db = JSON.parse(localStorage.getItem('mock.db')); db.users.forEach((u) => { u.language = l; }); localStorage.setItem('mock.db', JSON.stringify(db)); }, lang);
      await page.reload(); await page.waitForLoadState('networkidle'); await settle();
    }
  };

  // ---------- login ----------
  await page.goto(BASE + '/login'); await page.evaluate(() => localStorage.clear());
  await go('/login', 'a01-login');

  // ---------- admin ----------
  await login('owner');
  await shot('a02-dashboard');
  await page.getByRole('button', { name: 'This month' }).click(); await shot('a03-dashboard-month');
  await go('/new', 'a04-new-hall');
  await go('/new?hall=ac', 'a06-floor-ac');
  await tap('[data-testid="table-T5"]'); await shot('a07-busy-table-modal'); await close();
  await tap('[data-testid=rotate-layout]'); await shot('a06r-floor-rotated-90'); await tap('[data-testid=rotate-layout]'); await tap('[data-testid=rotate-layout]'); await tap('[data-testid=rotate-layout]');
  await tap('[data-testid=edit-layout]'); await shot('a08-layout-edit', { noCover: true });
  await tap('[data-testid=wall-around]'); await shot('a08b-layout-walls', { noCover: true });
  await tap('[data-testid=tool-table-6]'); await page.locator('[data-testid=empty-cell]').nth(3).click(); await settle(); await shot('a09-layout-placed-table', { noCover: true });
  await tap('[data-testid=tool-custom]'); await page.locator('[data-testid=empty-cell]').nth(3).click(); await settle(); await shot('a10-layout-custom-name'); await close();
  await tap('[data-testid=tool-select]');
  await page.locator('[data-testid="table-T1"]').click(); await settle(); await shot('a11-layout-selected', { noCover: true });
  await tap('[data-testid=edit-selected]'); await shot('a11b-layout-table-form'); await close();
  await page.getByRole('button', { name: 'Done' }).last().click(); await settle();
  await go('/new?hall=nonac', 'a12-floor-nonac');
  await go('/new?hall=ac&table=tA3', 'a13-menu-empty');
  await page.locator('[data-testid=menu-thali-full] button[aria-label="+"]').click();
  await page.fill('[data-testid=qty-thali-small]', '12');
  await page.locator('[data-testid=menu-water-bottle] button[aria-label="+"]').click();
  await shot('a14-menu-cart');
  await tap('[data-testid=menu-extra]'); await page.fill('[data-testid=extra-amount]', '25'); await shot('a15-extra-modal'); await page.getByRole('button', { name: 'Add', exact: true }).click(); await settle();
  await page.getByRole('button', { name: /Review order/ }).click(); await shot('a16-review-modal');
  await tap('[data-testid=confirm-order]'); await page.waitForURL(/\/orders\//); await page.waitForLoadState('networkidle');
  await shot('a17-bill');
  await tap('[data-testid=pay-cash]'); await shot('a18-bill-paid-cash');
  await tap('[data-testid=bill-edit]'); await shot('a19-edit-bill-modal');
  await page.fill('[data-testid=edit-discount]', '50'); await tap('[data-testid=edit-save]'); await shot('a20-bill-discount');
  await tap('[data-testid=guest-toggle]'); await page.fill('[data-testid=guest-name-input]', 'Sharma ji (owner friend)'); await shot('a21-guest-name'); await tap('[data-testid=guest-save]'); await shot('a22-bill-guest');
  await go('/orders', 'a23-orders');
  await go('/reports', 'a24-reports');
  await page.getByRole('button', { name: 'This year' }).click(); await settle();
  await tap('[data-testid=preview-pdf]'); await page.waitForSelector('[data-testid=report-preview]'); await shot('a25-report-preview'); await close();
  await go('/shift', 'a26-shift');
  await tap('[data-testid=opening-cash-edit]'); await shot('a26o-opening-cash-modal'); await close();
  await page.locator('[data-testid^=close-bill-]').first().click(); await shot('a26a-shift-payments');
  await tap('[data-testid=shift-preview]'); await page.waitForSelector('[data-testid=report-preview]'); await shot('a26b-shift-pdf-preview'); await close();
  await tap('[data-testid=shift-2]'); await shot('a27-shift-2');
  await go('/expenses', 'a28-expenses');
  await go('/menu', 'a30-menu-admin');
  await page.getByRole('button', { name: /Add item/ }).first().click(); await settle(); await shot('a31-menu-item-form'); await close();
  await go('/users', 'a32-users');
  await tap('[data-testid=add-user]'); await shot('a33-user-form'); await close();
  await go('/history', 'a34-history');
  await tap('[data-testid=history-years]'); await shot('a34b-history-years');
  await go('/settings', 'a35-settings');
  for (const id of ['hotel', 'shifts', 'limits', 'printer', 'station', 'text', 'report', 'update', 'data']) await go(`/settings/${id}`, `a35-${id}`);
  await go('/cash', 'a35b-cash-book');
  await tap('[data-testid=profile-button]'); await shot('a36-profile-menu', { viewportOnly: true, noCover: true }); await close();
  if (size.width < 768) { await tap('[data-testid=menu-button]'); await shot('a37-drawer', { viewportOnly: true, noCover: true }); await close(); }
  await page.evaluate(() => window.__srbhUpdateReady()); await shot('a38-update-banner', { viewportOnly: true, noCover: true });
  await go('/settings/update'); await page.evaluate(() => window.__srbhUpdateReady()); await page.locator('[data-testid=app-update]').scrollIntoViewIfNeeded(); await shot('a39-settings-update-ready');

  // ---------- waiter ----------
  await login('ramesh');
  await shot('w01-new-hall');
  await go('/new?hall=nonac', 'w02-floor');
  await go('/new?hall=nonac&table=none', 'w03-menu-no-table');
  await go('/orders', 'w04-orders');
  await page.locator('main a[href^="/orders/"]').first().click(); await page.waitForLoadState('networkidle'); await shot('w05-bill-printed-locked');
  await page.goto(BASE + '/reports'); await page.waitForURL(/\/new/); // waiters: no Export Reports
  await go('/shift', 'w07-shift');
  await go('/expenses', 'w08-expenses');
  await go('/settings', 'w09-account');

  // ---------- Gujarati & Hindi (longer words) on phones and tablet ----------
  if (['01-phone-320', '02-phone-360', '05-tablet-768', '07-laptop-1280'].includes(size.name)) {
    for (const lang of ['gu', 'hi']) {
      await login('owner', lang);
      await shot(`${lang}01-dashboard`);
      await go('/new', `${lang}02-new-hall`);
      await go('/new?hall=ac', `${lang}03-floor`);
      await go('/new?hall=ac&table=tA4', `${lang}04-menu`);
      await go('/orders', `${lang}05-orders`);
      await page.locator('main a[href^="/orders/"]').first().click(); await page.waitForLoadState('networkidle'); await shot(`${lang}06-bill`);
      await go('/reports', `${lang}07-reports`);
      await go('/shift', `${lang}08-shift`);
      await go('/settings', `${lang}09-settings`);
    }
  }
  await ctx.close();
}
await browser.close();
writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
const flat = Object.entries(report).flatMap(([s, screens]) => Object.entries(screens).flatMap(([n, issues]) => issues.map((i) => `${s} ${n}: ${i}`)));
console.log(`\n${flat.length} issue(s)`);
const byKind = {};
for (const l of flat) { const k = l.split(': ')[1]?.split(':')[0]; byKind[k] = (byKind[k] ?? 0) + 1; }
console.log(byKind);
