import { bizNow, orderShift, shiftHours, shiftOf, SHIFTS, type Shift } from '../../../functions/src/orders';

export { bizNow, orderShift, shiftHours, shiftOf, SHIFTS, type Shift };
/** Shift now, by the admin's shift hours (a Shift 2 running past midnight is still Shift 2). */
export const currentShift = (): Shift => bizNow().shift;

/** File name for a saved report: DD-MM-YYYY-HH_MM-Shift-N.pdf (time it was made + the shift). */
export function reportName(shift: Shift = currentShift(), now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(now).map((x) => [x.type, x.value]));
  return `${p.day}-${p.month}-${p.year}-${p.hour}_${p.minute}-Shift-${shift}.pdf`;
}
