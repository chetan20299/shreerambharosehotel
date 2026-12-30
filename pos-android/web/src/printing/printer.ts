import { useSyncExternalStore } from 'react';
import { buildReceipt, toBase64 } from './escpos';
import { call, nativeBridge, nativeSelected, type ChooseResult, type NativePrinter, type PrintResult } from './native';
import { printable, receiptLines, type Copy, type Line } from './receipt';
import type { Order, Settings } from '../types';
import { isIntentionalReload } from '../utils/appUpdate';

/**
 * Bluetooth printer service with observable connection state.
 * - Web Bluetooth (BLE) ESC/POS printers: Chrome on Android/desktop, HTTPS only.
 * - Classic-Bluetooth (SPP) printers can't be reached by browsers → RawBT app / Android print / PDF.
 * - "Printed" is reported only after the printer acknowledged every chunk (GATT write-with-response).
 */
const SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '0000fee7-0000-1000-8000-00805f9b34fb',
];
const LAST_DEVICE = 'srbh.printerId';

export type PrinterState = 'unsupported' | 'disconnected' | 'connecting' | 'connected' | 'printing';
export type PrinterErrorCode = 'cancelled' | 'btOff' | 'denied' | 'noChannel' | 'lost' | 'timeout' | 'busy' | 'notConnected' | 'inUse' | 'empty' | 'paperOut' | 'coverOpen' | 'overheat' | 'noPrinter' | 'unknown';
export class PrinterError extends Error {
  code: PrinterErrorCode;
  constructor(code: PrinterErrorCode, detail = '') { super(detail || code); this.code = code; }
}

export const bluetoothSupported = () => typeof navigator !== 'undefined' && 'bluetooth' in navigator && window.isSecureContext;

/**
 * autoReconnect: can this browser reconnect to the saved printer by itself after a refresh / app restart?
 * Needs Chrome's getDevices(), which is still behind chrome://flags/#enable-web-bluetooth-new-permissions-backend.
 * 'unknown' until the first try; 'noApi' / 'notFound' → the app shows how to turn the flag on.
 */
let state: { status: PrinterState; name: string | null; error: PrinterErrorCode | null; autoReconnect: 'unknown' | 'yes' | 'noApi' | 'notFound'; kind: NativePrinter['kind'] | null } = {
  status: nativeBridge() || bluetoothSupported() ? 'disconnected' : 'unsupported', name: null, error: null, autoReconnect: 'unknown', kind: null,
};
const listeners = new Set<() => void>();
const set = (patch: Partial<typeof state>) => { state = { ...state, ...patch }; listeners.forEach((l) => l()); };
export const getPrinterState = () => state;
export const subscribePrinter = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
export const usePrinter = () => useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => state);

// ---- Android app: the native bridge prints (POS built-in printer or a Bluetooth printer; stays connected) ----
const NATIVE_ERRORS: PrinterErrorCode[] = ['notConnected', 'btOff', 'denied', 'lost', 'timeout', 'paperOut', 'coverOpen', 'overheat', 'busy', 'cancelled'];
const nativeError = (e: string | undefined, detail = '') =>
  new PrinterError(e === 'none' ? 'noPrinter' : NATIVE_ERRORS.includes(e as PrinterErrorCode) ? (e as PrinterErrorCode) : 'unknown', detail);
/** Reads the printer chosen in the app; returns true when one is chosen. */
function syncNative() {
  const p = nativeSelected();
  if (state.status !== 'printing') set({ status: p ? 'connected' : 'disconnected', name: p?.name ?? null, kind: p?.kind ?? null });
  return !!p;
}
if (nativeBridge()) syncNative();

let device: BluetoothDevice | undefined;
let characteristic: BluetoothRemoteGATTCharacteristic | undefined;

const withTimeout = <T,>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new PrinterError('timeout')), ms))]);

