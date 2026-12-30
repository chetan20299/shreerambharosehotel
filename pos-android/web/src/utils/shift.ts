import { useSyncExternalStore } from 'react';
import { bizNow, orderShift, shiftHours, shiftLabel, shiftOf, shiftPos, shifts, soldOn, watchShifts, type Order, type Shift } from '../../../functions/src/orders';
import type { Key } from '../i18n';

export { bizNow, orderShift, shiftHours, shiftLabel, shiftOf, shiftPos, shifts, soldOn, type Shift };
type T = (k: Key, v?: Record<string, string | number>) => string;
/** The admin's shifts; the screen follows when they change. */
export const useShifts = () => useSyncExternalStore(watchShifts, shifts);
/** The shift running now; between shifts the next one (that is where a new bill goes). */
export const currentShift = (): Shift => bizNow().shift;
/** The shift to close or add an expense to: the running one; between shifts the one that just ended. */
export const reportShift = () => { const n = bizNow(); return n.inShift ? { date: n.date, shift: n.shift } : n.ended; };
/** Name the admin gave, else "Shift 3" in the person's language. */
export const shiftName = (t: T, id: Shift | string) => shifts().find((s) => s.id === Number(id))?.name || t('shift.name', { n: id });
/** ☀️ first shift of the day, 🌙 last one, 🌤️ between. */
export const shiftIcon = (id: Shift) => { const i = shiftPos(id); return i === 0 ? '☀️' : i >= shifts().length - 1 ? '🌙' : '🌤️'; };
export const dmy = (date: string) => date.split('-').reverse().join('-');
/** "Shift 2"; after midnight also the day it counts in: "Shift 2 (29-12)". */
export const orderShiftName = (t: T, o: Pick<Order, 'date' | 'time' | 'shift' | 'createdAt'>) => `${shiftName(t, orderShift(o))}${soldOn(o) !== o.date ? ` (${dmy(o.date).slice(0, 5)})` : ''}`;

/** "AC Hall", "Non-AC Hall · 🥡 Parcel": where an order was made for. */
export const orderHall = (t: T, o: Pick<Order, 'priceCategory' | 'parcel'>) => [o.priceCategory && t(`hall.${o.priceCategory}`), o.parcel && `🥡 ${t('parcel.title')}`].filter(Boolean).join(' · ');
/** "Order by: Ramesh": who made the order ('' when not known). */
export const orderBy = (t: T, o: Pick<Order, 'waiterName'>) => (o.waiterName ? t('order.by', { name: o.waiterName }) : '');

/** File name for a saved report: DD-MM-YYYY-HH_MM-Shift-N.pdf (time it was made + the shift). */
export function reportName(shift: Shift = currentShift(), now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(now).map((x) => [x.type, x.value]));
  return `${p.day}-${p.month}-${p.year}-${p.hour}_${p.minute}-Shift-${shift}.pdf`;
}
