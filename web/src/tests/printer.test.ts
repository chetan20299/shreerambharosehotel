import { describe, it, expect, vi, beforeEach } from 'vitest';

/** Fake BLE printer: `failFirst` connects only after it was seen advertising (like after a phone restart). */
function fakePrinter(failFirst: boolean) {
  const ev = new EventTarget();
  let seen = !failFirst, connected = false;
  const ch = { properties: { write: true, writeWithoutResponse: false }, writeValueWithResponse: vi.fn(async () => undefined), writeValueWithoutResponse: vi.fn() };
  const gatt = {
    get connected() { return connected; },
    connect: vi.fn(async () => { if (!seen) throw new DOMException('not in range', 'NetworkError'); connected = true; return gatt; }),
    disconnect: () => { connected = false; },
    getPrimaryServices: async () => [{ getCharacteristics: async () => [ch] }],
  };
  const device = Object.assign(ev, {
    id: 'printer-1', name: 'BT-58', gatt,
    watchAdvertisements: vi.fn(async () => { setTimeout(() => { seen = true; ev.dispatchEvent(new Event('advertisementreceived')); }, 20); }),
  });
  return { device, gatt, ch };
}

async function load(failFirst: boolean, withGetDevices = true) {
  vi.resetModules();
  localStorage.setItem('srbh.printerId', 'printer-1');
  const p = fakePrinter(failFirst);
  const getDevices = vi.fn(async () => [p.device]);
  Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
  Object.defineProperty(navigator, 'bluetooth', { value: { getAvailability: async () => true, ...(withGetDevices ? { getDevices } : {}) }, configurable: true });
  const mod = await import('../printing/printer');
  return { ...mod, ...p, getDevices };
}

describe('printer stays connected after a refresh (option 1)', () => {
  beforeEach(() => localStorage.clear());
  it('reconnects to the saved printer directly; many screens asking share one attempt', async () => {
    const m = await load(false);
    const [a, b, c] = await Promise.all([m.restorePrinter(), m.restorePrinter(), m.restorePrinter()]);
    expect([a, b, c]).toEqual([true, true, true]);
    expect(m.getDevices).toHaveBeenCalledTimes(1);
    expect(m.getPrinterState()).toMatchObject({ status: 'connected', name: 'BT-58', autoReconnect: 'yes' });
  });
  it('waits until the printer is seen advertising, then connects', async () => {
    const m = await load(true);
    expect(await m.restorePrinter()).toBe(true);
    expect(m.device.watchAdvertisements).toHaveBeenCalled();
    expect(m.gatt.connect).toHaveBeenCalledTimes(2);
  });
  it('without the Chrome flag: reports Off so the app shows the setup steps', async () => {
    const m = await load(false, false);
    expect(await m.restorePrinter()).toBe(false);
    expect(m.autoReconnectAvailable()).toBe(false);
    expect(m.getPrinterState().autoReconnect).toBe('noApi');
  });
  it('refuses to print a bill without items (no blank slip)', async () => {
    const m = await load(false);
    await m.restorePrinter();
    await expect(m.printBluetooth({ items: [] } as never, { paperWidth: 58 } as never)).rejects.toMatchObject({ code: 'empty' });
    expect(m.ch.writeValueWithResponse).not.toHaveBeenCalled();
  });
});
