import type { Order, PrintLimit, Role, Settings } from '../types';

/** How often a waiter may print (admin: Settings → Print limits). The admin is never limited. */
export const DEFAULT_PRINT_LIMIT: PrintLimit = { bill: { on: false, max: 1 }, shift: { on: true, max: 1 } };
export const MAX_PRINTS = 20;
type Kind = keyof PrintLimit;

export function printLimits(s: Pick<Settings, 'printLimit'> | undefined): PrintLimit {
  const one = (k: Kind) => {
    const v = s?.printLimit?.[k], max = Number(v?.max);
    return { on: typeof v?.on === 'boolean' ? v.on : DEFAULT_PRINT_LIMIT[k].on, max: Number.isInteger(max) && max >= 1 && max <= MAX_PRINTS ? max : DEFAULT_PRINT_LIMIT[k].max };
  };
  return { bill: one('bill'), shift: one('shift') };
}
/** Prints left for this person; null = no limit. */
export function printsLeft(s: Pick<Settings, 'printLimit'> | undefined, kind: Kind, role: Role | undefined, used: number) {
  const l = printLimits(s)[kind];
  return role === 'admin' || !l.on ? null : Math.max(0, l.max - used);
}

/** Prints and shares of a bill that count for the limit, less the extra prints the admin allowed. */
export const billUsed = (o: Pick<Order, 'id' | 'printCount' | 'shareCount' | 'printExtra'>) => printsUsed(o.id, (o.printCount ?? 0) + (o.shareCount ?? 0)) - (o.printExtra ?? 0);

// Prints made on this phone, so the limit also holds while a print is not on the server yet (offline).
const KEY = 'srbh.printed';
const read = (): Record<string, number> => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, number>; } catch { return {}; } };
/** The higher of the server's count and this phone's own. */
export const printsUsed = (id: string, server = 0) => Math.max(server, read()[id] ?? 0);
export function notePrint(id: string, server = 0) {
  const all = read(), n = printsUsed(id, server) + 1;
  delete all[id]; // last in the list again: only the newest 300 are kept
  try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries([...Object.entries(all), [id, n]].slice(-300)))); } catch { /* ignore */ }
}
