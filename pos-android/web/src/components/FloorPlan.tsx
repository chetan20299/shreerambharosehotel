import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '../i18n';
import { setFocusMode } from '../hooks';
import { api } from '../services/api';
import { Field, Modal, Spinner, useUi } from './ui';
import { FixtureIcon, TableIcon, type TableLook } from './FloorIcons';

/** Merged bills (one bill over several tables) are marked in this colour everywhere. */
export const MERGE_COLOR = '#4F46E5';
import { FIXTURE_TYPES, mergeGroups, slotsAt, tableOrderNo, type Fixture, type FixtureType, type HallLayout, type LayoutTable, type PriceCategory, type TablesData } from '../types';

const SEATS = [2, 4, 6, 8] as const;
const ZOOMS = [2.25, 2.75, 3.25, 3.75, 4.25, 5, 5.75, 6.5]; // block size in rem (manual zoom, finer steps)
const ZOOM_KEY = 'srbh.layoutZoom';
/** Equal space between all blocks and around the plan (px). Walls reach across GAP to join into a line. */
const GAP = 8, PAD = 14;
type Sel = { kind: 'table' | 'fixture'; id: string };
/** Editing tool: select/move, place a table with N seats, or place an element. */
type Tool = { kind: 'select' } | { kind: 'table'; seats: 2 | 4 | 6 | 8 } | { kind: 'fixture'; type: FixtureType };
const newId = (p: string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Quarter turns (0–3, clockwise) of the plan on screen. Data stays as saved; only the view turns. */
type Rot = 0 | 1 | 2 | 3;
const ROT_KEY = 'srbh.layoutRot';
/** Saved block (x, y) → block on screen for rotation r (C×R = saved columns × rows). */
export const rotPt = (x: number, y: number, C: number, R: number, r: Rot): [number, number] =>
  r === 0 ? [x, y] : r === 1 ? [R - 1 - y, x] : r === 2 ? [C - 1 - x, R - 1 - y] : [y, C - 1 - x];
/** Block on screen → saved block (inverse of rotPt). */
export const unrotPt = (dx: number, dy: number, C: number, R: number, r: Rot): [number, number] =>
  r === 0 ? [dx, dy] : r === 1 ? [dy, R - 1 - dx] : r === 2 ? [C - 1 - dx, R - 1 - dy] : [C - 1 - dy, dx];
/** Openings drawn inside a wall line when they sit between walls. */
const IN_WALL: FixtureType[] = ['door', 'window'];
const WALL_COLOR = '#5D4037';

/** Grid size actually needed: the stored size, grown to fit every placed item. */
function gridSize(h: HallLayout) {
  let cols = h.cols, rows = h.rows;
  for (const p of [...h.tables, ...h.fixtures]) { cols = Math.max(cols, p.x + 1); rows = Math.max(rows, p.y + 1); }
  return { cols, rows };
}
/** Next free table number T1, T2, … in this hall (each hall starts at T1; the hall is shown with the table everywhere). */
export function nextTableLabel(labels: string[]) {
  const used = new Set(labels.map((l) => l.trim().toUpperCase()));
  let n = 1;
  while (used.has(`T${n}`)) n++;
  return `T${n}`;
}

/**
 * Floor plan of one hall. Waiters tap a table (free → new order; busy → its bill / free it).
 * Admin "Edit layout": choose a tool in the palette (table 2/4/6/8 seats, entry, exit, desk, wash basin, kitchen,
 * toilet, stairs, …, or a custom named element) and tap empty blocks to place it; the Select tool moves, renames
 * or removes items. Every element shows its name. Saved with one request.
 */
export function FloorPlan({ hall, data, isAdmin, userId, onTable, onSaved, picked = [] }: {
  hall: PriceCategory; data: TablesData; isAdmin: boolean; userId: string;
  onTable: (t: LayoutTable) => void; onSaved: () => void;
  /** Tables picked to merge before ordering (highlighted with a tick). */
  picked?: string[];
}) {
  const groups = useMemo(() => mergeGroups(data.status), [data.status]);
  const { t } = useI18n();
  const { toast, confirm, errorText } = useUi();
  const [edit, setEdit] = useState(false);
  const [draft, setDraft] = useState<HallLayout | null>(null);
  const [sel, setSel] = useState<Sel | null>(null);
  const [tool, setTool] = useState<Tool>({ kind: 'select' });
  const [tableForm, setTableForm] = useState<LayoutTable | null>(null);
  const [nameForm, setNameForm] = useState<{ id?: string; type: FixtureType; label: string; x: number; y: number } | null>(null);
  const [saving, setSaving] = useState(false);
  // Zoom is remembered per user on this phone/browser: the plan always opens at the size they chose.
  const zoomKey = `${ZOOM_KEY}.${userId}`;
  const [userZoom, setUserZoom] = useState<number | null>(() => {
    try { const z = Number(localStorage.getItem(`${ZOOM_KEY}.${userId}`)); if (ZOOMS.includes(z)) return z; } catch { /* ignore */ }
    return null;
  });
  // Rotation is remembered per user and hall in this browser (like zoom): the plan always opens the way they turned it.
  const rotKey = `${ROT_KEY}.${userId}.${hall}`;
  const readRot = (): Rot => { try { const r = Number(localStorage.getItem(rotKey)); return ([0, 1, 2, 3].includes(r) ? r : 0) as Rot; } catch { return 0; } };
  const [rot, setRot] = useState<Rot>(readRot);
  useEffect(() => setRot(readRot()), [rotKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const rotate = () => { const n = ((rot + 1) % 4) as Rot; try { localStorage.setItem(rotKey, String(n)); } catch { /* ignore */ } setRot(n); setSel(null); };
  const planRef = useRef<HTMLDivElement>(null);
  const [planWidth, setPlanWidth] = useState(0);
  useLayoutEffect(() => {
    const measure = () => setPlanWidth(planRef.current?.clientWidth ?? 0);
    measure();
    addEventListener('resize', measure);
    return () => removeEventListener('resize', measure);
  }, [edit]);
  useEffect(() => { setFocusMode(edit); return () => setFocusMode(false); }, [edit]);
  useEffect(() => { setEdit(false); setDraft(null); setSel(null); }, [hall]);

  const saved = data.layout.halls[hall];
  const view = edit && draft ? draft : saved;
  const { cols, rows } = gridSize(view); // saved size (columns × rows)
  const [dcols, drows] = rot % 2 ? [rows, cols] : [cols, rows]; // size on screen
  const remPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  // Fit: blocks exactly fill the plan width (36–96 px each; a wider hall pans sideways). +/− switch to fixed sizes.
  // Blocks 1.5x the old size (54–144 px): easy to tap on phones; a wide hall pans sideways.
  const fitPx = Math.max(54, Math.min(144, Math.floor((planWidth - 2 * PAD - (dcols - 1) * GAP) / dcols)));
  const cellPx = userZoom ? userZoom * remPx : fitPx;
  const zoom = userZoom ?? ZOOMS.reduce((a, z) => (Math.abs(z * remPx - fitPx) < Math.abs(a * remPx - fitPx) ? z : a), ZOOMS[0]!);
  const roomy = cellPx >= 56; // room for the status line under each table
  const setZoomLevel = (dir: 1 | -1) => {
    const n = ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, ZOOMS.indexOf(zoom) + dir))]!;
    try { localStorage.setItem(zoomKey, String(n)); } catch { /* ignore */ }
    setUserZoom(n);
  };
  const fitToScreen = () => { try { localStorage.removeItem(zoomKey); } catch { /* ignore */ } setUserZoom(null); };
  const dirty = edit && !!draft && JSON.stringify(draft) !== JSON.stringify(saved);
  const cellMap = useMemo(() => {
    const m = new Map<string, { kind: 'table'; item: LayoutTable } | { kind: 'fixture'; item: Fixture }>();
    const at = (p: { x: number; y: number }) => rotPt(p.x, p.y, cols, rows, rot).join(':'); // screen position
    view.tables.forEach((x) => m.set(at(x), { kind: 'table', item: x }));
    view.fixtures.forEach((x) => m.set(at(x), { kind: 'fixture', item: x }));
    return m;
  }, [view, rot, cols, rows]);
  const lookOf = (tb: LayoutTable): TableLook => { const s = slotsAt(data.status, tb.id); return !s.length ? 'free' : s.some((b) => b.waiterId === userId) ? 'mine' : 'busy'; };
  const busyCount = saved.tables.filter((x) => slotsAt(data.status, x.id).length).length;
  const fixtureName = (f: Pick<Fixture, 'type' | 'label'>) => f.label || t(`fixture.${f.type}`);
  const allLabels = () => (draft?.tables ?? []).map((x) => x.label); // numbers are per hall
  const labelTaken = (label: string, id?: string) => (draft?.tables ?? [])
    .some((x) => x.id !== id && x.label.trim().toLowerCase() === label.trim().toLowerCase());

  // ---------- admin editing (draft of this hall, saved with one PUT of the whole layout) ----------
  const update = (fn: (d: HallLayout) => void) => setDraft((d) => { if (!d) return d; const c = structuredClone(d); fn(c); return c; });
  const startEdit = () => { setDraft(structuredClone(saved)); setEdit(true); setSel(null); setTool({ kind: 'select' }); };
  const finishEdit = async () => {
    if (dirty && !(await confirm({ title: t('tables.unsaved'), confirmText: t('tables.done'), danger: true }))) return;
    setEdit(false); setDraft(null); setSel(null);
  };
  const save = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const size = gridSize(draft);
      await api('/layout', { method: 'PUT', body: { halls: { ...data.layout.halls, [hall]: { ...draft, ...size } } } });
      toast(t('tables.layoutSaved'), 'success'); setEdit(false); setDraft(null); setSel(null); onSaved();
    } catch (e) { toast(errorText(e), 'error'); } finally { setSaving(false); }
  };
  const resize = (sc: number, sr: number) => {
    const [dc, dr] = rot % 2 ? [sr, sc] : [sc, sr]; // "add row" = a row on screen, whatever the rotation
    const nc = Math.max(3, cols + dc), nr = Math.max(3, rows + dr);
    if ([...view.tables, ...view.fixtures].some((p) => p.x >= nc || p.y >= nr)) { toast(t('layout.notEmpty'), 'error'); return; }
    update((d) => { d.cols = Math.min(40, nc); d.rows = Math.min(60, nr); });
  };
  /** Wall all around: fills the empty blocks on the outer edge (doors, entries and tables on the edge stay). */
  const wallAround = () => update((d) => {
    const taken = new Set([...d.tables, ...d.fixtures].map((p) => `${p.x}:${p.y}`));
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      if ((x === 0 || y === 0 || x === cols - 1 || y === rows - 1) && !taken.has(`${x}:${y}`)) d.fixtures.push({ id: newId('w'), type: 'wall', x, y });
    }
  });
  const grow = (d: HallLayout, x: number, y: number) => { d.cols = Math.min(40, Math.max(cols, x + 2)); d.rows = Math.min(60, Math.max(rows, y + 2)); };
  const tapCell = (sx: number, sy: number) => {
    const hit = cellMap.get(`${sx}:${sy}`);
    const [x, y] = unrotPt(sx, sy, cols, rows, rot); // where it is saved
    if (hit) { setSel(sel?.id === hit.item.id ? null : { kind: hit.kind, id: hit.item.id }); return; }
    if (sel) { // move the selected item here; the grid grows when the last row/column is used
      update((d) => { const it = (sel.kind === 'table' ? d.tables : d.fixtures).find((i) => i.id === sel.id); if (it) { it.x = x; it.y = y; } grow(d, x, y); });
      setSel(null);
      return;
    }
    if (tool.kind === 'table') update((d) => { d.tables.push({ id: newId('t'), label: nextTableLabel([...allLabels(), ...d.tables.map((q) => q.label)]), seats: tool.seats, x, y }); grow(d, x, y); });
    else if (tool.kind === 'fixture') {
      if (tool.type === 'custom') setNameForm({ type: 'custom', label: '', x, y });
      else update((d) => { d.fixtures.push({ id: newId('f'), type: tool.type, x, y }); grow(d, x, y); });
    }
  };
  const saveTable = () => {
    const f = tableForm!;
    const label = f.label.trim().slice(0, 12);
    if (!label || labelTaken(label, f.id)) return;
    update((d) => { const x = d.tables.find((i) => i.id === f.id)!; x.label = label; x.seats = f.seats; });
    setTableForm(null); setSel(null);
  };
  const saveName = () => {
    const f = nameForm!;
    const label = f.label.trim().slice(0, 20);
    if (f.type === 'custom' && !label) return;
    update((d) => {
      if (f.id) { const x = d.fixtures.find((i) => i.id === f.id)!; if (label) x.label = label; else delete x.label; }
      else { d.fixtures.push({ id: newId('f'), type: f.type, x: f.x, y: f.y, ...(label ? { label } : {}) }); grow(d, f.x, f.y); }
    });
    setNameForm(null); setSel(null);
  };
  const removeSelected = async () => {
    if (!sel || !draft) return;
    if (sel.kind === 'table') {
      const tb = draft.tables.find((x) => x.id === sel.id)!;
      if (slotsAt(data.status, tb.id).length) { toast(t('tables.busyNoDelete', { table: tb.label }), 'error'); return; }
      if (!(await confirm({ title: t('tables.deleteConfirm', { table: tb.label }), danger: true, confirmText: t('common.delete') }))) return;
      update((d) => { d.tables = d.tables.filter((x) => x.id !== sel.id); });
    } else update((d) => { d.fixtures = d.fixtures.filter((x) => x.id !== sel.id); });
    setSel(null);
  };
  const selTable = sel?.kind === 'table' ? draft?.tables.find((x) => x.id === sel.id) : undefined;
  const selFixture = sel?.kind === 'fixture' ? draft?.fixtures.find((x) => x.id === sel.id) : undefined;
  const selName = selTable ? selTable.label : selFixture ? fixtureName(selFixture) : '';
  const toolName = tool.kind === 'table' ? t('layout.toolTable', { n: tool.seats }) : tool.kind === 'fixture' ? t(`fixture.${tool.type}`) : '';

  // ---------- cells ----------
  const cellRem = `${cellPx}px`;
  const cells: ReactNode[] = [];
  const th = Math.min(16, Math.max(6, Math.round(cellPx * 0.24))); // wall thickness (slim on big screens)
  const kindAt = (x: number, y: number) => { const c = cellMap.get(`${x}:${y}`); return c?.kind === 'fixture' ? c.item.type : c ? 'table' : null; };
  /**
   * Wall / door / window as a line: per axis, a side reaches into the gap toward a connected neighbour.
   * Both sides connected → full line; one side → to the middle (a clean L at corners) or the full block when
   * nothing crosses it; nothing at all → a full line (vertical on the left/right edge, else horizontal).
   */
  const line = (x: number, y: number, joins: (k: string | null) => boolean) => {
    const L = joins(kindAt(x - 1, y)), R = joins(kindAt(x + 1, y)), U = joins(kindAt(x, y - 1)), D = joins(kindAt(x, y + 1));
    const h = L || R, v = U || D, half = GAP / 2, mid = `calc(50% - ${th / 2}px)`;
    const segs: React.CSSProperties[] = [];
    const horiz = h || (!v && !(x === 0 || x === dcols - 1));
    const vert = v || (!h && !horiz);
    if (horiz) {
      const left = L ? -half : h && !L && v ? `calc(50% - ${th / 2}px)` : 0;
      const right = R ? -half : h && !R && v ? `calc(50% - ${th / 2}px)` : 0;
      segs.push({ left, right, top: mid, height: th });
    }
    if (vert) {
      const top = U ? -half : v && !U && h ? `calc(50% - ${th / 2}px)` : 0;
      const bottom = D ? -half : v && !D && h ? `calc(50% - ${th / 2}px)` : 0;
      segs.push({ top, bottom, left: mid, width: th });
    }
    return { segs, along: horiz && !vert ? 'h' : vert && !horiz ? 'v' : 'both' as const };
  };
  const wallJoins = (k: string | null) => !!k && k !== 'table'; // walls meet walls, doors, windows, counters…
  const openingJoins = (k: string | null) => k === 'wall' || (!!k && IN_WALL.includes(k as FixtureType));
  for (let y = 0; y < drows; y++) for (let x = 0; x < dcols; x++) {
    const hit = cellMap.get(`${x}:${y}`);
    const style = { gridColumn: x + 1, gridRow: y + 1 };
    if (hit?.kind === 'table') {
      const tb = hit.item, look = lookOf(tb), slots = edit ? [] : slotsAt(data.status, tb.id), busy = slots[0];
      const split = slots.length > 1, group = busy?.group, g = group ? groups.get(busy!.orderId) : undefined, color = g?.color ?? MERGE_COLOR;
      const isPicked = picked.includes(tb.id);
      cells.push(
        <button key={`t${tb.id}`} style={{ ...style, ...(group ? { outline: `3px solid ${color}`, outlineOffset: -1 } : isPicked ? { outline: `3px dashed ${MERGE_COLOR}`, outlineOffset: -1 } : {}) }} data-testid={`table-${tb.label}`} onClick={() => (edit ? tapCell(x, y) : onTable(tb))}
          aria-label={`${t('common.table')} ${tb.label} · ${t('tables.seats', { n: tb.seats })} · ${busy ? `${t('tables.occupied')} · ${busy.waiterName}` : t('tables.available')}${split ? ` · ${t('tables.splitInto', { n: slots.length })}` : ''}${group ? ` · ${t('tables.mergedWith', { tables: group })}` : ''}`}
          className={`relative rounded-xl p-0.5 ${roomy ? 'pb-2.5' : ''} transition active:scale-95 ${sel?.id === tb.id ? 'ring-4 ring-primary bg-primary-soft' : 'hover:bg-white/80'}`}>
          <span className="plan-shadow block h-full w-full"><TableIcon look={edit ? 'free' : look} label={tb.label} seats={tb.seats} /></span>
          {/* Split table: its part letters; merged bill: link badge */}
          {split && <span className="absolute -top-2 -right-2 z-10 whitespace-nowrap rounded-full bg-ink px-1.5 text-xs font-extrabold leading-5 text-white shadow ring-2 ring-white" title={slots.map((p) => p.seat).join(' · ')} data-testid="split-badge">✂{slots.length}</span>}
          {/* Merged group: its own colour + number (🔗1, 🔗2 …) on every table of the group */}
          {group && <span className="absolute -top-2 -left-2 z-10 whitespace-nowrap rounded-full px-1.5 text-xs font-extrabold leading-5 text-white shadow ring-2 ring-white" style={{ background: color }} data-testid="merge-badge">🔗{g?.n ?? ''}</span>}
          {isPicked && <span className="absolute -top-2 -left-2 z-10 grid h-6 w-6 place-items-center rounded-full text-xs font-extrabold text-white shadow ring-1 ring-white" style={{ background: MERGE_COLOR }} data-testid="picked-badge">✓</span>}
          {roomy && <span className="absolute inset-x-0 bottom-0 text-center text-[11px] leading-none font-bold truncate px-0.5" style={{ color: group ? color : undefined }}>
            {edit ? t('tables.seats', { n: tb.seats }) : group ? `🔗 ${group}` : split ? t('tables.splitInto', { n: slots.length }) : busy ? `${tableOrderNo(busy)} · ${busy.waiterName}` : <span className="text-muted">{t('tables.available')}</span>}</span>}
        </button>,
      );
    } else if (hit?.kind === 'fixture' && hit.item.type === 'wall') {
      const f = hit.item, { segs } = line(x, y, wallJoins);
      cells.push(
        <button key={`w${f.id}`} style={style} disabled={!edit} onClick={() => tapCell(x, y)} aria-label={t('fixture.wall')} title={t('fixture.wall')} data-testid="fixture-wall"
          className={`plan-item relative rounded ${sel?.id === f.id ? 'ring-4 ring-primary z-10' : ''}`}>
          {/* Square ends + shading across the thickness: joined blocks read as one continuous wall */}
          {segs.map((st, i) => <span key={i} className="absolute" style={{ ...st, background: `linear-gradient(${'height' in st ? 'to bottom' : 'to right'}, #8D6E63, ${WALL_COLOR} 45%, #3E2723)` }} />)}
        </button>,
      );
    } else if (hit?.kind === 'fixture' && IN_WALL.includes(hit.item.type) && [[-1, 0], [1, 0], [0, -1], [0, 1]].some(([dx, dy]) => openingJoins(kindAt(x + dx!, y + dy!)))) {
      // Door / window between walls: drawn across the whole wall gap (not a small icon)
      const f = hit.item, { segs } = line(x, y, openingJoins), door = f.type === 'door';
      cells.push(
        <button key={`o${f.id}`} style={style} disabled={!edit} onClick={() => tapCell(x, y)} aria-label={fixtureName(f)} title={fixtureName(f)} data-testid={`fixture-${f.type}`}
          className={`plan-item relative rounded ${sel?.id === f.id ? 'ring-4 ring-primary z-10' : ''}`}>
          {/* Opening drawn thicker than the wall, with its icon in a round badge in the middle → easy to spot */}
          {segs.map((st, i) => {
            const th2 = Math.min(24, Math.round(th * 1.5)), horiz = 'height' in st;
            const thick = horiz ? { height: th2, top: `calc(50% - ${th2 / 2}px)` } : { width: th2, left: `calc(50% - ${th2 / 2}px)` };
            return <span key={i} className="absolute rounded-[2px]" style={{ ...st, ...thick,
              background: door ? `linear-gradient(${horiz ? 'to bottom' : 'to right'}, #E8B577, #C8873A)` : `repeating-linear-gradient(${horiz ? '90deg' : '0deg'}, #E1F5FE 0 5px, #4FC3F7 5px 7px)`,
              border: `2px solid ${door ? '#8D5524' : '#0277BD'}` }} />;
          })}
          <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white p-0.5 shadow ring-2 ring-white"
            style={{ width: Math.max(20, Math.min(cellPx * 0.55, 32)), height: Math.max(20, Math.min(cellPx * 0.55, 32)) }}><FixtureIcon type={f.type} /></span>
        </button>,
      );
    } else if (hit?.kind === 'fixture') {
      const f = hit.item;
      cells.push(
        <button key={`f${f.id}`} style={style} disabled={!edit} onClick={() => tapCell(x, y)} aria-label={fixtureName(f)} title={fixtureName(f)} data-testid={`fixture-${f.type}`}
          className={`plan-item plan-shadow relative rounded-xl p-0.5 ${sel?.id === f.id ? 'ring-4 ring-primary' : ''}`}>
          {/* Icon as large as a table (recognised at a glance); name as a caption on it (always for custom names) */}
          <FixtureIcon type={f.type} />
          {(cellPx >= 48 || f.label) && <span className="absolute inset-x-0.5 bottom-0.5 rounded bg-white/90 text-center text-[10px] leading-tight font-bold text-ink truncate px-0.5">{fixtureName(f)}</span>}
        </button>,
      );
    } else if (edit) {
      cells.push(
        <button key={`e${x}-${y}`} style={style} onClick={() => tapCell(x, y)} data-testid="empty-cell" aria-label={`${t('layout.addHere')} (${x + 1}, ${y + 1})`}
          className={`rounded-lg border-2 border-dashed text-lg font-bold transition ${sel || tool.kind !== 'select' ? 'border-primary/60 bg-primary-soft/40 text-primary/70' : 'border-line text-line hover:border-primary/40 hover:bg-white'}`}>
          {sel ? '↘' : tool.kind !== 'select' ? '+' : ''}</button>,
      );
    }
  }

  const toolBtn = (active: boolean) => `shrink-0 flex flex-col items-center justify-center gap-0.5 rounded-xl border px-2 py-1 min-w-[4.25rem] min-h-[3.75rem] text-[11px] font-semibold leading-tight ${active ? 'border-primary bg-primary-soft text-primary ring-2 ring-primary/40' : 'border-line bg-white text-ink'}`;

  return (
    <div className={edit ? 'pb-16 md:pb-0' : ''}>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <span className="text-sm font-semibold text-muted" data-testid="tables-free-count">
          {edit ? t('layout.size', { cols: dcols, rows: drows }) : t('tables.freeCount', { free: saved.tables.length - busyCount, total: saved.tables.length })}</span>
        <div className="flex gap-1">
          {isAdmin && !edit && <button className="btn-ghost !min-h-10 bg-white" onClick={startEdit} disabled={!navigator.onLine} data-testid="edit-layout">✏️ {t('tables.editLayout')}</button>}
          <button className="btn-ghost !min-h-10 !px-3 bg-white" onClick={rotate} aria-label={t('layout.rotate')} title={t('layout.rotate')} data-testid="rotate-layout">⟳ {rot * 90}°</button>
          <button className={`btn-ghost !min-h-10 !px-3 text-xs ${userZoom === null ? 'bg-primary-soft border-primary text-primary' : 'bg-white'}`} onClick={fitToScreen} aria-pressed={userZoom === null}>⤢ {t('layout.fit')}</button>
          <button className="btn-ghost !min-h-10 !min-w-10 !px-0 bg-white" onClick={() => setZoomLevel(-1)} aria-label={t('layout.zoomOut')} disabled={zoom === ZOOMS[0]}>－</button>
          <button className="btn-ghost !min-h-10 !min-w-10 !px-0 bg-white" onClick={() => setZoomLevel(1)} aria-label={t('layout.zoomIn')} disabled={zoom === ZOOMS.at(-1)}>＋</button>
        </div>
      </div>

      {edit && (
        <div className="card p-2 mb-2 border-accent bg-accent-soft/40 space-y-2" data-testid="layout-toolbar">
          {sel ? (
            <>
              <p className="text-sm font-semibold">✋ {t('layout.moveHint', { name: selName })}</p>
              <div className="flex flex-wrap gap-2 [&>button]:!min-h-10 [&>button]:!py-1 [&>button]:text-sm">
                {selTable && <button className="btn-ghost bg-white" onClick={() => setTableForm({ ...selTable })} data-testid="edit-selected">✏️ {t('common.edit')}</button>}
                {selFixture && <button className="btn-ghost bg-white" onClick={() => setNameForm({ id: selFixture.id, type: selFixture.type, label: selFixture.label ?? '', x: selFixture.x, y: selFixture.y })} data-testid="rename-selected">✏️ {t('layout.rename')}</button>}
                <button className="btn-ghost bg-white text-error" onClick={removeSelected} data-testid="remove-selected">🗑️ {t('layout.remove')}</button>
                <button className="btn-ghost bg-white" onClick={() => setSel(null)}>{t('common.cancel')}</button>
              </div>
            </>
          ) : (
            <>
              <p className="text-sm font-semibold">{tool.kind === 'select' ? `👆 ${t('layout.pickTool')}` : `➕ ${t('layout.placeHint', { name: toolName })}`}</p>
              {/* Palette: what a tap on an empty block places */}
              <div className="flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1 [scrollbar-width:thin]" role="radiogroup" aria-label={t('layout.tools')} data-testid="layout-palette">
                <button type="button" role="radio" aria-checked={tool.kind === 'select'} className={toolBtn(tool.kind === 'select')} onClick={() => setTool({ kind: 'select' })} data-testid="tool-select">
                  <span className="text-xl leading-none" aria-hidden>👆</span>{t('layout.toolSelect')}</button>
                {SEATS.map((n) => (
                  <button key={n} type="button" role="radio" aria-checked={tool.kind === 'table' && tool.seats === n} className={toolBtn(tool.kind === 'table' && tool.seats === n)} onClick={() => setTool({ kind: 'table', seats: n })} data-testid={`tool-table-${n}`}>
                    <span className="h-7 w-7"><TableIcon look="free" label="" seats={n} /></span>{t('layout.toolTable', { n })}</button>
                ))}
                {FIXTURE_TYPES.map((f) => (
                  <button key={f} type="button" role="radio" aria-checked={tool.kind === 'fixture' && tool.type === f} className={toolBtn(tool.kind === 'fixture' && tool.type === f)} onClick={() => setTool({ kind: 'fixture', type: f })} data-testid={`tool-${f}`}>
                    <span className="h-7 w-7"><FixtureIcon type={f} /></span>{t(`fixture.${f}`)}</button>
                ))}
              </div>
              <div className="flex gap-2 overflow-x-auto [&>button]:shrink-0 [&>button]:whitespace-nowrap [&>button]:!min-h-10 [&>button]:!py-1 [&>button]:text-sm">
                <button className="btn-ghost bg-white" onClick={wallAround} data-testid="wall-around">🧱 {t('layout.wallAround')}</button>
                <button className="btn-ghost bg-white" onClick={() => resize(0, 1)} data-testid="add-row">＋ {t('layout.addRow')}</button>
                <button className="btn-ghost bg-white" onClick={() => resize(1, 0)} data-testid="add-col">＋ {t('layout.addCol')}</button>
                <button className="btn-ghost bg-white" onClick={() => resize(0, -1)}>－ {t('layout.removeRow')}</button>
                <button className="btn-ghost bg-white" onClick={() => resize(-1, 0)}>－ {t('layout.removeCol')}</button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Floor plan: fits the space between the header and the bottom bar; scrolls inside (both ways) when larger */}
      <div ref={planRef} className={`card overflow-auto overscroll-contain min-h-[16rem] shadow-[inset_0_2px_10px_rgba(43,29,20,.08)] ${edit
        ? 'ring-2 ring-accent max-h-[calc(100dvh-var(--bottom-bar)-21rem)] md:max-h-[calc(100dvh-20rem)]'
        : 'max-h-[calc(100dvh-var(--bottom-bar)-15.5rem)] md:max-h-[calc(100dvh-14rem)]'}`} data-testid="floor-plan">
        <div className="grid w-max min-w-full"
          style={{
            gridTemplateColumns: `repeat(${dcols}, ${cellRem})`, gridTemplateRows: `repeat(${drows}, ${cellRem})`,
            // Floor tiles lined up with the blocks (warm cream, thin grout lines)
            backgroundColor: edit ? undefined : '#FBF3E4',
            backgroundImage: edit ? undefined : 'linear-gradient(#EADBC2 1px, transparent 1px), linear-gradient(90deg, #EADBC2 1px, transparent 1px)',
            gap: GAP, padding: PAD,
            backgroundSize: `calc(${cellRem} + ${GAP}px) calc(${cellRem} + ${GAP}px)`, backgroundPosition: `${PAD - GAP / 2}px ${PAD - GAP / 2}px`,
          }}>
          {cells}
        </div>
        {!view.tables.length && !edit && <div className="p-6 text-center text-muted">{isAdmin ? t('tables.noneAdmin') : t('tables.none')}</div>}
      </div>

      {/* Legend */}
      {!edit && (
        <div className="mt-2 flex flex-wrap gap-1.5 text-xs sm:text-sm [&>span]:rounded-full [&>span]:border [&>span]:border-line [&>span]:bg-white [&>span]:py-0.5 [&>span]:pl-1 [&>span]:pr-2.5">
          {(['free', 'mine', 'busy'] as const).map((s) => <span key={s} className="flex items-center gap-1.5"><span className="h-6 w-6"><TableIcon look={s} label="" seats={4} /></span>{t(`tables.look.${s}`)}</span>)}
          <span className="flex items-center gap-1.5"><span className="rounded-full bg-ink px-1 text-[10px] font-extrabold leading-4 text-white">✂2</span>{t('tables.look.split')}</span>
          {groups.size === 0 && <span className="flex items-center gap-1.5"><span className="grid h-5 w-5 place-items-center rounded-full text-[11px] text-white" style={{ background: MERGE_COLOR }}>🔗</span>{t('tables.look.merged')}</span>}
          {/* Each merged group: number + its tables, in its colour → which tables belong together */}
          {[...groups.values()].map((g) => (
            <span key={g.n} className="flex items-center gap-1.5 font-semibold" style={{ borderColor: g.color, color: g.color }} data-testid={`legend-group-${g.n}`}>
              <span className="rounded-full px-1 text-[10px] font-extrabold leading-4 text-white" style={{ background: g.color }}>🔗{g.n}</span>{g.label}</span>))}
          {[...new Set(saved.fixtures.filter((f) => f.type !== 'wall').map((f) => f.type))].map((ft) => (
            <span key={ft} className="flex items-center gap-1.5"><span className="h-6 w-6"><FixtureIcon type={ft} /></span>{t(`fixture.${ft}`)}</span>))}
        </div>
      )}

      {/* Edit mode: Done / Save docked at the bottom on phones */}
      {edit && (
        <div className="fixed inset-x-0 bottom-0 z-30 bg-card border-t border-line p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:static md:mt-3 md:border-0 md:bg-transparent md:p-0">
          <div className="flex gap-2 max-w-md mx-auto md:mx-0">
            <button className="btn-ghost flex-1 md:flex-none" onClick={finishEdit}>{t('tables.done')}</button>
            <button className="btn-primary flex-[2] md:flex-none" disabled={!dirty || saving} onClick={save} data-testid="save-layout">{saving ? <Spinner /> : '💾'} {t('tables.saveLayout')}</button>
          </div>
        </div>
      )}

      <Modal open={!!tableForm} onClose={() => setTableForm(null)} title={t('tables.editTable')}
        footer={<><button className="btn-ghost" onClick={() => setTableForm(null)}>{t('common.cancel')}</button>
          <button className="btn-primary" disabled={!tableForm?.label.trim() || labelTaken(tableForm.label, tableForm.id)} onClick={saveTable} data-testid="table-save">{t('common.save')}</button></>}>
        {tableForm && <>
          <Field label={t('tables.number')} hint={tableForm.label && labelTaken(tableForm.label, tableForm.id) ? t('tables.numberTaken') : undefined}>
            <input className="input text-xl font-bold" maxLength={12} value={tableForm.label} onChange={(e) => setTableForm({ ...tableForm, label: e.target.value.toUpperCase() })} data-testid="table-label" />
          </Field>
          <span className="label">{t('tables.seatsLabel')}</span>
          <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label={t('tables.seatsLabel')}>
            {SEATS.map((n) => (
              <button key={n} type="button" role="radio" aria-checked={tableForm.seats === n} onClick={() => setTableForm({ ...tableForm, seats: n })} data-testid={`seats-${n}`}
                className={`rounded-xl border p-1 flex flex-col items-center gap-1 font-bold ${tableForm.seats === n ? 'border-primary bg-primary-soft text-primary' : 'border-line bg-white'}`}>
                <span className="h-10 w-10"><TableIcon look="free" label="" seats={n} /></span>{n}
              </button>
            ))}
          </div>
        </>}
      </Modal>

      <Modal open={!!nameForm} onClose={() => setNameForm(null)} title={nameForm?.type === 'custom' ? t('layout.customTitle') : t('layout.rename')}
        footer={<><button className="btn-ghost" onClick={() => setNameForm(null)}>{t('common.cancel')}</button>
          <button className="btn-primary" disabled={nameForm?.type === 'custom' && !nameForm.label.trim()} onClick={saveName} data-testid="name-save">{t('common.save')}</button></>}>
        {nameForm && <>
          <div className="flex items-center gap-3 mb-3"><span className="h-12 w-12 shrink-0"><FixtureIcon type={nameForm.type} /></span>
            <p className="text-sm text-muted">{nameForm.type === 'custom' ? t('layout.customHelp') : t('layout.renameHelp', { name: t(`fixture.${nameForm.type}`) })}</p></div>
          <Field label={t('common.name')}>
            <input className="input text-lg font-semibold" maxLength={20} autoFocus value={nameForm.label} placeholder={nameForm.type === 'custom' ? t('layout.customPh') : t(`fixture.${nameForm.type}`)}
              onChange={(e) => setNameForm({ ...nameForm, label: e.target.value })} data-testid="name-input" />
          </Field>
        </>}
      </Modal>
    </div>
  );
}
