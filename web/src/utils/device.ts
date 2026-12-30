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
