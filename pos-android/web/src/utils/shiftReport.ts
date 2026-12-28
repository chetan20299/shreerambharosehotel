import type { Settings, ShiftOp, ShiftReport, ShiftRowKey, ShiftSetup } from '../types';

/**
 * Shift report calculation. The admin chooses per row whether it is shown and whether it is added (+), subtracted (−)
 * or only shown (''). Final amount = everything added − everything subtracted. The slip, the PDF and the screen all use
 * `shiftCalc`, so they can never disagree.
 */
const GROUPS: ShiftRowKey[][] = [['ac', 'nonac', 'extra'], ['cash', 'online'], ['opening', 'expenses', 'nextOpening']];
export const SHIFT_ROWS: ShiftRowKey[] = GROUPS.flat();
/** Default: cash that should be in the counter. Hall and extra sales are the same money as cash + online, so they are not added again. */
export const DEFAULT_SHIFT_SETUP: ShiftSetup = {
  rows: {
    nonac: { show: true, op: '' }, ac: { show: true, op: '' }, online: { show: true, op: '' }, cash: { show: true, op: '+' }, extra: { show: true, op: '' },
    opening: { show: true, op: '+' }, expenses: { show: true, op: '-' }, nextOpening: { show: true, op: '-' },
  },
  details: false,
};
/** Printed names (slips and PDFs are English). */
export const SHIFT_ROW_LABEL: Record<ShiftRowKey, string> = {
  nonac: 'Thali Non-AC', ac: 'Thali AC', online: 'Online payment', cash: 'Cash payment', extra: 'Extras',
  opening: 'Opening cash', expenses: 'Expenses', nextOpening: 'Next shift opening',
};

/** Saved setup, with anything missing or invalid replaced by the default. */
export function shiftSetup(s: Pick<Settings, 'shiftReport'> | undefined): ShiftSetup {
  const saved = s?.shiftReport;
  const row = (k: ShiftRowKey) => {
    const r = saved?.rows?.[k], d = DEFAULT_SHIFT_SETUP.rows[k];
    return { show: typeof r?.show === 'boolean' ? r.show : d.show, op: (['+', '-', ''] as unknown[]).includes(r?.op) ? r!.op as ShiftOp : d.op };
  };
  return { rows: Object.fromEntries(SHIFT_ROWS.map((k) => [k, row(k)])) as ShiftSetup['rows'], details: saved?.details === true };
}

/** Sales by hall/extra and payments are two views of the same money: adding both counts it twice. */
export const countsTwice = ({ rows }: ShiftSetup) =>
  (['nonac', 'ac', 'extra'] as const).some((k) => rows[k].op === '+') && (['online', 'cash'] as const).some((k) => rows[k].op === '+');

export interface ShiftRow { key: ShiftRowKey; amount: number; op: ShiftOp; show: boolean; thalis?: number; /** Next shift's cash not entered yet. */ notSet?: boolean }

export function shiftCalc(r: ShiftReport, setup: ShiftSetup) {
  const p = (n: number | null | undefined) => Math.round((n ?? 0) * 100); // paise
  const m = r.summary, hall = (k: 'ac' | 'nonac') => m.byCategory?.find((b) => b.key === k);
  const extraP = p(hall('ac')?.extra) + p(hall('nonac')?.extra);
  const amounts: Record<ShiftRowKey, number> = {
    nonac: p(hall('nonac')?.amount) - p(hall('nonac')?.extra), ac: p(hall('ac')?.amount) - p(hall('ac')?.extra), extra: extraP,
    online: p(m.onlineAmount), cash: p(m.cashAmount), opening: p(r.openingCash), expenses: p(r.expensesTotal), nextOpening: p(r.nextOpening),
  };
  const all: ShiftRow[] = SHIFT_ROWS
    .filter((k) => k !== 'expenses' || r.expensesTotal !== null) // waiters cannot see the hotel's expenses
    .map((k) => ({ key: k, amount: amounts[k] / 100, ...setup.rows[k], ...(k === 'ac' || k === 'nonac' ? { thalis: hall(k)?.thalis ?? 0 } : {}), ...(k === 'nextOpening' && r.nextOpening == null ? { notSet: true } : {}) }));
  const total = (op: ShiftOp) => all.filter((x) => x.op === op).reduce((s, x) => s + p(x.amount), 0);
  return {
    /** Shown rows, a line between the groups: halls and extras | payments | opening, expenses, next shift. */
    groups: GROUPS.map((g) => all.filter((x) => x.show && g.includes(x.key))),
    final: (total('+') - total('-')) / 100,
    /** Expenses should be subtracted but this person cannot see them: the final amount is before expenses. */
    beforeExpenses: r.expensesTotal === null && setup.rows.expenses.op !== '',
  };
}
