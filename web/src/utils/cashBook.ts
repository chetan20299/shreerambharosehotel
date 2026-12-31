import { expenseShift, nextShift, shiftPos, summarize, type DaySummary } from '../../../functions/src/orders';
import { shiftCalc, shiftSetup } from './shiftReport';
import type { Settings } from '../types';

/** One line of the cash book: the "Cash in hand" of a shift report and what was paid online (missing in months ended before v2.23.1). */
export interface CashRow { date: string; shift: number; cash: number; online?: number; note?: string }
export interface CashBook { month: string; rows: CashRow[]; total: number; onlineTotal: number; /** Month closed by an app without the cash book: its shifts are gone. */ missing?: boolean }
type CashDay = Partial<DaySummary> & { date: string };
export const cashKey = (date: string, shift: number | string) => `${date}_${shift}`;
export const cashTotal = (rows: { cash: number }[]) => rows.reduce((s, r) => s + Math.round(r.cash * 100), 0) / 100;
export const onlineTotal = (rows: { online?: number }[]) => rows.reduce((s, r) => s + Math.round((r.online ?? 0) * 100), 0) / 100;

/**
 * Cash in hand of every shift from day records + entries not closed into them yet, with the same calculation as the shift
 * report. `month`: only its days become rows; the first day after it is needed for the closing cash of the last shift.
 * `kept`: lines of an ended month, their closing cash is already taken off.
 */
export function cashRows(month: string, days: CashDay[], cash: { date: string; shift: number; amount: number }[], expenses: { date: string; time: string; shift?: number; amount: number }[], settings: Pick<Settings, 'shiftReport'>, today: string, kept = new Set<string>()): CashRow[] {
  const byDate = new Map(days.map((d) => [d.date, d])), setup = shiftSetup(settings);
  const add = (m: Map<string, number>, k: string, n: number) => m.set(k, Math.round(((m.get(k) ?? 0) + n) * 100) / 100);
  const opening = new Map<string, number>(), spent = new Map<string, number>();
  for (const d of days) {
    for (const [s, n] of Object.entries(d.openingCashByShift ?? {})) add(opening, cashKey(d.date, s), n ?? 0);
    for (const [s, n] of Object.entries(d.expensesByShift ?? {})) add(spent, cashKey(d.date, s), n ?? 0);
  }
  for (const c of cash) add(opening, cashKey(c.date, c.shift), c.amount);
  for (const e of expenses) add(spent, cashKey(e.date, expenseShift(e)), e.amount);
  const keys = new Set([...days.flatMap((d) => Object.entries(d.shifts ?? {}).filter(([, s]) => (s?.orderCount ?? 0) + (s?.cancelledCount ?? 0) > 0).map(([s]) => cashKey(d.date, s))), ...spent.keys(),
    ...[...opening.keys()].filter((k) => k.slice(0, 10) < today)]); // today: cash put in the counter for a shift that has no bill yet is not a line
  return [...keys].filter((k) => k.startsWith(month)).map((k) => {
    const date = k.slice(0, 10), shift = Number(k.slice(11)), next = nextShift(date, shift), day = byDate.get(date);
    const report = { date, shift, summary: day?.shifts?.[shift] ?? summarize([]), openingCash: opening.get(k) ?? 0, expensesTotal: spent.get(k) ?? 0, nextOpening: kept.has(k) ? null : opening.get(cashKey(next.date, next.shift)) ?? null, cashAdjust: day?.cashAdjust?.[shift] ?? 0 };
    return { date, shift, cash: shiftCalc(report, setup).final, online: report.summary.onlineAmount ?? 0 };
  }).sort((a, b) => a.date.localeCompare(b.date) || shiftPos(a.shift) - shiftPos(b.shift));
}
