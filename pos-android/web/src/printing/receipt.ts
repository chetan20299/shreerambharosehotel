import { ampm, clock } from '../utils/format';
import { orderShift, shiftHours, shiftLabel, soldOn } from '../utils/shift';
import { shiftCalc, shiftSetup, SHIFT_ROW_LABEL, type ShiftRow } from '../utils/shiftReport';
import type { Order, PrintFont, PrintSize, Settings, ShiftReport } from '../types';

/** Thermal printers use a basic code page: replace characters they cannot print. Bills are always English. */
export const ascii = (s: string) =>
  s.replace(/₹/g, 'Rs.').replace(/[–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/…/g, '...')
    .normalize('NFKD').replace(/[^\x20-\x7E]/g, '');

export const PROVISIONAL = 'PROVISIONAL';
export const HALL = { ac: 'AC Hall', nonac: 'Non-AC Hall' } as const;
export const columns = (paperWidth: 58 | 80) => (paperWidth === 80 ? 48 : 32);
export type Copy = 'desk' | 'customer';
/** Bill text sizes the admin can change (Settings); these defaults are how bills always printed. */
export const DEFAULT_PRINT_FONT: PrintFont = { name: 2, order: 2, items: 2, total: 2, payment: 2 };
export const printFont = (s: Pick<Settings, 'printFont'>): PrintFont => {
  const ok = (v: unknown): v is PrintSize => v === 1 || v === 2 || v === 3;
  const f = s.printFont;
  return { name: ok(f?.name) ? f.name : 2, order: ok(f?.order) ? f.order : 2, items: ok(f?.items) ? f.items : 2, total: ok(f?.total) ? f.total : 2, payment: ok(f?.payment) ? f.payment : 2 };
};
/** Line flags + characters per line for a size (large text is twice as wide, so half the characters fit). */
const sized = (lvl: PrintSize, w: number) => ({ style: lvl === 3 ? { big: true } : lvl === 2 ? { tall: true } : {}, w: lvl === 3 ? Math.floor(w / 2) : w });

const wrap = (s: string, w: number) => {
  const out: string[] = [];
  let line = '';
  for (const word of s.split(/\s+/).filter(Boolean)) {
    if ((line + ' ' + word).trim().length > w) { if (line) out.push(line); line = word.slice(0, w); }
    else line = (line + ' ' + word).trim();
  }
  if (line) out.push(line);
  return out.length ? out : [''];
};
export const lr = (l: string, r: string, w: number) => l + ' '.repeat(Math.max(1, w - l.length - r.length)) + r;
export const center = (s: string, w: number) => ' '.repeat(Math.max(0, Math.floor((w - s.length) / 2))) + s;
/** Amounts: no ".00" for whole rupees (shorter lines, same meaning). */
export const rs = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

/**
 * One printed line. `tall` = double height (same width: still `columns` characters) — readable but compact.
 * `big` = double width + height (half the characters per line).
 */
export type Line = { text: string; bold?: boolean; big?: boolean; tall?: boolean; align?: 'left' | 'center' };

/** "left ... right" on one line when it fits, otherwise the left part wraps and the right part goes on the last line. */
const pair = (l: string, r: string, w: number, extra: Omit<Line, 'text'> = {}): Line[] => {
  if (l.length + r.length + 1 <= w) return [{ text: lr(l, r, w), ...extra }];
  const ls = wrap(l, w);
  const last = ls.at(-1)!;
  const tail = last.length + r.length + 1 <= w ? [lr(last, r, w)] : [last, lr('', r, w)];
  return [...ls.slice(0, -1), ...tail].map((text) => ({ text, ...extra }));
};
/** Label + amount; a large amount drops its "Rs." when that keeps it on one line (never cut off). */
const pairRs = (l: string, n: number, w: number, extra: Omit<Line, 'text'> = {}) => {
  const sign = n < 0 ? '-' : '', v = rs(Math.abs(n)), full = `${sign}Rs.${v}`;
  return pair(l, l.length + full.length + 1 <= w ? full : sign + v, w, extra);
};
const ddmmyyyy = (date: string) => date.split('-').reverse().join('-');

/** Bill as text lines — used by ESC/POS, RawBT and the on-screen/PDF preview so all match. `by`: username of the person printing it. `printNo`: which print this is (1 = first). */
export function receiptLines(o: Order, s: Settings, copy?: Copy, by = '', printNo = (o.printCount ?? 0) + 1): Line[] {
  const w = columns(s.paperWidth);
  const hr = { text: '-'.repeat(w) };
  const sub = o.subtotal ?? o.items.reduce((t, i) => t + Math.round(i.amount * 100), 0) / 100;
  const disc = o.guest ? 0 : o.discount ?? 0;
  const f = printFont(s);
  const nm = sized(f.name, w), od = sized(f.order, w), it = sized(f.items, w), tt = sized(f.total, w), pm = sized(f.payment, w);
  const lines: Line[] = [
    ...wrap(ascii(s.hotelName.toUpperCase()), nm.w).map((t) => ({ text: t, bold: true, ...nm.style, align: 'center' as const })),
    ...(s.gstin ? [{ text: ascii(`GSTIN: ${s.gstin}`), align: 'center' as const }] : []),
    hr,
    ...(o.billNo === PROVISIONAL ? [{ text: '** PROVISIONAL - NOT SAVED **', bold: true, align: 'center' as const }] : []),
    ...(o.guest ? [{ text: '*** GUEST BILL ***', bold: true, tall: true, align: 'center' as const }, ...(o.guestName ? wrap(ascii(`Guest: ${o.guestName}`), w).map((text) => ({ text, bold: true, align: 'center' as const })) : [])] : []),
    ...(o.parcel ? [{ text: '*** PARCEL ***', bold: true, tall: true, align: 'center' as const }] : []),
    ...pair(o.billNo === PROVISIONAL ? 'Order No: -' : `Order No: ${o.billNo}`, o.tableLabel ? `Table: ${ascii(o.tableLabel)}` : o.parcel ? 'PARCEL' : '', od.w, { bold: true, ...od.style }),
    // The real date and time; order numbers start at 1 in every shift, so the shift is on the bill too.
    ...pair(`${ddmmyyyy(soldOn(o))} ${ampm(o.time)}`, o.billNo === PROVISIONAL ? '' : shiftLabel(orderShift(o)), w),
    ...(o.priceCategory ? [{ text: `Hall: ${HALL[o.priceCategory]}`, bold: true }] : []),
    ...(ascii(o.waiterName || '').trim() ? wrap(ascii(`Order by: ${o.waiterName}`), w).map((text) => ({ text, bold: true })) : []),
    hr,
  ];
  for (const item of o.items) {
    const name = item.description ? `${item.name} (${item.description})` : item.name;
    lines.push(...pair(ascii(`${item.quantity} x ${name}`), rs(item.amount), it.w, it.style));
  }
  lines.push(hr);
  if (disc > 0) lines.push({ text: lr('Subtotal', `Rs.${rs(sub)}`, w) }, { text: lr('Discount', `-Rs.${rs(disc)}`, w) });
  if (o.guest) lines.push({ text: lr('Bill amount', `Rs.${rs(sub)}`, w) }, { text: 'GUEST - NO CHARGE', bold: true, align: 'center' });
  lines.push(...pairRs('TOTAL', o.total, tt.w, { bold: true, ...tt.style }));
  if (o.payment) lines.push({ text: `Paid: ${o.payment === 'cash' ? 'CASH' : 'ONLINE'}`, bold: true, ...pm.style, align: 'center' });
  if (o.status === 'cancelled') lines.push({ text: '*** CANCELLED ***', bold: true, align: 'center' });
  const tag = [copy === 'customer' ? 'CUSTOMER COPY' : copy === 'desk' ? 'DESK COPY' : '', printNo > 1 ? `Print #${printNo}` : ''].filter(Boolean).join(' - ');
  if (tag) lines.push({ text: tag, align: 'center' });
  if (by) wrap(ascii(`Printed by: ${by}`), w).forEach((text) => lines.push({ text, align: 'center' }));
  if (s.footer) wrap(ascii(s.footer), w).forEach((t) => lines.push({ text: t, align: 'center' }));
  return lines;
}

/** True when there is something worth printing (never send a blank slip to the printer). */
export const printable = (o: Pick<Order, 'items'>) => o.items.length > 0 && o.items.every((i) => i.quantity > 0);

/**
 * Shift closing slip: the rows the admin chose (Settings → Shift report), their sum, what is taken off, and the final
 * cash in hand. "More details" adds total sales, parcels and item-wise quantities.
 */
export function shiftLines(r: ShiftReport, s: Settings, printedAt: string, by = ''): Line[] {
  const w = columns(s.paperWidth);
  const hr = { text: '-'.repeat(w) };
  const m = r.summary;
  const row = (l: string, v: string | number, extra: Omit<Line, 'text'> = {}) => pair(l, String(v), w, extra);
  const setup = shiftSetup(s), calc = shiftCalc(r, setup), [thalis, extras, pays, opening, minus, info] = calc.groups;
  const block = (xs: Line[]) => (xs.length ? [...xs, hr] : []);
  const sum = (l: string, n: number, extra: Omit<Line, 'text'> = {}) => pairRs(l, n, w, extra);
  const line = (x: ShiftRow) => {
    const n = x.thalis ?? x.bills, l = `${x.op || ' '} ${SHIFT_ROW_LABEL[x.key]}${n !== undefined ? ` (${n})` : ''}`;
    return x.notSet ? row(l, 'not set', { tall: true }) : sum(l, x.amount, { tall: true });
  };
  const lines: Line[] = [
    ...wrap(ascii(s.hotelName.toUpperCase()), w).map((t) => ({ text: t, bold: true, tall: true, align: 'center' as const })),
    ...wrap(`${shiftLabel(r.shift).toUpperCase()} REPORT`, w).map((text) => ({ text, bold: true, tall: true, align: 'center' as const })),
    { text: `${ddmmyyyy(r.date)}  ${shiftHours(r.shift)}`, align: 'center' },
    ...row('Shift start', r.startAt ? clock(r.startAt, r.date) : '-'), ...row('Shift end', r.endAt ? clock(r.endAt, r.date) : '-'),
    hr,
    ...row('Orders', m.orderCount, { bold: true, tall: true }), ...row('Total thalis', m.thaliCount, { bold: true, tall: true }),
    hr,
    ...block(thalis!.length ? [{ text: 'THALI (quantity)', bold: true }, ...thalis!.flatMap(line)] : []),
    ...block(extras!.flatMap(line)),
    ...(calc.splitMissing ? block([{ text: '! Older bills not split above' }]) : []),
    ...block([...pays!.flatMap(line),
    // Never hidden: bills not marked Cash/Online are missing from both, so the cash would look too low.
    ...((m.unpaidAmount ?? 0) > 0 ? sum('! Not marked paid', m.unpaidAmount ?? 0, { bold: true }) : [])]),
    ...opening!.flatMap(line),
    ...sum('TOTAL (+)', calc.sum, { bold: true, tall: true }),
    ...minus!.flatMap(line),
    hr,
    ...(calc.adjust ? [...sum('  Calculated cash', calc.counted, { tall: true }), ...sum(`${calc.adjust < 0 ? '-' : '+'} Round off`, Math.abs(calc.adjust), { tall: true })] : []),
    ...sum('CASH IN HAND', calc.final, { bold: true, tall: true }),
    // Shown only: this money was never taken, so it is in no sum above.
    ...(info!.length ? [hr, { text: 'NOT IN CASH', bold: true }, ...info!.flatMap(line)] : []),
  ];
  if (setup.details) {
    lines.push(
      hr,
      ...sum('Total sales', m.totalAmount),
      ...sum(`Parcels (${m.parcelCount ?? 0})`, m.parcelAmount ?? 0),
      ...(m.cancelledCount ? row('Cancelled bills (not counted)', m.cancelledCount) : []),
    );
    if (m.byItem.length) {
      lines.push(hr, { text: 'ITEMS', bold: true });
      for (const i of m.byItem) lines.push(...pair(ascii(i.name), `${i.quantity}`, w));
    }
  }
  lines.push(hr, { text: `Printed ${printedAt}`, align: 'center' });
  if (by) wrap(ascii(`Printed by: ${by}`), w).forEach((text) => lines.push({ text, align: 'center' }));
  return lines;
}

/** Same slip as plain text (WhatsApp, copy). */
export const linesText = (lines: Line[]) => lines.map((l) => l.text.trimEnd()).join('\n');
