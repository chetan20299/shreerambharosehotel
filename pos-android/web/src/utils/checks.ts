const KEY = 'srbh.checksSeen';
/** When the admin last opened "Checks and history" on this device (ISO). */
export const checksSeen = () => { try { return localStorage.getItem(KEY) ?? undefined; } catch { return undefined; } };
export const setChecksSeen = (at = new Date().toISOString()) => { try { localStorage.setItem(KEY, at); } catch { /* ignore */ } };