function mapError(e: unknown): PrinterError {
  if (e instanceof PrinterError) return e;
  const name = (e as DOMException)?.name, msg = String((e as Error)?.message ?? '');
  if (name === 'NotFoundError' && /cancel/i.test(msg)) return new PrinterError('cancelled');
  if (name === 'NotFoundError' && /adapter|bluetooth/i.test(msg)) return new PrinterError('btOff', msg);
  if (name === 'NotFoundError') return new PrinterError('cancelled');
  if (name === 'NotAllowedError' || name === 'SecurityError') return new PrinterError('denied', msg);
  if (name === 'NetworkError' || /disconnect|GATT/i.test(msg)) return new PrinterError('lost', msg);
  return new PrinterError('unknown', msg);
}

function onDisconnected() {
  characteristic = undefined;
  set({ status: 'disconnected', error: state.status === 'printing' ? 'lost' : state.error });
  scheduleRetry(0); // printer turned off / out of range → keep retrying in the background until it is back
}

// ---- Stable connection: endless background retry with backoff + idle keep-alive ----
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let retryDelay = 2000;
function scheduleRetry(delay = retryDelay) {
  clearTimeout(retryTimer);
  if (!device || device.gatt?.connected) return;
  retryTimer = setTimeout(async () => {
    if (device && !device.gatt?.connected && !reconnecting) await reacquire(device);
    if (device && !device.gatt?.connected) { retryDelay = Math.min(retryDelay * 2, 30_000); scheduleRetry(); }
  }, delay);
}

// Many BLE printers drop an idle link after ~1 min. A harmless ESC/POS real-time status request
// (DLE EOT 1, prints nothing) every 20 s keeps it open; a failed ping forces a clean reconnect.
const PING = new Uint8Array([0x10, 0x04, 0x01]);
setInterval(async () => {
  if (state.status !== 'connected' || !characteristic || !device?.gatt?.connected) return;
  try {
    if (characteristic.properties.writeWithoutResponse) await characteristic.writeValueWithoutResponse(PING);
    else await withTimeout(characteristic.writeValueWithResponse(PING), 5000);
  } catch { device?.gatt?.disconnect(); } // fires gattserverdisconnected → onDisconnected → retry
}, 20_000);

async function openChannel(d: BluetoothDevice) {
  let server: BluetoothRemoteGATTServer;
  try { server = await withTimeout(d.gatt!.connect(), 12_000); }
  catch (e) {
    const code = e instanceof PrinterError ? e.code : (e as DOMException)?.name;
    // Timeout / NetworkError on connect usually means another phone holds the printer's single connection.
    if (code === 'timeout' || code === 'NetworkError') throw new PrinterError('inUse');
    throw e;
  }
  for (const svc of await server.getPrimaryServices()) {
    for (const ch of await svc.getCharacteristics()) {
      if (ch.properties.write || ch.properties.writeWithoutResponse) return ch;
    }
  }
  d.gatt!.disconnect();
  throw new PrinterError('noChannel');
}

async function attach(d: BluetoothDevice) {
  if (device && device !== d) { device.removeEventListener('gattserverdisconnected', onDisconnected); device.gatt?.disconnect(); }
  device = d;
  d.removeEventListener('gattserverdisconnected', onDisconnected);
  d.addEventListener('gattserverdisconnected', onDisconnected);
  characteristic = await openChannel(d);
  try { localStorage.setItem(LAST_DEVICE, d.id); } catch { /* ignore */ }
  retryDelay = 2000; clearTimeout(retryTimer);
  set({ status: 'connected', name: d.name ?? 'Printer', error: null });
}

