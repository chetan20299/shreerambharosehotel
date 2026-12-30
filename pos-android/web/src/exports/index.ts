import type { Order, Settings, ShiftReport, Summary } from '../types';
import { orderShift, shiftHours, shiftLabel } from '../utils/shift';
import { clock } from '../utils/format';
import { shiftCalc, shiftSetup, SHIFT_ROW_LABEL, type ShiftRow } from '../utils/shiftReport';
import { ascii, columns, HALL, receiptLines, type Line } from '../printing/receipt';

// All exported files are English-only, regardless of the UI language.
export const HOTEL = 'Shree Ram Bharose Hindu Hotel';
const FILE_PREFIX = 'Shree_Ram_Bharose_Hotel';

export const reportFileName = (kind: string, from: string, to: string, ext: string) =>
  `${FILE_PREFIX}_${kind}_${from}${to !== from ? `_to_${to}` : ''}.${ext}`;

const csvCell = (v: unknown) => {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"` : s;
};

/** One row per order item (detailed report). Guards against CSV/formula injection. */
export function toCsv(orders: Order[]) {
  const head = ['Order ID', 'Bill No', 'Date', 'Shift', 'Time', 'Waiter', 'Item', 'Note', 'Quantity', 'Rate', 'Amount', 'Order Total', 'Status', 'Hall', 'Parcel'];
  const rows = orders.flatMap((o) => o.items.map((i) => [
    o.id, o.billNo, o.date, orderShift(o), o.time, o.waiterName, i.name, i.description, i.quantity,
    i.unitPrice.toFixed(2), i.amount.toFixed(2), o.total.toFixed(2), o.status, o.priceCategory ? HALL[o.priceCategory] : '', o.parcel ? 'Yes' : '',
  ]));
  return '﻿' + [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
}

export const toJson = (orders: Order[], from: string, to: string) => JSON.stringify({
  hotel: HOTEL, exportDate: new Date().toISOString(), fromDate: from, toDate: to,
  transactions: orders.map((o) => ({
    orderId: o.id, billNo: o.billNo, date: o.date, shift: orderShift(o), time: o.time, waiterId: o.waiterId, waiterName: o.waiterName, hall: o.priceCategory ? HALL[o.priceCategory] : null, parcel: !!o.parcel,
    status: o.status, createdAt: o.createdAt,
    items: o.items.map((i) => ({ menuItemId: i.menuItemId, name: i.name, quantity: i.quantity, price: i.unitPrice, amount: i.amount, description: i.description })),
    subtotal: o.subtotal ?? o.total, discount: o.discount ?? 0, guest: !!o.guest, payment: o.payment ?? null,
    totalAmount: o.total,
  })),
}, null, 2);

const rs = (n: number) => `Rs. ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// ---------------- report model: one description → the PDF and the on-screen preview always match ----------------
export type Tone = 'brand' | 'green' | 'red' | 'gold';
export interface Section { title: string; head?: string[]; body: (string | number)[][]; foot?: (string | number)[]; right?: number[]; tone: Tone; summary?: boolean }
export interface ReportModel { title: string; range: string; generated: string; note?: string; sections: Section[] }

/** Sales report: totals, payments, halls, shifts, items; with `expenses` also expenses, net profit and cash in counter. */
export function reportModel(s: Summary, range: string, opts: { expenses?: { name: string; amount: number }[]; openingCash?: number; note?: string } = {}): ReportModel {
  const n = (v: number | undefined) => v ?? 0;
  const bucketRows = (rows: Summary['byCategory']) => (rows ?? []).map((b) => [b.label, b.orders, n(b.thalis), rs(n(b.discount)), rs(b.amount)]);
  const sections: Section[] = [
    { title: 'Totals', tone: 'brand', right: [1], body: [
      ['Bills', s.orderCount], ['Total thalis', s.thaliCount], ['Gross sales (all items)', rs(n(s.grossAmount) || s.totalAmount)],
      [`Discount (${n(s.discountOrders)} bills, ${n(s.discountThalis)} thalis)`, `- ${rs(n(s.discountAmount))}`],
      [`Guest bills - no charge (${n(s.guestCount)} bills, ${n(s.guestThalis)} thalis)`, `- ${rs(n(s.guestAmount))}`],
      ['Net sales', rs(s.totalAmount)], [`Parcels (${n(s.parcelCount)} bills, inside net sales)`, rs(n(s.parcelAmount))], ['Extra (custom amounts)', rs(s.extraAmount)], ['Cancelled bills (not counted)', s.cancelledCount],
    ] },
    { title: 'Payments', tone: 'green', right: [1], body: [['Cash', rs(n(s.cashAmount))], ['Online', rs(n(s.onlineAmount))], ['Not marked paid', rs(n(s.unpaidAmount))]],
      foot: ['Net sales', rs(s.totalAmount)] },
    { title: 'Hall-wise', tone: 'brand', head: ['Hall', 'Bills', 'Thalis', 'Discount', 'Amount'], right: [1, 2, 3, 4], body: bucketRows(s.byCategory) },
    { title: 'Shift-wise', tone: 'brand', head: ['Shift', 'Bills', 'Thalis', 'Discount', 'Amount'], right: [1, 2, 3, 4], body: bucketRows((s.byShift ?? []).map((b) => ({ ...b, label: shiftLabel(Number(b.key)) }))) },
    { title: 'Item-wise summary', tone: 'green', head: ['Item', 'Quantity', 'Amount'], right: [1, 2],
      body: s.byItem.map((i) => [ascii(i.name) + (i.isThali ? ' (thali)' : ''), i.quantity, rs(i.amount)]),
      foot: ['Total (before discount / guest)', s.byItem.reduce((t, i) => t + i.quantity, 0), rs(s.byItem.reduce((t, i) => t + Math.round(i.amount * 100), 0) / 100)] },
  ];
  if (opts.expenses) {
    const spent = opts.expenses.reduce((t, e) => t + Math.round(e.amount * 100), 0) / 100;
    const net = Math.round((s.totalAmount - spent) * 100) / 100;
    const cash = n(opts.openingCash);
    sections.push(
      { title: 'Expenses (item-wise)', tone: 'red', head: ['Expense', 'Amount'], right: [1],
        body: opts.expenses.length ? opts.expenses.map((e) => [ascii(e.name), rs(e.amount)]) : [['No expenses in this period', rs(0)]],
        foot: ['Total expenses', rs(spent)] },
      { title: 'Profit', tone: net >= 0 ? 'green' : 'red', summary: true, right: [1], body: [
        ['Net sales', rs(s.totalAmount)], ['Total expenses', `- ${rs(spent)}`], [net >= 0 ? 'Gross profit' : 'Loss', rs(Math.abs(net))],
      ] },
      { title: 'Cash in counter', tone: 'gold', summary: true, right: [1], body: [
        ['Opening cash (not income)', rs(cash)], ['+ Cash sales', rs(n(s.cashAmount))], ['- Expenses', rs(spent)],
        ['Cash expected in counter', rs(Math.round((cash + n(s.cashAmount) - spent) * 100) / 100)],
      ] },
    );
  }
  return { title: 'Sales report', range, generated: `${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST`, note: opts.note, sections };
}

const TONE: Record<Tone, [number, number, number]> = { brand: [180, 68, 27], green: [31, 95, 74], red: [198, 40, 40], gold: [201, 139, 18] };

export async function reportPdf(m: ReportModel) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  doc.setFontSize(16).setFont('helvetica', 'bold').text(HOTEL, 14, 16);
  doc.setFontSize(10).setFont('helvetica', 'normal').text(`${m.title}: ${m.range}`, 14, 22).text(`Generated: ${m.generated}`, 14, 27);
  if (m.note) doc.setFontSize(8).text(m.note, 14, 32);
  let y = m.note ? 38 : 34;
  for (const sec of m.sections) {
    doc.setFontSize(12).setFont('helvetica', 'bold').setTextColor(43, 29, 20).text(sec.title, 14, y);
    autoTable(doc, {
      startY: y + 2, theme: sec.summary ? 'grid' : 'striped', styles: { fontSize: sec.summary ? 11 : 9 },
      headStyles: { fillColor: TONE[sec.tone] }, footStyles: { fillColor: [251, 239, 211], textColor: [43, 29, 20], fontStyle: 'bold' },
      head: sec.head ? [sec.head] : undefined, body: sec.body, foot: sec.foot ? [sec.foot] : undefined,
      columnStyles: Object.fromEntries((sec.right ?? []).map((i) => [i, { halign: 'right' as const }])),
      didParseCell: (c) => { if (sec.summary && c.section === 'body' && c.row.index === sec.body.length - 1) { c.cell.styles.fillColor = TONE[sec.tone]; c.cell.styles.textColor = [255, 255, 255]; c.cell.styles.fontStyle = 'bold'; } },
    });
    y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 10;
    if (y > 270) { doc.addPage(); y = 16; }
  }
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) doc.setPage(p).setFontSize(8).setTextColor(120).text(`Page ${p} of ${pages}`, 196, 290, { align: 'right' });
  return doc.output('blob');
}

/** Thermal slip as a narrow PDF (same lines as the printer: tall lines are stretched 2× in height). */
export async function linesPdf(lines: Line[], paperWidth: 58 | 80) {
  const { jsPDF } = await import('jspdf');
  const width = paperWidth === 80 ? 80 : 58;
  const printable = paperWidth === 80 ? 72 : 48; // mm the printer prints on
  const margin = (width - printable) / 2;
  const fs = printable / columns(paperWidth) / 0.6 / 0.3528; // pt: one full line = printable width
  const lh = fs * 0.5;
  const height = 8 + lines.reduce((h, l) => h + (l.tall || l.big ? lh * 2 : lh), 0) + 6;
  const doc = new jsPDF({ unit: 'mm', format: [width, height] });
  let y = 8;
  for (const l of lines) {
    const two = l.tall || l.big;
    y += two ? lh * 2 : lh;
    doc.setFont('courier', l.bold ? 'bold' : 'normal').setFontSize(two ? fs * 2 : fs);
    const opts = { align: l.align === 'center' ? 'center' as const : 'left' as const, ...(l.tall && !l.big ? { horizontalScale: 0.5 } : {}) };
    doc.text(l.text, l.align === 'center' ? width / 2 : margin, y - lh * 0.25, opts);
  }
  return doc.output('blob');
}

export const billPdf = (order: Order, settings: Settings, by?: string) => linesPdf(receiptLines(order, settings, undefined, by), settings.paperWidth);

export type DeliverResult = 'shared' | 'downloaded' | 'saved' | 'cancelled';

/** Bridge added by the SRBH POS Android app (its web view cannot download blobs or share files by itself). */
type AndroidBridge = { saveFile(name: string, mime: string, base64: string): string; shareFile(name: string, mime: string, base64: string, title: string): string };
const android = () => (globalThis as { SRBHAndroid?: AndroidBridge }).SRBHAndroid;
const base64Of = async (blob: Blob) => {
  const b = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};

export function download(blob: Blob, filename: string) {
  const app = android();
  if (app) { void base64Of(blob).then((d) => app.saveFile(filename, blob.type || 'application/octet-stream', d)); return; } // → Downloads
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Android share sheet (WhatsApp etc.) when supported; otherwise downloads. Reports "shared" only when the OS confirms. */
export async function shareOrDownload(blob: Blob, filename: string, title: string): Promise<DeliverResult> {
  const app = android();
  if (app) return app.shareFile(filename, blob.type || 'application/octet-stream', await base64Of(blob), title) === 'shared' ? 'shared' : 'downloaded';
  const file = new File([blob], filename, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title, text: title }); return 'shared'; }
    catch (e) { if ((e as DOMException).name === 'AbortError') return 'cancelled'; }
  }
  download(blob, filename);
  return 'downloaded';
}

/**
 * Opens the WhatsApp app with the text ready; the person then chooses any chat (no fixed number).
 * Phones: whatsapp:// opens the installed app directly. Laptops: WhatsApp Web.
 */
export function whatsappText(text: string) {
  const t = encodeURIComponent(text);
  if (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) location.href = `whatsapp://send?text=${t}`;
  else window.open(`https://web.whatsapp.com/send?text=${t}`, '_blank', 'noopener');
}

/** Shift closing report in the same A4 layout as the sales report (preview + PDF); cash part = the admin's chosen rows. */
export function shiftReportModel(r: ShiftReport, settings?: Pick<Settings, 'shiftReport'>): ReportModel {
  const s = r.summary, n = (v: number | undefined) => v ?? 0;
  const calc = shiftCalc(r, shiftSetup(settings)), money = (v: number) => (v < 0 ? `- ${rs(-v)}` : rs(v));
  const line = (x: ShiftRow) => [`${x.op ? `${x.op} ` : ''}${SHIFT_ROW_LABEL[x.key]}${x.thalis !== undefined ? ` (${x.thalis} thalis)` : ''}`, x.notSet ? 'not set' : money(x.amount)];
  const hours = shiftHours(r.shift);
  const sections: Section[] = [
    { title: 'Cash in hand', tone: 'gold', summary: true, right: [1], body: [
      ['Shift start', r.startAt ? clock(r.startAt, r.date) : '-'], ['Shift end (report printed)', r.endAt ? clock(r.endAt, r.date) : '-'],
      ['Orders', s.orderCount], ['Total thalis', s.thaliCount], ...calc.groups.slice(0, 4).flat().map(line), ['Total (+)', money(calc.sum)], ...calc.groups[4]!.map(line),
      ...(calc.adjust ? [['Calculated cash', money(calc.counted)], [`${calc.adjust < 0 ? '-' : '+'} Round off`, rs(Math.abs(calc.adjust))]] : []),
      ['Cash in hand', money(calc.final)],
    ] },
    { title: 'Shift totals', tone: 'brand', right: [1], body: [
      ['Gross sales (all items)', rs(n(s.grossAmount) || s.totalAmount)],
      [`Discount (${n(s.discountOrders)} bills, ${n(s.discountThalis)} thalis)`, `- ${rs(n(s.discountAmount))}`],
      [`Guest bills - no charge (${n(s.guestCount)} bills)`, `- ${rs(n(s.guestAmount))}`],
      ['Total sales', rs(s.totalAmount)], [`Parcels (${n(s.parcelCount)} bills, inside total sales)`, rs(n(s.parcelAmount))], ['Cancelled bills (not counted)', s.cancelledCount],
    ] },
    { title: 'Payments', tone: 'green', right: [1], body: [['Cash', rs(n(s.cashAmount))], ['Online', rs(n(s.onlineAmount))], ['Not marked paid', rs(n(s.unpaidAmount))]], foot: ['Total sales', rs(s.totalAmount)] },
    { title: 'AC & Non-AC hall', tone: 'brand', head: ['Hall', 'Bills', 'Thalis', 'Discount', 'Amount'], right: [1, 2, 3, 4],
      body: (['ac', 'nonac'] as const).map((k) => { const b = s.byCategory?.find((x) => x.key === k); return [k === 'ac' ? 'AC Hall' : 'Non-AC Hall', b?.orders ?? 0, b?.thalis ?? 0, rs(b?.discount ?? 0), rs(b?.amount ?? 0)]; }) },
    { title: 'Item-wise', tone: 'green', head: ['Item', 'Quantity', 'Amount'], right: [1, 2],
      body: s.byItem.length ? s.byItem.map((i) => [ascii(i.name) + (i.isThali ? ' (thali)' : ''), i.quantity, rs(i.amount)]) : [['No bills in this shift', '', '']] },
  ];
  return { title: `${shiftLabel(r.shift)} report`, range: `${r.date.split('-').reverse().join('-')} (${hours})`, generated: `${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST`, sections };
}
