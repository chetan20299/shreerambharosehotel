import { describe, it, expect, beforeEach, vi } from 'vitest';
import { rawbtUrl, printRawBT, printMode, setPrintMode, opener, RAWBT_PACKAGE } from '../printing/rawbt';
import { buildReceipt } from '../printing/escpos';
import { receiptLines } from '../printing/receipt';
import type { Order, Settings } from '../types';

const S: Settings = { hotelName: 'Shree Ram Bharose Hindu Hotel', address: '', phone: '', gstin: '', footer: 'Thanks', paperWidth: 58, printFont: { name: 2, order: 3, items: 2, total: 3, payment: 2 } };
const O: Order = { id: 'o1', billNo: '12', date: '2026-12-25', time: '13:05:00', waiterId: 'w', waiterName: 'W', tableId: 't', tableLabel: 'T3', status: 'confirmed', createdAt: '', total: 260, priceCategory: 'nonac',
  items: [{ menuItemId: 'g', name: 'Gujarati Thali - Full', type: 'fixed', isThali: true, quantity: 2, unitPrice: 130, amount: 260, description: '' }] };
const setUA = (ua: string) => Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true });

describe('RawBT printing (Android browser)', () => {
  beforeEach(() => { localStorage.clear(); setUA('Mozilla/5.0 (Linux; Android 13) Chrome/131 Mobile'); });

  it('the link carries exactly the same ESC/POS bytes as the Bluetooth printer gets (sizes included)', () => {
    const lines = receiptLines(O, S, 'desk');
    const url = rawbtUrl(lines);
    expect(url.startsWith('intent:base64,')).toBe(true);
    expect(url).toContain(`#Intent;scheme=rawbt;package=${RAWBT_PACKAGE};`);
    expect(url).toContain('S.browser_fallback_url=https%3A%2F%2Fplay.google.com');
    const b64 = url.slice('intent:base64,'.length, url.indexOf('#Intent'));
    expect(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))).toEqual(buildReceipt(lines));
  });
  it('an empty slip is refused (no blank paper)', () => {
    const open = vi.spyOn(opener, 'open').mockImplementation(() => undefined);
    expect(() => printRawBT([])).toThrow();
    expect(open).not.toHaveBeenCalled();
  });
  it('printRawBT opens the link once', () => {
    const open = vi.spyOn(opener, 'open').mockImplementation(() => undefined);
    printRawBT(receiptLines(O, S, 'customer'));
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0]![0]).toMatch(/^intent:base64,/);
  });
  it('mode: browser default Bluetooth (as before); Android browser can choose RawBT; the app never uses RawBT', () => {
    expect(printMode()).toBe('bt');
    setPrintMode('rawbt'); expect(printMode()).toBe('rawbt');
    setPrintMode('bt'); expect(printMode()).toBe('bt');
    setUA('Mozilla/5.0 (iPhone) Safari'); setPrintMode('rawbt'); expect(printMode()).toBe('bt'); // RawBT is Android only
    setUA('Mozilla/5.0 (Linux; Android 13; wv) Chrome/131 Mobile SRBHPOS/2.0'); expect(printMode()).toBe('bt'); // app: native printing
  });
});
