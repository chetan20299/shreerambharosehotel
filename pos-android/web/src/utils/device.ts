const DEVICE_KEY = 'srbh.deviceId';
let noStorage = '';
/** This phone / browser (stays the same until its data is cleared). */
export function deviceId() {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) { id = crypto.randomUUID(); localStorage.setItem(DEVICE_KEY, id); }
    return id;
  } catch { return (noStorage ||= 'nostorage-' + Math.random().toString(36).slice(2, 12)); }
}
/** Short name for the admin's Users page: "SM-A125F (app)", "Chrome · Windows". */
export function deviceName(ua = navigator.userAgent) {
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const model = ua.match(/Android [\d.]+; ([^;)]+?)(?: Build\/[^;)]*)?[;)]/)?.[1]?.trim(); // Chrome hides the model ("K")
  const phone = model && model !== 'K' ? model : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone / iPad' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : 'Computer';
  return (/SRBHPOS/.test(ua) ? `${phone} (app)` : `${phone} · ${browser}`).slice(0, 60);
}
// Admin: is this the admin's own phone? '1' = yes, '0' = someone else's (logs out by itself when not used).
const OWN = 'srbh.ownPhone', ACTIVE = 'srbh.activeAt';
export const IDLE_LOGOUT_MS = 10 * 60_000;
export const ownPhone = () => { try { return localStorage.getItem(OWN); } catch { return '1'; } };
export const setOwnPhone = (own: boolean) => { try { localStorage.setItem(OWN, own ? '1' : '0'); } catch { /* ignore */ } touched(); };
/** After a logout from someone else's phone the next admin login asks again. */
export const forgetOwnPhone = () => { try { if (localStorage.getItem(OWN) === '0') localStorage.removeItem(OWN); localStorage.removeItem(ACTIVE); } catch { /* ignore */ } };
export const touched = () => { try { localStorage.setItem(ACTIVE, String(Date.now())); } catch { /* ignore */ } };
export const idleTooLong = (now = Date.now()) => { try { const at = Number(localStorage.getItem(ACTIVE)); return ownPhone() === '0' && at > 0 && now - at > IDLE_LOGOUT_MS; } catch { return false; } };
