import { inr } from '../utils/format';

/** Money that always stays on one line inside its box: the longer the amount, the smaller the text. `small`: narrow boxes (3 in a row). */
export function Amount({ n, small = false }: { n: number; small?: boolean }) {
  const s = inr(n), l = s.length;
  const size = small ? (l > 10 ? 'text-[11px]' : l > 8 ? 'text-xs' : l > 6 ? 'text-sm' : 'text-base') : l > 11 ? 'text-base' : l > 8 ? 'text-lg' : 'text-xl sm:text-2xl';
  return <span className={`whitespace-nowrap tabular-nums ${size}`}>{s}</span>;
}
