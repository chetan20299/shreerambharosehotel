/**
 * Display names of all users (username → name), also of deleted ones. Records keep the username; screens, bills and exports
 * show the name the admin gave last, so a changed name is seen on old entries too. Comes with the settings (no extra reads).
 */
export type Names = Record<string, string>;
const KEY = 'srbh.names';
let names: Names = (() => { try { return (JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}) as Names; } catch { return {}; } })();
export const setNames = (n: Names | undefined) => { if (!n) return; names = n; try { localStorage.setItem(KEY, JSON.stringify(n)); } catch { /* ignore */ } };
export const nameOf = (id: string | undefined, saved = '') => (id && Object.hasOwn(names, id) ? names[id]! : saved || id || '');

const PAIRS = [['waiterId', 'waiterName'], ['by', 'byName'], ['user', 'by'], ['addedBy', 'addedByName'], ['freedBy', 'freedByName'], ['userId', 'userName'], ['requestedBy', 'requestedByName']] as const;
/** An answer of the backend with today's display names. Copies only what changes: the original may be live data. */
export function withNames<T>(x: T, list = ''): T {
  if (Array.isArray(x)) { const ys = x.map((v) => withNames(v, list)); return (ys.some((v, i) => v !== x[i]) ? ys : x) as T; }
  if (!x || typeof x !== 'object' || Object.getPrototypeOf(x) !== Object.prototype) return x;
  const o = x as Record<string, unknown>;
  let out = o;
  const put = (k: string, v: unknown) => { if (v !== o[k]) { if (out === o) out = { ...o }; out[k] = v; } };
  for (const [k, v] of Object.entries(o)) if (v && typeof v === 'object') put(k, withNames(v, k));
  for (const [id, name] of PAIRS) if (typeof o[id] === 'string' && typeof o[name] === 'string') put(name, nameOf(o[id], o[name]));
  if ((list === 'byWaiter' || list === 'waiters') && typeof o.key === 'string' && typeof o.label === 'string') put('label', nameOf(o.key, o.label));
  return out as T;
}
