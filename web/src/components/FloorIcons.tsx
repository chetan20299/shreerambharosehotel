import type { FixtureType } from '../types';

export type TableLook = 'free' | 'busy' | 'mine';
const COLORS: Record<TableLook, { top: string; edge: string; chair: string; text: string }> = {
  free: { top: '#DCEBE4', edge: '#1F5F4A', chair: '#8FB8A6', text: '#1F5F4A' },
  busy: { top: '#B4441B', edge: '#8A3214', chair: '#D9946F', text: '#FFFFFF' },
  mine: { top: '#FBEFD3', edge: '#C98B12', chair: '#E9C77A', text: '#7A4E00' },
};

/** Chair positions along the top/bottom edge for 1, 2 or 3 chairs per side. */
const along = (n: number) => (n === 1 ? [26] : n === 2 ? [15, 37] : [9, 26, 43]);

/** Top-down table with its chairs (2, 4, 6 or 8 seats), coloured by status, table number on top. */
export function TableIcon({ look, label, seats }: { look: TableLook; label: string; seats: number }) {
  const c = COLORS[look];
  const perSide = seats <= 2 ? 1 : seats <= 6 ? (seats === 4 ? 1 : 2) : 3; // top & bottom
  const sides = seats >= 4; // left & right chairs
  const inset = seats <= 2 ? 14 : 8; // a 2-seat table is drawn smaller
  return (
    <svg viewBox="0 0 64 64" className="h-full w-full" aria-hidden="true">
      {along(perSide).map((x) => <rect key={`t${x}`} x={x} y="1" width="12" height="6" rx="3" fill={c.chair} />)}
      {along(perSide).map((x) => <rect key={`b${x}`} x={x} y="57" width="12" height="6" rx="3" fill={c.chair} />)}
      {sides && <><rect x="1" y="26" width="6" height="12" rx="3" fill={c.chair} /><rect x="57" y="26" width="6" height="12" rx="3" fill={c.chair} /></>}
      <rect x={inset} y="8" width={64 - inset * 2} height="48" rx="10" fill={c.top} stroke={c.edge} strokeWidth="3" />
      <text x="32" y={label.length > 3 ? 37 : 39} textAnchor="middle" fontSize={label.length > 4 ? 13 : label.length > 3 ? 16 : 21} fontWeight="800" fill={c.text} fontFamily="Hind Vadodara, system-ui, sans-serif">{label}</text>
    </svg>
  );
}

const FIX: Record<FixtureType, { bg: string; fg: string; path: string }> = {
  entry: { bg: '#DCEBE4', fg: '#1F5F4A', path: 'M14 8h18v48H14zM40 32H58M46 24l-8 8 8 8' },
  exit: { bg: '#F9DEDC', fg: '#C62828', path: 'M14 8h18v48H14zM38 32h20M50 24l8 8-8 8' },
  door: { bg: '#F1E7D8', fg: '#6B4A2B', path: 'M18 8h28v48H18zM38 32h2M18 56h28' },
  kitchen: { bg: '#FBEFD3', fg: '#8A3214', path: 'M14 30h36v18a6 6 0 0 1-6 6H20a6 6 0 0 1-6-6zM10 30h44M24 22c0-4 4-4 4-8M34 22c0-4 4-4 4-8' },
  desk: { bg: '#E3ECF7', fg: '#1D4E89', path: 'M8 26h48v8H8zM12 34v20M52 34v20M22 18h20v8H22zM28 14h8' },
  washbasin: { bg: '#E0F2F1', fg: '#00695C', path: 'M10 30h44a22 22 0 0 1-44 0zM32 30V16h8M40 16v4M26 52h12' },
};

/** Entry / Exit / Desk (cash counter) / Wash basin / Kitchen / Door marker for the floor plan. */
export function FixtureIcon({ type }: { type: FixtureType }) {
  const f = FIX[type];
  return (
    <svg viewBox="0 0 64 64" className="h-full w-full" aria-hidden="true">
      <rect x="2" y="2" width="60" height="60" rx="12" fill={f.bg} />
      <path d={f.path} fill="none" stroke={f.fg} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