/** Opens Chrome's device chooser (must be called from a tap). */
export async function connectPrinter() {
  if (nativeBridge()) {
    if (state.status === 'connecting' || state.status === 'printing') throw new PrinterError('busy');
    set({ status: 'connecting', error: null });
    const r = await call<ChooseResult>('choosePrinter').catch(() => ({ ok: false as const, error: 'unknown' }));
    if (r.ok) { set({ status: 'connected', name: r.printer.name, kind: r.printer.kind, error: null }); return; }
    const err = nativeError(r.error);
    set({ status: 'disconnected' }); syncNative(); set({ error: err.code === 'cancelled' ? null : err.code });
    throw err;
  }
  if (!bluetoothSupported()) throw new PrinterError('unknown', 'unsupported');
  if (state.status === 'connecting' || state.status === 'printing') throw new PrinterError('busy');
  set({ status: 'connecting', error: null });
  try {
    if (navigator.bluetooth.getAvailability && !(await navigator.bluetooth.getAvailability())) throw new PrinterError('btOff');
    const d = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: SERVICES });
    await attach(d);
  } catch (e) {
    const err = mapError(e);
    set({ status: device?.gatt?.connected ? 'connected' : 'disconnected', error: err.code === 'cancelled' ? null : err.code });
    throw err;
  }
}

let reconnecting: Promise<void> | null = null;
/** One reconnect at a time: retry timer, app resume and print all share the same attempt. */
function reconnect(attempts = 3) {
  reconnecting ??= (async () => {
    for (let i = 0; i < attempts && device && !device.gatt?.connected; i++) {
      if (state.status !== 'printing') set({ status: 'connecting' });
      try { await attach(device); return; } catch { if (i < attempts - 1) await new Promise((r) => setTimeout(r, 1500 * (i + 1))); }
    }
    if (device && !device.gatt?.connected) set({ status: 'disconnected' });
  })().finally(() => { reconnecting = null; });
  return reconnecting;
}

/** Can this browser reconnect to the saved printer by itself after a refresh? (Chrome flag, see AutoReconnectHelp) */
export const autoReconnectAvailable = () => bluetoothSupported() && typeof navigator.bluetooth.getDevices === 'function';
export const hasSavedPrinter = () => { try { return !!localStorage.getItem(LAST_DEVICE); } catch { return false; } };

/**
 * After a refresh Chrome knows the printer (getDevices) but may need to "see" it again before connecting:
 * try a direct connect first; if that fails, watch for the printer's advertisement (max 10 s), then connect.
 */
async function reacquire(d: BluetoothDevice) {
  try { await attach(d); return true; } catch { /* not reachable yet → wait until it advertises */ }
  if (!d.watchAdvertisements) return false;
  const stop = new AbortController();
  try {
    const seen = new Promise<boolean>((res) => {
      d.addEventListener('advertisementreceived', () => res(true), { once: true });
      setTimeout(() => res(false), 10_000);
    });
    await d.watchAdvertisements({ signal: stop.signal });
    if (!(await seen)) return false;
    stop.abort();
    await attach(d);
    return true;
  } catch { return false; } finally { stop.abort(); }
}

let restoring: Promise<boolean> | null = null;
/**
 * Auto-reconnect to the last printer without the device picker (one shared attempt, however many screens ask):
 *  - same app session: reuses the remembered device;
 *  - after a refresh / app restart: Chrome's getDevices() returns printers this site was allowed before
 *    (needs chrome://flags/#enable-web-bluetooth-new-permissions-backend).
 * Returns true when the printer is connected.
 */
export function restorePrinter(): Promise<boolean> {
  if (nativeBridge()) return Promise.resolve(syncNative());
  restoring ??= (async () => {
    if (!bluetoothSupported()) return false;
    if (device?.gatt?.connected && characteristic) return true;
    if (device) { await reconnect(2); return !!device.gatt?.connected; }
    const id = (() => { try { return localStorage.getItem(LAST_DEVICE); } catch { return null; } })();
    if (!id) return false;
    if (!autoReconnectAvailable()) { set({ autoReconnect: 'noApi' }); return false; }
    try {
      const d = (await navigator.bluetooth.getDevices()).find((x) => x.id === id);
      set({ autoReconnect: d ? 'yes' : 'notFound' });
      if (!d) return false; // permission from before the flag was turned on: connect once more
      device = d;
      d.removeEventListener('gattserverdisconnected', onDisconnected);
      d.addEventListener('gattserverdisconnected', onDisconnected);
      set({ status: 'connecting', name: d.name ?? 'Printer' });
      if (!(await reacquire(d))) { set({ status: 'disconnected' }); scheduleRetry(); } // printer off now → keep trying in the background
    } catch { set({ status: device?.gatt?.connected ? 'connected' : 'disconnected' }); }
    return !!device?.gatt?.connected;
  })().finally(() => { restoring = null; });
  return restoring;
}

