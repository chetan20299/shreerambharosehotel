import { paidSplitOk } from '../../../functions/src/orders';
import type { Settings, ShiftOp, ShiftReport, ShiftRowKey, ShiftSetup } from '../types';

/**
 * Shift report calculation. The admin chooses per row whether it is shown and whether it is added (+), subtracted (−)
 * or only shown (''). Final amount = everything added − everything subtracted. The slip, the PDF and the screen all use
 * `shiftCalc`, so they can never disagree.
 */
const GROUPS: ShiftRowKey[][] = [['acCash', 'acOnline', 'nonacCash', 'nonacOnline'], ['extraCash', 'extraOnline'], ['cash', 'online'], ['opening'], ['expenses', 'nextOpening'], ['discount', 'guest']];
/** Never part of the sum: that money was not taken (guest bills count 0 in cash and online, discounts are already off). */
export const INFO_ROWS: ShiftRowKey[] = ['discount', 'guest'];
export const SHIFT_ROWS: ShiftRowKey[] = GROUPS.flat();
/** Default: cash that should be in the counter. Thali and extra sales are the same money as cash + online, so they are not added again. */
export const DEFAULT_SHIFT_SETUP: ShiftSetup = {
  rows: {
    acCash: { show: true, op: '' }, acOnline: { show: true, op: '' }, nonacCash: { show: true, op: '' }, nonacOnline: { show: true, op: '' },
    extraCash: { show: true, op: '' }, extraOnline: { show: true, op: '' }, cash: { show: true, op: '+' }, online: { show: true, op: '' },
    opening: { show: true, op: '+' }, expenses: { show: true, op: '-' }, nextOpening: { show: true, op: '-' }, discount: { show: true, op: '' }, guest: { show: true, op: '' },
  },
  details: false,
};
/** Printed names (slips and PDFs are English). */
export const SHIFT_ROW_LABEL: Record<ShiftRowKey, string> = {
  acCash: 'AC Cash', acOnline: 'AC Online', nonacCash: 'Non-AC Cash', nonacOnline: 'Non-AC Online',
  extraCash: 'Extra Cash', extraOnline: 'Extra Online', cash: 'Total Cash', online: 'Total Online',
  opening: 'Opening cash', expenses: 'Expenses', nextOpening: 'Next shift opening', discount: 'Discount', guest: 'Guest bills',
};

/** Saved setup, with anything missing or invalid replaced by the default. */
export function shiftSetup(s: Pick<Settings, 'shiftReport'> | undefined): ShiftSetup {
  const saved = s?.shiftReport, old = saved?.rows as Record<string, ShiftSetup['rows'][ShiftRowKey]> | undefined;
  const row = (k: ShiftRowKey) => {
    const r = saved?.rows?.[k] ?? old?.[k.replace(/Cash|Online/, '')], /* saved before the cash / online split: ac, nonac, extra */ d = DEFAULT_SHIFT_SETUP.rows[k];
    return { show: typeof r?.show === 'boolean' ? r.show : d.show, op: INFO_ROWS.includes(k) ? '' as ShiftOp : (['+', '-', ''] as unknown[]).includes(r?.op) ? r!.op as ShiftOp : d.op };
  };
  return { rows: Object.fromEntries(SHIFT_ROWS.map((k) => [k, row(k)])) as ShiftSetup['rows'], details: saved?.details === true };
}

/** Sales by hall/extra and payments are two views of the same money: adding both counts it twice. */
export const countsTwice = ({ rows }: ShiftSetup) =>
  GROUPS.slice(0, 2).flat().some((k) => rows[k].op === '+') && (['online', 'cash'] as const).some((k) => rows[k].op === '+');

export interface ShiftRow { key: ShiftRowKey; amount: number; op: ShiftOp; show: boolean; thalis?: number; /** Number of bills (discount, guest). */ bills?: number; /** Next shift's cash not entered yet. */ notSet?: boolean }

export function shiftCalc(r: ShiftReport, setup: ShiftSetup) {
  const p = (n: number | null | undefined) => Math.round((n ?? 0) * 100); // paise
  const m = r.summary, hall = (k: 'ac' | 'nonac') => m.byCategory?.find((b) => b.key === k);
  const ac = hall('ac'), nonac = hall('nonac');
  const amounts: Record<ShiftRowKey, number> = {
    acCash: p(ac?.cash) - p(ac?.extraCash), acOnline: p(ac?.online) - p(ac?.extraOnline),
    nonacCash: p(nonac?.cash) - p(nonac?.extraCash), nonacOnline: p(nonac?.online) - p(nonac?.extraOnline),
    extraCash: p(ac?.extraCash) + p(nonac?.extraCash), extraOnline: p(ac?.extraOnline) + p(nonac?.extraOnline),
    online: p(m.onlineAmount), cash: p(m.cashAmount), opening: p(r.openingCash), expenses: p(r.expensesTotal), nextOpening: p(r.nextOpening), discount: p(m.discountAmount), guest: p(m.guestAmount),
  };
  const bills: Partial<Record<ShiftRowKey, number>> = { discount: m.discountOrders ?? 0, guest: m.guestCount ?? 0 };
  const thalis: Partial<Record<ShiftRowKey, number>> = { acCash: ac?.thalisCash ?? 0, acOnline: ac?.thalisOnline ?? 0, nonacCash: nonac?.thalisCash ?? 0, nonacOnline: nonac?.thalisOnline ?? 0 };
  const all: ShiftRow[] = SHIFT_ROWS.map((k) => ({ key: k, amount: amounts[k] / 100, ...setup.rows[k], ...(k in thalis ? { thalis: thalis[k] } : {}), ...(k in bills ? { bills: bills[k] } : {}), ...(k === 'nextOpening' && r.nextOpening == null ? { notSet: true } : {}) }));
  const total = (op: ShiftOp) => all.filter((x) => x.op === op).reduce((s, x) => s + p(x.amount), 0);
  return {
    /** Shown rows, a line between the groups: thalis | extras | payments | opening | what is taken off | not in cash. */
    groups: GROUPS.map((g) => all.filter((x) => x.show && g.includes(x.key))),
    /** Everything added (default: cash + opening). */
    sum: total('+') / 100,
    /** Cash in hand as calculated, then the round off (+ / −) and the final amount. */
    counted: (total('+') - total('-')) / 100,
    adjust: p(r.cashAdjust) / 100,
    final: (total('+') - total('-') + p(r.cashAdjust)) / 100,
    /** Bills from before the cash / online split was kept: the thali and extra rows are not complete. */
    splitMissing: !paidSplitOk({ cashAmount: m.cashAmount ?? 0, onlineAmount: m.onlineAmount ?? 0, byCategory: m.byCategory }),
  };
}
