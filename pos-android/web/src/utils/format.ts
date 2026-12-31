import { bizToday } from '../../../functions/src/orders';
import { istParts } from '../../../functions/src/time';
// Amounts always use Latin digits + Indian grouping so bills/reports are identical in every UI language.
const inrFmt = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
export const inr = (n: number) => `₹${inrFmt.format(n)}`;
/** "13:05:00" → "1:05 PM" (bill times are stored 24-hour, shown 12-hour). */
export const ampm = (t: string) => { const [h = 0, m = 0] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
/** Date and time of an ISO time, "31 Dec 1:05 AM" (English, same on screen, slip and PDF). */
export const dayClock = (iso: string) => { const p = istParts(new Date(iso)); return `${Number(p.date.slice(8))} ${'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[Number(p.date.slice(5, 7)) - 1]} ${ampm(p.time)}`; };
/** Time of day of an ISO time, "4:10 PM"; with its date in front ("31 Dec 1:10 AM") when that is not `day`. */
export const clock = (iso: string, day?: string) => { const p = istParts(new Date(iso)); return day && p.date !== day ? dayClock(iso) : ampm(p.time); };
export const money2 = (n: number) => n.toFixed(2);

/** The hotel's day: stays yesterday until a Shift 2 that runs past midnight ends (admin's shift hours). */
export const istToday = () => bizToday();
export function addDays(date: string, n: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export type Preset = 'today' | 'yesterday' | 'week' | 'month' | 'quarter' | 'year' | 'last7' | 'last15' | 'last30' | 'custom';
/** Date range for a preset. week/month/quarter/year = the current one so far (week starts Monday). */
export function presetRange(p: Preset, today = istToday()): { from: string; to: string } {
  const [y, m] = today.split('-').map(Number) as [number, number];
  switch (p) {
    case 'week': { const dow = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7; return { from: addDays(today, -dow), to: today }; }
    case 'month': return { from: `${today.slice(0, 7)}-01`, to: today };
    case 'quarter': return { from: `${y}-${String(Math.floor((m - 1) / 3) * 3 + 1).padStart(2, '0')}-01`, to: today };
    case 'year': return { from: `${y}-01-01`, to: today };
    case 'yesterday': { const y = addDays(today, -1); return { from: y, to: y }; }
    case 'last7': return { from: addDays(today, -6), to: today };
    case 'last15': return { from: addDays(today, -14), to: today };
    case 'last30': return { from: addDays(today, -29), to: today };
    default: return { from: today, to: today };
  }
}

/** "2026-11" → "November 2026" (English, used in data/reports). */
export const monthLabel = (m: string, locale = 'en-IN') =>
  new Date(`${m}-01T00:00:00Z`).toLocaleDateString(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' });

export const uuid = () => crypto.randomUUID();

/** "2026-11", -1 → "2026-10" (crosses years). */
export function addMonths(month: string, n: number) {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}