// A page refresh always closes the Bluetooth link (browser rule). While a printer is connected, ask before leaving.
if (typeof window !== 'undefined') {
  addEventListener('beforeunload', (e) => {
    if (isIntentionalReload() || nativeBridge()) return; // the app keeps its printer across reloads // Update now / Reload app: the user chose to restart
    if (state.status === 'connected' || state.status === 'printing') { e.preventDefault(); e.returnValue = ''; }
  });
}

// Reconnect automatically when the app comes back to the foreground.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && nativeBridge()) { syncNative(); return; }
    if (document.visibilityState === 'visible' && localStorage.getItem(LAST_DEVICE) && state.status === 'disconnected') { retryDelay = 2000; void restorePrinter(); }
  });
}

export function disconnectPrinter() {
  const nb = nativeBridge();
  if (nb) { try { nb.forgetPrinter(); } catch { /* ignore */ } set({ status: 'disconnected', name: null, kind: null, error: null }); return; }
  clearTimeout(retryTimer);
  device?.removeEventListener('gattserverdisconnected', onDisconnected);
  device?.gatt?.disconnect();
  device = undefined;
  characteristic = undefined;
  try { localStorage.removeItem(LAST_DEVICE); } catch { /* ignore */ }
  set({ status: 'disconnected', name: null, error: null });
}

/** Sends ready-made slip lines (bill or shift report). "Printed" only after every chunk was accepted. */
export async function printLines(lines: Line[]) {
  if (state.status === 'printing') throw new PrinterError('busy');
  const data = buildReceipt(lines); // throws on an empty slip: never feed blank paper
  if (nativeBridge()) return printNative(data);
  if (!device?.gatt?.connected || !characteristic) {
    if (device) await reconnect(1);
    if (!device?.gatt?.connected || !characteristic) throw new PrinterError('notConnected');
  }
  const ch = characteristic;
  set({ status: 'printing', error: null });
  try {
    const chunk = 180;
    for (let i = 0; i < data.length; i += chunk) {
      if (!device?.gatt?.connected) throw new PrinterError('lost');
      const part = data.slice(i, i + chunk);
      if (ch.properties.write) await withTimeout(ch.writeValueWithResponse(part), 8000);
      else { await withTimeout(ch.writeValueWithoutResponse(part), 8000); await new Promise((r) => setTimeout(r, 30)); }
    }
    set({ status: 'connected' });
    return { acknowledged: !!ch.properties.write };
  } catch (e) {
    const err = mapError(e);
    set({ status: device?.gatt?.connected ? 'connected' : 'disconnected', error: err.code });
    throw err;
  }
}

/** App print: real result from the printer (printed, or why not). */
async function printNative(data: Uint8Array) {
  if (!syncNative()) throw new PrinterError('notConnected');
  set({ status: 'printing', error: null });
  const r = await call<PrintResult>('print', toBase64(data)).catch((e) => ({ ok: false as const, error: 'unknown', detail: String(e) }));
  set({ status: 'connected' }); syncNative();
  if (r.ok) return { acknowledged: true };
  const err = nativeError(r.error, r.detail);
  set({ error: err.code });
  throw err;
}

/** Prints a bill. A bill without items is refused before anything reaches the printer. */
export async function printBluetooth(order: Order, settings: Settings, copy?: Copy, by?: string) {
  if (!printable(order)) throw new PrinterError('empty');
  return printLines(receiptLines(order, settings, copy, by));
}
