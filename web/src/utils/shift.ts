import { shiftOf, SHIFTS, type Shift } from '../../../functions/src/orders';

export { shiftOf, SHIFTS, type Shift };
const istTime = () => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
/** Shift 1 (10 AM – 4 PM) before 5 PM, otherwise Shift 2 (6 PM – midnight). */
export const currentShift = (): Shift => shiftOf(istTime());

/** File name for a saved report: DD-MM-YYYY-HH_MM-Shift-N.pdf (time it was made + the shift). */
export function reportName(shift: Shift = currentShift(), now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(now).map((x) => [x.type, x.value]));
  return `${p.day}-${p.month}-${p.year}-${p.hour}_${p.minute}-Shift-${shift}.pdf`;
}
