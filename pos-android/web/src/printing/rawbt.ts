import { useSyncExternalStore } from 'react';
import { buildReceipt, toBase64 } from './escpos';
import type { Line } from './receipt';
import { inPosApp } from './native';

/**
 * RawBT printing (Android Chrome only). The bill is the same ESC/POS bytes the Bluetooth printer gets, handed to the
 * RawBT app, which prints on whatever printer is chosen inside RawBT: the POS machine's built-in printer, or any
 * Bluetooth (classic or BLE), USB or Wi-Fi printer. The SRBH POS Android app never uses RawBT (it prints natively).
 */
export const RAWBT_PACKAGE = 'ru.a402d.rawbtprinter';
export const RAWBT_STORE = `https://play.google.com/store/apps/details?id=${RAWBT_PACKAGE}`;

export { inPosApp };
/** RawBT is an Android app: the choice is offered in an Android browser only (not inside the SRBH POS app). */
export const rawbtPossible = () => typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent) && !inPosApp();

export type PrintMode = 'bt' | 'rawbt';
const KEY = 'srbh.printMode';
const listeners = new Set<() => void>();
/**
 * How this device prints. Inside the Android app always the normal printer path (native bridge: built-in or
 * Bluetooth printer). In a browser: what was chosen in Settings → Printer (default Bluetooth, as before).
 */
export function printMode(): PrintMode {
  if (inPosApp()) return 'bt';
  try { if (rawbtPossible() && localStorage.getItem(KEY) === 'rawbt') return 'rawbt'; } catch { /* no storage */ }
  return 'bt';
}
export function setPrintMode(m: PrintMode) {
  try { localStorage.setItem(KEY, m); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}
export const usePrintMode = () => useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, printMode);

/** Android intent link that opens RawBT with the slip (Chrome opens the Play Store when RawBT is missing). */
export const rawbtUrl = (lines: Line[]) =>
  `intent:base64,${toBase64(buildReceipt(lines))}#Intent;scheme=rawbt;package=${RAWBT_PACKAGE};S.browser_fallback_url=${encodeURIComponent(RAWBT_STORE)};end;`;

/** Hook for tests: where the link is opened. */
export const opener = { open: (url: string) => { const t = (globalThis as { __srbhTestOpen?: (u: string) => void }).__srbhTestOpen; if (t) t(url); else location.href = url; } };
/** Sends a slip (bill or shift report) to RawBT. Throws on an empty slip (buildReceipt): never feeds blank paper. */
export function printRawBT(lines: Line[]) { opener.open(rawbtUrl(lines)); }
