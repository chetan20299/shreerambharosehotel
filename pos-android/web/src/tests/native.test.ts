import { describe, it, expect, vi, beforeEach } from 'vitest';
import { checkApkUpdate, directDownload, isNewer } from '../utils/apkUpdate';

type Done = (id: string, p: unknown) => void;
/** Fake Android app bridge: records calls; async answers come back through window.srbhNative.done like the real app. */
function fakeBridge(answer: Record<string, unknown> = {}) {
  const calls: unknown[][] = [];
  let selected: unknown = null;
  const reply = (m: string, id: string) => setTimeout(() => (window as unknown as { srbhNative: { done: Done } }).srbhNative.done(id, JSON.stringify(answer[m])), 5);
  const b = {
    info: () => JSON.stringify({ versionCode: 1, versionName: '1.0', builtin: true, bluetooth: 'ok', canInstall: true }),
    printers: () => '[]', selected: () => JSON.stringify(selected),
    choosePrinter: (id: string) => { calls.push(['choosePrinter']); const a = answer.choosePrinter as { ok: boolean; printer?: unknown }; if (a?.ok) selected = a.printer; reply('choosePrinter', id); },
    forgetPrinter: () => { calls.push(['forgetPrinter']); selected = null; },
    print: (id: string, b64: string) => { calls.push(['print', b64]); reply('print', id); },
    requestBluetooth: (id: string) => reply('requestBluetooth', id),
    openAppSettings: vi.fn(), openInstallSettings: vi.fn(), downloadUpdate: vi.fn(), updateStatus: () => '{"state":"idle","progress":0}',
    saveFile: vi.fn(), shareFile: vi.fn(),
  };
  return { b, calls, select: (p: unknown) => { selected = p; } };
}
const LINES = [{ text: 'Gujarati Thali' }];

async function load(answer: Record<string, unknown>, chosen: unknown = null) {
  vi.resetModules();
  Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (Linux; Android 13; wv) Chrome/131 Mobile SRBHPOS/2.0', configurable: true });
  const f = fakeBridge(answer);
  f.select(chosen);
  (window as unknown as { SRBHAndroid: unknown }).SRBHAndroid = f.b;
  return { ...f, ...(await import('../printing/printer')) };
}

describe('Android app printing through the native bridge', () => {
  beforeEach(() => localStorage.clear());

  it('no printer chosen → disconnected (never unsupported); choose → connected with the name', async () => {
    const m = await load({ choosePrinter: { ok: true, printer: { id: 'b', name: 'Built-in printer', kind: 'builtin' } } });
    expect(m.getPrinterState().status).toBe('disconnected');
    await m.connectPrinter();
    expect(m.getPrinterState()).toMatchObject({ status: 'connected', name: 'Built-in printer', kind: 'builtin' });
  });
  it('cancel in the chooser → PrinterError cancelled, no error shown', async () => {
    const m = await load({ choosePrinter: { ok: false, error: 'cancelled' } });
    await expect(m.connectPrinter()).rejects.toMatchObject({ code: 'cancelled' });
    expect(m.getPrinterState()).toMatchObject({ status: 'disconnected', error: null });
  });
  it('print sends the ESC/POS slip as base64 and resolves on ok', async () => {
    const m = await load({ print: { ok: true } }, { id: 'b', name: 'Built-in printer', kind: 'builtin' });
    expect(m.getPrinterState().status).toBe('connected');
    const p = m.printLines(LINES);
    expect(m.getPrinterState().status).toBe('printing');
    await expect(p).resolves.toMatchObject({ acknowledged: true });
    const bytes = atob(m.calls.find((c) => c[0] === 'print')![1] as string);
    expect(bytes.startsWith('\x1b@')).toBe(true);
    expect(bytes).toContain('Gujarati Thali');
    expect(m.getPrinterState().status).toBe('connected');
  });
  it.each(['paperOut', 'coverOpen', 'overheat', 'lost', 'timeout', 'btOff', 'busy'])('native error %s → PrinterError with the same code', async (code) => {
    const m = await load({ print: { ok: false, error: code, detail: 'x' } }, { id: 'p', name: 'BT-58', kind: 'bt' });
    await expect(m.printLines(LINES)).rejects.toMatchObject({ code });
    expect(m.getPrinterState()).toMatchObject({ status: 'connected', error: code });
  });
  it('unknown native error → unknown; no printer chosen → notConnected without calling print', async () => {
    let m = await load({ print: { ok: false, error: 'weird' } }, { id: 'p', name: 'BT-58', kind: 'bt' });
    await expect(m.printLines(LINES)).rejects.toMatchObject({ code: 'unknown' });
    m = await load({ print: { ok: true } });
    await expect(m.printLines(LINES)).rejects.toMatchObject({ code: 'notConnected' });
    expect(m.calls.some((c) => c[0] === 'print')).toBe(false);
  });
  it('forget → bridge forgetPrinter, disconnected', async () => {
    const m = await load({}, { id: 'p', name: 'BT-58', kind: 'bt' });
    m.disconnectPrinter();
    expect(m.calls).toContainEqual(['forgetPrinter']);
    expect(m.getPrinterState()).toMatchObject({ status: 'disconnected', name: null });
  });
});

describe('APK update', () => {
  it('newer only when the published version code is higher', () => {
    const u = { versionCode: 2, versionName: '1.1', url: 'https://x', notes: '' };
    expect(isNewer(u, 1)).toBe(true);
    expect(isNewer(u, 2)).toBe(false);
    expect(isNewer(null, 1)).toBe(false);
    expect(isNewer(u, undefined)).toBe(false);
  });
  it('publish form is validated', () => {
    expect(checkApkUpdate({ versionCode: 3, versionName: '1.2', url: 'https://drive.google.com/file/d/abc', notes: '' })).toMatchObject({ versionCode: 3 });
    expect(typeof checkApkUpdate({ versionCode: 1.5, versionName: '1', url: 'https://a.b' })).toBe('string');
    expect(typeof checkApkUpdate({ versionCode: 0, versionName: '1', url: 'https://a.b' })).toBe('string');
    expect(typeof checkApkUpdate({ versionCode: 2, versionName: 'x'.repeat(21), url: 'https://a.b' })).toBe('string');
    expect(typeof checkApkUpdate({ versionCode: 2, versionName: '1', url: 'http://a.b' })).toBe('string');
    expect(typeof checkApkUpdate({ versionCode: 2, versionName: '1', url: 'https://a.b', notes: 'n'.repeat(201) })).toBe('string');
  });
  it('Google Drive share link → direct download', () => {
    expect(directDownload('https://drive.google.com/file/d/1AbCdEfGhIjK_lm/view?usp=sharing')).toBe('https://drive.usercontent.google.com/download?id=1AbCdEfGhIjK_lm&export=download&confirm=t');
    expect(directDownload('https://example.com/app.apk')).toBe('https://example.com/app.apk');
  });
});
