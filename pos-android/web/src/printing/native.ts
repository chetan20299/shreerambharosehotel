/**
 * Native bridge of the SRBH POS Android app (window.SRBHAndroid). Sync methods answer JSON strings; slow ones
 * (choose printer, print, Bluetooth permission) answer later through window.srbhNative.done(reqId, payload).
 * Outside the app (or in an old app without these methods) nativeBridge() is undefined.
 */
/** Running inside the SRBH POS Android app (its WebView adds "SRBHPOS" to the user agent). */
export const inPosApp = () => typeof navigator !== 'undefined' && /\bSRBHPOS\b/.test(navigator.userAgent);

export type NativePrinter = { id: string; name: string; kind: 'builtin' | 'bt' };
export type NativeInfo = { versionCode: number; versionName: string; builtin: boolean; bluetooth: 'ok' | 'off' | 'noPermission' | 'none'; canInstall: boolean };
export type UpdateStatus = { state: 'idle' | 'downloading' | 'installing' | 'latest' | 'failed'; progress: number; error?: string };
export type PrintResult = { ok: true } | { ok: false; error: string; detail?: string };
export type ChooseResult = { ok: true; printer: NativePrinter } | { ok: false; error: 'cancelled' | 'denied' | 'btOff' | 'none' | string };
export type BluetoothResult = { ok: boolean; permanent: boolean };

interface Bridge {
  info(): string; printers(): string; selected(): string;
  choosePrinter(id: string): void; forgetPrinter(): void; print(id: string, b64: string): void; requestBluetooth(id: string): void;
  openAppSettings(): void; openInstallSettings(): void; downloadUpdate(url: string): void; installUpdate(): void; updateStatus(): string;
}

export const nativeBridge = (): Bridge | undefined => {
  const b = (globalThis as { SRBHAndroid?: Partial<Bridge> }).SRBHAndroid;
  return inPosApp() && typeof b?.print === 'function' ? (b as Bridge) : undefined;
};

const parse = <T,>(s: unknown): T | null => {
  if (typeof s !== 'string') return (s ?? null) as T | null;
  try { return JSON.parse(s) as T; } catch { return null; }
};
const sync = <T,>(fn: (b: Bridge) => string): T | null => { const b = nativeBridge(); try { return b ? parse<T>(fn(b)) : null; } catch { return null; } };
export const nativeInfo = () => sync<NativeInfo>((b) => b.info());
export const nativeSelected = () => sync<NativePrinter>((b) => b.selected());
export const nativeUpdateStatus = () => sync<UpdateStatus>((b) => b.updateStatus());

const waiting = new Map<string, (p: unknown) => void>();
let seq = 0;
if (typeof window !== 'undefined') {
  const w = window as unknown as { srbhNative?: { done?: (id: string, p: unknown) => void } };
  w.srbhNative = { ...w.srbhNative, done: (id, p) => { const r = waiting.get(id); waiting.delete(id); r?.(parse(p)); } };
}

/** Async bridge call. Never hangs: no answer in time → { ok: false, error: 'timeout' }. */
export function call<T>(method: 'choosePrinter' | 'print' | 'requestBluetooth', ...args: string[]): Promise<T> {
  const b = nativeBridge();
  if (!b) return Promise.reject(new Error('Not in the Android app'));
  const id = `r${++seq}-${Date.now()}`;
  return new Promise<T>((res, rej) => {
    const timer = setTimeout(() => { waiting.delete(id); res({ ok: false, error: 'timeout' } as T); }, method === 'choosePrinter' ? 300_000 : 60_000);
    waiting.set(id, (p) => { clearTimeout(timer); res((p ?? { ok: false, error: 'unknown' }) as T); });
    try { (b[method] as (...a: string[]) => void).call(b, id, ...args); } catch (e) { clearTimeout(timer); waiting.delete(id); rej(e); }
  });
}
