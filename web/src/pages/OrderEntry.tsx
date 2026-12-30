import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { useI18n } from '../i18n';
import { useApi } from '../hooks';
import { api, ApiError } from '../services/api';
import { addPending, toOrderBody } from '../services/offlineQueue';
import { Loader } from '../components/Brand';
import { BackButton, Field, Modal, Spinner, useUi } from '../components/ui';
import { ActionOverlay, pause } from '../components/ActionOverlay';
import { FloorPlan, MERGE_COLOR } from '../components/FloorPlan';
import { POLL } from '../utils/polling';
import { inr, uuid } from '../utils/format';
import { bizNow, shiftIcon, shiftHours, shiftName, shiftPos, useShifts } from '../utils/shift';
import { AskShift } from '../components/ShiftNotice';
import { PrevShiftFirst, useLocks, useShiftReady } from '../components/ShiftLock';
import { hotelNow, openShift, type ShiftDay } from '../../../functions/src/orders';
import { inHall, mergeGroups, PARTS, priceFor, slotsAt, tableOrderNo, type LayoutTable, type TableSlot, type MenuData, type MenuItem, type Order, type PriceCategory, type TablesData } from '../types';

export interface Line { key: string; menuItemId: string; name: string; type: 'fixed' | 'custom'; isThali: boolean; quantity: number; unitPrice: number; description?: string }

/** Display total in paise (server recomputes authoritatively). */
export const cartTotal = (lines: Line[]) => lines.reduce((s, l) => s + Math.round(l.unitPrice * 100) * l.quantity, 0) / 100;

export function validExtra(v: string) {
  const n = Number(v);
  return /^\d+(\.\d{1,2})?$/.test(v.trim()) && n >= 1 && n <= 100000 ? n : null;
}
/** Typed quantity → whole number 0…500 (digits only). */
export const parseQty = (v: string) => Math.min(500, Number(v.replace(/\D/g, '').slice(0, 3)) || 0);

const NO_TABLE = 'none';
const CARRY = 'srbh.draft.carry';

/**
 * New order in 3 steps (all in the URL, so Back works):
 *   /new                       → choose AC Hall / Non-AC Hall (+ opening cash for this shift)
 *   /new?hall=ac               → table layout of that hall (free / busy)
 *   /new?hall=ac&table=<id>    → menu  (table=none: parcel / without table)
 *   …&table=<id>&split=1       → menu for another group at a busy table (split table: part B, C …)
 *   …&table=<id>&join=<id>,<id> → menu for one bill over several free tables (merge before ordering)
 *   /new?add=<orderId>         → add items to an existing bill
 */
export function OrderEntryPage() {
  const [sp] = useSearchParams();
  const { user } = useAuth();
  const { t } = useI18n(), nav = useNavigate(), prev = useShiftReady(user?.role === 'waiter').data?.prev;
  const noTable = sp.get('table') === NO_TABLE && user?.role !== 'admin' && !sp.get('hallOnly'); // waiters: a parcel has the Non-AC price
  const hall = noTable ? 'nonac' : sp.get('hall') === 'ac' ? 'ac' : sp.get('hall') === 'nonac' ? 'nonac' : null;
  const table = sp.get('table');
  if (sp.get('add')) return <MenuStep />;
  if (prev) return <div className="max-w-3xl space-y-4"><h1 className="text-2xl font-bold">{t('tables.newOrder')}</h1><PrevShiftFirst prev={prev} onGo={() => nav(`/shift?date=${prev.date}&shift=${prev.shift}`)} /></div>;
  if (!hall) return <HallStep />;
  if (table === null) return <TableStep hall={hall} />;
  return <MenuStep hall={hall} tableId={table === NO_TABLE ? '' : table} split={sp.get('split') === '1' && table !== NO_TABLE} />;
}

const useTables = () => useApi<TablesData>('/tables', undefined, { poll: POLL.tables, cache: true });

function HallStep() {
  const { t } = useI18n();
  const { user } = useAuth();
  const nav = useNavigate();
  const { data } = useTables();
  useShifts();
  const now = bizNow(), locks = useLocks(now.date), goes = openShift(now, locks);
  const freeIn = (h: PriceCategory) => {
    const ts = data?.layout.halls[h].tables ?? [];
    return { free: ts.filter((x) => !data || !slotsAt(data.status, x.id).length).length, total: ts.length };
  };
  return (
    <div className="space-y-4 max-w-3xl">
      {/* Waiters start here (home); the admin came from the dashboard → Back */}
      <div className="flex items-center gap-2">{user?.role === 'admin' && <BackButton fallback="/dashboard" />}<h1 className="text-2xl font-bold">{t('tables.newOrder')}</h1></div>
      <p className="text-muted">{t('neworder.choose')}</p>
      <p className={`rounded-xl px-3 py-2 text-sm font-semibold ${now.inShift ? 'bg-secondary-soft' : 'bg-warning/15'}`} data-testid="shift-now">{now.inShift ? `${shiftIcon(now.shift)} ${t('shift.running')}` : `⏰ ${t('shift.outside')} · ${t('shift.next')}`}: {shiftName(t, now.shift)} · <span className="whitespace-nowrap tabular-nums">{shiftHours(now.shift)}</span></p>
      {locks && goes !== now.shift && <p className="rounded-xl border border-warning bg-warning/15 px-3 py-2 text-sm font-semibold" role="status" data-testid="shift-goes">🔒 {goes === null ? t('lock.dayClosed') : t('lock.goesTo', { shift: shiftName(t, now.shift), next: shiftName(t, goes) })}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        {(['ac', 'nonac'] as const).map((h) => {
          const c = freeIn(h);
          return (
            <button key={h} onClick={() => nav(`/new?hall=${h}`)} data-testid={`hall-${h}`}
              className={`card p-5 text-left flex items-center gap-4 border-2 active:scale-[.98] transition ${h === 'ac' ? 'border-secondary/40 hover:border-secondary' : 'border-primary/40 hover:border-primary'}`}>
              <span aria-hidden className={`grid place-items-center h-16 w-16 shrink-0 rounded-2xl text-4xl ${h === 'ac' ? 'bg-secondary-soft' : 'bg-primary-soft'}`}>{h === 'ac' ? '❄️' : '🌀'}</span>
              <span className="min-w-0">
                <span className="block text-2xl font-bold">{t(`hall.${h}`)}</span>
                {data && <span className="block text-sm font-semibold text-muted">{c.total ? t('tables.freeCount', c) : t('tables.noTablesYet')}</span>}
              </span>
            </button>
          );
        })}
        {/* Parcel / take-away: no table; Non-AC menu and prices */}
        <button onClick={() => nav(`/new?hall=nonac&table=${NO_TABLE}`)} data-testid="hall-parcel"
          className="card p-5 text-left flex items-center gap-4 border-2 border-accent/60 hover:border-accent active:scale-[.98] transition sm:col-span-2">
          <span aria-hidden className="grid place-items-center h-16 w-16 shrink-0 rounded-2xl text-4xl bg-accent-soft">🥡</span>
          <span className="min-w-0">
            <span className="block text-2xl font-bold">{t('parcel.title')}</span>
            <span className="block text-sm font-semibold text-muted">{t(user?.role === 'admin' ? 'parcel.hint' : 'parcel.nonacPrice')}</span>
          </span>
        </button>
      </div>
    </div>
  );
}

function TableStep({ hall }: { hall: PriceCategory }) {
  const { user } = useAuth();
  const { t } = useI18n();
  const { toast, confirm, errorText } = useUi();
  const nav = useNavigate();
  const { data, loading, error, reload, staleAt } = useTables();
  const [busy, setBusy] = useState<LayoutTable | null>(null);
  const [mergeFrom, setMergeFrom] = useState<TableSlot | null>(null);
  const [selKey, setSelKey] = useState('');
  // Merge before ordering: pick free tables, then start one order for all of them
  const [joinMode, setJoinMode] = useState(false);
  const [joinPick, setJoinPick] = useState<string[]>([]);
  const groups = useMemo(() => mergeGroups(data?.status ?? {}), [data]);
  const hallTables = data?.layout.halls[hall].tables ?? [];
  const joinLabel = joinPick.map((id) => hallTables.find((x) => x.id === id)?.label ?? '').join('+');
  const isAdmin = user?.role === 'admin';
  // Open orders on the tapped table: one per split part (A, B, C …).
  const slots = busy && data ? slotsAt(data.status, busy.id) : [];
  const canOpen = (s: TableSlot) => isAdmin || s.waiterId === user?.id;
  const partName = (s: TableSlot) => (busy ? `${busy.label}${slots.length > 1 ? `-${s.seat}` : ''}` : '');
  const nextPart = busy ? [...PARTS.slice(0, busy.seats)].find((l) => !slots.some((s) => s.seat === l)) : undefined;
  const persons = slots.reduce((n, s) => n + (s.persons ?? 0), 0);
  // 5–8 bills (or 4 on a very short phone): compact 2-column tiles so all still fit without scrolling
  const many = slots.length > 4 || (slots.length > 3 && innerHeight < 600);
  // Selected bill of a split table (default: my own, else part A)
  const sel = slots.find((s) => s.key === selKey) ?? slots.find((s) => s.waiterId === user?.id) ?? slots[0];

  const pick = (tb: LayoutTable) => {
    if (joinMode) { // picking tables to merge: only free ones
      if (data && slotsAt(data.status, tb.id).length) { toast(t('tables.joinBusy', { table: tb.label }), 'error'); return; }
      setJoinPick((p) => (p.includes(tb.id) ? p.filter((x) => x !== tb.id) : [...p, tb.id]));
      return;
    }
    setSelKey(''); if (data && slotsAt(data.status, tb.id).length) setBusy(tb); else nav(`/new?hall=${hall}&table=${tb.id}`); };
  const free = async (s: TableSlot) => {
    // Merged bill: all its tables are freed together. Split part: only this part (the table is free once every part is).
    if (!busy || !(await confirm({ title: t('tables.free'), message: s.group ? t('tables.freeMergedConfirm', { tables: s.group }) : t('tables.freeConfirm', { table: partName(s) }) }))) return;
    try {
      await api(`/tables/${s.key}/free`, { method: 'POST', body: { orderId: s.orderId } });
      setSelKey(''); if (slots.length <= 1) setBusy(null); void reload(true);
    } catch (e) { toast(errorText(e), 'error'); }
  };

  if (loading && !data) return <Loader label={t('loader.loading')} />;
  if (error && !data) return <div className="card p-6 text-center"><p className="mb-3">{errorText(error)}</p><button className="btn-primary" onClick={() => reload()}>{t('common.retry')}</button></div>;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <BackButton onBack={() => nav('/new')} />
        <h1 className="text-2xl font-bold flex-1 min-w-0 whitespace-nowrap">{hall === 'ac' ? '❄️' : '🌀'} {t(`hall.${hall}`)}</h1>
        {/* Phones: own row below the title, two equal buttons; tablets/laptops: same row as the title */}
        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
        <button className={`btn-ghost !min-h-12 font-bold ${joinMode ? 'text-white' : 'bg-white'}`} style={joinMode ? { background: MERGE_COLOR, borderColor: MERGE_COLOR } : { color: MERGE_COLOR }}
          onClick={() => { setJoinMode((v) => !v); setJoinPick([]); }} aria-pressed={joinMode} data-testid="join-mode">🔗 {t('tables.merge')}</button>
        <button className="btn-ghost bg-white !min-h-12 font-bold" onClick={() => nav(`/new?hall=${hall}&table=${NO_TABLE}${data && !hallTables.length ? '&hallOnly=1' : ''}`)} data-testid="no-table">🥡 {t('parcel.title')}</button>
        </div>
      </div>
      {staleAt && <div className="mb-3 rounded-xl bg-warning/15 px-3 py-2 text-sm font-semibold">{t('net.stale', { time: new Date(staleAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) })}</div>}
      {joinMode
        ? <p className="mb-2 rounded-xl px-3 py-2 text-sm font-bold text-white" style={{ background: MERGE_COLOR }} data-testid="join-hint">🔗 {t('tables.joinHint')}</p>
        : <p className="text-sm text-muted mb-2">{t('tables.pickHint')}</p>}
      <div className={joinMode ? 'pb-24 md:pb-20' : ''}>
        {data && <FloorPlan hall={hall} data={data} isAdmin={isAdmin} userId={user?.id ?? ''} onTable={pick} onSaved={() => void reload(true)} picked={joinMode ? joinPick : []} />}
      </div>
      {/* Merge before ordering: picked tables + start, docked above the bottom bar */}
      {joinMode && (
        <div className="fixed inset-x-0 bottom-[var(--bottom-bar)] md:bottom-0 md:left-[var(--sidebar-w)] z-20 border-t border-line bg-card/95 backdrop-blur p-3 md:pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-6px_20px_rgba(43,29,20,.08)]" data-testid="join-bar">
          <div className="mx-auto flex max-w-6xl items-center gap-2">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-muted">{t('tables.joinPicked', { n: joinPick.length })}</div>
              <div className="truncate text-lg font-extrabold" style={{ color: MERGE_COLOR }}>{joinPick.length ? `🔗 ${joinLabel}` : '—'}</div>
            </div>
            <button className="btn-ghost bg-white !min-h-12" onClick={() => { setJoinMode(false); setJoinPick([]); }}>{t('common.cancel')}</button>
            <button className="btn-primary !min-h-12 px-4" disabled={joinPick.length < 2} data-testid="join-start"
              onClick={() => nav(`/new?hall=${hall}&table=${joinPick[0]}&join=${joinPick.slice(1).join(',')}`)}>{t('tables.joinStart')} →</button>
          </div>
        </div>
      )}

      <Modal open={!!busy && !!slots.length} onClose={() => setBusy(null)}
        title={busy ? <span className="flex flex-wrap items-baseline gap-x-2">{slots[0]?.group ? `🔗 ${t('common.table')} ${slots[0].group}` : `${t('common.table')} ${busy.label}`}<span className="text-sm font-semibold text-muted">{t('tables.seats', { n: busy.seats })}{slots.length > 1 ? ` · ✂ ${t('tables.splitInto', { n: slots.length })}` : ''}{persons ? ` · 👥 ${persons}/${busy.seats}` : ''}</span></span> : ''}
        footer={busy && sel && (() => {
          // 3 rows: Add item | Bill, Merge | Free, then the full-width "New separate bill"
          const own = canOpen(sel), label = sel.group ?? partName(sel);
          const act = 'flex min-h-[3.5rem] items-center justify-center gap-2 rounded-2xl border-2 px-2 text-base font-bold leading-tight shadow-sm active:scale-[.98] disabled:opacity-40';
          const icon = 'text-2xl leading-none';
          return (
            <div className="grid w-full grid-cols-2 gap-2.5 px-0.5 pb-1" data-testid="part-actions">
              <button className={`${act} border-primary bg-primary text-white`} disabled={!own} onClick={() => nav(`/new?add=${sel.orderId}&bill=${tableOrderNo(sel)}&hall=${hall}&tl=${encodeURIComponent(label)}`)} data-testid="busy-add"><span aria-hidden className={icon}>＋</span>{t('tables.addShort')}</button>
              <button className={`${act} border-line bg-white`} disabled={!own} onClick={() => nav(`/orders/${sel.orderId}`)} data-testid="busy-open-bill"><span aria-hidden className={icon}>🧾</span>{t('tables.viewBillShort')}</button>
              <button className={`${act} text-white`} style={{ background: MERGE_COLOR, borderColor: MERGE_COLOR }} disabled={!own} onClick={() => setMergeFrom(sel)} data-testid="busy-merge"><span aria-hidden className={icon}>🔗</span>{t('tables.mergeShort')}</button>
              <button className={`${act} border-line bg-white`} onClick={() => free(sel)} data-testid="busy-free"><span aria-hidden className={icon}>✅</span>{t('tables.freeShort')}</button>
              <button className={`${act} col-span-2 border-primary-dark bg-primary-dark text-white disabled:border-line disabled:bg-bg disabled:text-muted disabled:opacity-100 disabled:shadow-none`} disabled={!nextPart}
                onClick={() => nav(`/new?hall=${hall}&table=${busy.id}&split=1`)} data-testid="split-new">
                <span aria-hidden className={icon}>✂</span>{nextPart ? t('tables.splitNew', { part: `${busy.label}-${nextPart}` }) : t('tables.splitFull')}</button>
            </div>
          );
        })()}>
        {busy && <div className="flex flex-col gap-2.5" data-testid="busy-table">
          {slots[0]?.group && <div className="rounded-xl px-3 py-1.5 text-sm font-bold text-white" style={{ background: groups.get(slots[0].orderId)?.color ?? MERGE_COLOR }} data-testid="busy-merged">🔗{groups.get(slots[0].orderId)?.n ?? ''} {t('tables.mergedWith', { tables: slots[0].group })}</div>}
          {slots.length > 1 && <p className="text-sm font-semibold text-muted">{t('tables.pickPart')}</p>}
          {/* 1–4 bills: full-width rows with every detail; 5–8: compact 2-column grid. Heights follow the screen → no scrolling. */}
          <div className={`grid gap-2 ${many ? 'grid-cols-2' : 'grid-cols-1'}`} role="radiogroup" aria-label={t('tables.pickPart')}
            style={{ gridAutoRows: `clamp(3.25rem, calc((92dvh - 23.5rem) / ${many ? Math.ceil(slots.length / 2) : slots.length} - 0.55rem), ${many ? '4.5rem' : '6.5rem'})` }}>
            {slots.map((s) => {
              const on = s.key === sel?.key, mine = s.waiterId === user?.id;
              return (
                <button key={s.key} role="radio" aria-checked={on} onClick={() => setSelKey(s.key)} data-testid={`part-${s.seat}`}
                  className={`relative flex items-center gap-3 rounded-2xl border-2 px-3 text-left transition active:scale-[.98] ${on ? 'border-primary bg-primary-soft ring-2 ring-primary/40' : mine ? 'border-accent bg-white' : 'border-line bg-white'}`}>
                  <span className={`grid shrink-0 place-items-center rounded-full font-extrabold text-white ${many ? 'h-9 w-9 text-lg' : 'h-12 w-12 text-2xl'} ${on ? 'bg-primary' : 'bg-ink'}`}>{slots.length > 1 ? s.seat : '🧾'}</span>
                  <span className="min-w-0 flex-1 leading-snug">
                    <span className={`flex flex-wrap items-baseline gap-x-2 font-bold ${many ? 'text-sm' : 'text-base'}`}>
                      <span>{many ? tableOrderNo(s) : t('tables.orderNo', { n: tableOrderNo(s) })}</span>
                      {s.persons ? <span className="font-semibold text-muted">👥 {s.persons}</span> : null}
                    </span>
                    {/* Name (who sits here) and the waiter — never cut on rows; compact grid shows the name only */}
                    {many
                      ? <span className="block truncate text-xs font-semibold text-muted">{s.seatName || s.waiterName}</span>
                      : <span className="block text-sm text-muted [overflow-wrap:anywhere]">{[s.seatName && <b key="n" className="text-ink">{s.seatName}</b>, s.waiterName].filter(Boolean).reduce<ReactNode[]>((a, x, k) => (k ? [...a, ' · ', x] : [x]), [])}</span>}
                  </span>
                  {on && slots.length > 1 && <span className={`shrink-0 font-extrabold text-primary ${many ? 'absolute right-1.5 top-0.5 text-xs' : 'text-xl'}`}>✓</span>}
                </button>
              );
            })}
          </div>
          {slots.length === 1 && <p className="text-xs leading-snug text-muted">{t('tables.splitHint')}</p>}
        </div>}
      </Modal>
      {mergeFrom && data && <MergeModal hall={hall} data={data} from={mergeFrom} isAdmin={isAdmin} userId={user?.id ?? ''}
        onClose={() => setMergeFrom(null)} onDone={() => { setMergeFrom(null); setBusy(null); void reload(true); }} />}
    </div>
  );
}

/** Merge tables: pick other open bills (moved into this bill) and/or free tables (joined to it). Same hall only. */
function MergeModal({ hall, data, from, isAdmin, userId, onClose, onDone }: {
  hall: PriceCategory; data: TablesData; from: TableSlot; isAdmin: boolean; userId: string; onClose: () => void; onDone: () => void;
}) {
  const { t } = useI18n();
  const { toast, errorText } = useUi();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const tables = [...data.layout.halls[hall].tables].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  type Opt = { key: string; label: string; sub: string; free: boolean; locked: boolean; no?: number; shift?: number };
  const opts = new Map<string, Opt>();
  const fromTables: string[] = [];
  for (const tb of tables) {
    const ss = slotsAt(data.status, tb.id);
    if (!ss.length) { opts.set(`t:${tb.id}`, { key: `t:${tb.id}`, label: tb.label, sub: t('tables.available'), free: true, locked: false }); continue; }
    for (const s of ss) {
      const label = ss.length > 1 ? `${tb.label}-${s.seat}` : tb.label;
      if (s.orderId === from.orderId) { fromTables.push(label); continue; }
      const k = `o:${s.orderId}`, prev = opts.get(k); // a merged bill covers several tables → one tile
      opts.set(k, prev ? { ...prev, label: `${prev.label}+${label}` } : { key: k, label, sub: `${tableOrderNo(s)} · ${s.waiterName}`, no: s.orderNo, shift: s.shift, free: false, locked: !isAdmin && s.waiterId !== userId });
    }
  }
  const toggle = (k: string) => setPicked((p) => { const n = new Set(p); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const result = [...fromTables, ...[...opts.values()].filter((o) => picked.has(o.key)).map((o) => o.label)].join('+');
  const keeper = [{ no: from.orderNo, shift: from.shift }, ...[...opts.values()].filter((o) => o.no && picked.has(o.key))]
    .sort((a, b) => shiftPos(a.shift ?? 0) - shiftPos(b.shift ?? 0) || a.no! - b.no!)[0]!; // the lowest order number (of the earlier shift) stays
  const save = async () => {
    setSaving(true);
    try {
      const ids = (pre: string) => [...picked].filter((k) => k.startsWith(pre)).map((k) => k.slice(2));
      await api(`/orders/${from.orderId}/merge`, { method: 'POST', body: { orders: ids('o:'), tables: ids('t:') }, noQueue: true });
      toast(t('tables.mergedDone', { tables: result }), 'success');
      onDone();
    } catch (e) { toast(errorText(e), 'error'); } finally { setSaving(false); }
  };
  return (
    <Modal open onClose={() => !saving && onClose()} title={<span className="text-base">🔗 {t('tables.mergeTitle', { n: tableOrderNo(from), table: fromTables.join('+') })}</span>}
      footer={<>
        {/* Result stays in view while picking (long table lists scroll above it) */}
        <div className={`w-full rounded-xl px-3 py-1.5 text-sm font-bold ${picked.size ? 'text-white' : 'bg-bg text-muted'}`} style={picked.size ? { background: MERGE_COLOR } : undefined} data-testid="merge-result">
          {picked.size ? t('tables.mergeResult', { n: tableOrderNo({ orderNo: keeper.no!, shift: keeper.shift }), tables: result }) : t('tables.mergeHint')}</div>
        <button className="btn-ghost" disabled={saving} onClick={onClose}>{t('common.cancel')}</button>
        <button className="btn-primary" disabled={saving || !picked.size} onClick={save} data-testid="merge-confirm">{saving ? <Spinner /> : '🔗'} {t('tables.merge')}{picked.size ? ` (${picked.size})` : ''}</button></>}>
      <div className="grid grid-cols-3 gap-1.5 min-[400px]:grid-cols-4 sm:grid-cols-5" data-testid="merge-options">
        {[...opts.values()].map((o) => {
          const on = picked.has(o.key);
          return (
            <button key={o.key} disabled={o.locked} onClick={() => toggle(o.key)} aria-pressed={on} data-testid={`merge-${o.label}`}
              className={`relative min-h-12 rounded-xl border-2 px-2 py-1 text-left transition active:scale-95 disabled:opacity-40 ${on ? 'text-white shadow' : o.free ? 'border-secondary/50 bg-secondary-soft' : 'border-primary/40 bg-primary-soft'}`}
              style={on ? { background: MERGE_COLOR, borderColor: MERGE_COLOR } : undefined}>
              {on && <span className="absolute right-1.5 top-1 text-sm font-extrabold">✓</span>}
              <span className="block truncate text-base font-extrabold leading-tight">{o.label}</span>
              <span className={`block truncate text-[11px] font-semibold ${on ? 'text-white/90' : 'text-muted'}`}>{o.sub}</span>
            </button>
          );
        })}
      </div>
      {!opts.size && <p className="text-center text-muted">{t('tables.mergeNone')}</p>}
    </Modal>
  );
}

function MenuStep({ hall, tableId = '', split = false }: { hall?: PriceCategory; tableId?: string; split?: boolean }) {
  const [sp] = useSearchParams();
  const addTo = sp.get('add');
  // Each hall has its own menu (items + prices). Adding to a bill uses that bill's hall (passed in the URL).
  const priceHall: PriceCategory = hall ?? (sp.get('hall') === 'ac' ? 'ac' : 'nonac');
  const { user } = useAuth();
  const { t } = useI18n();
  const { toast, confirm, errorText } = useUi();
  const nav = useNavigate();
  const menu = useApi<MenuData>('/menu', undefined, { cache: true });
  const tables = useApi<TablesData>(tableId ? '/tables' : null, undefined, { cache: true, poll: split ? POLL.tables : undefined });
  const baseLabel = (hall && tables.data?.layout.halls[hall].tables.find((x) => x.id === tableId)?.label) ?? '';
  // New separate bill: the part letter it will get (first free one) → "T1-B" on this page and in Review
  const takenParts = split && tables.data ? slotsAt(tables.data.status, tableId) : [];
  const nextLetter = takenParts.length ? [...PARTS].find((l) => !takenParts.some((p) => p.seat === l)) : undefined;
  // Merge before ordering: the other free tables of this bill (label "T1+T2+T3")
  const join = tableId && !split ? (sp.get('join') ?? '').split(',').filter(Boolean) : [];
  const joinLabels = join.map((id) => (hall && tables.data?.layout.halls[hall].tables.find((x) => x.id === id)?.label) ?? '');
  const tableLabel = baseLabel && nextLetter ? `${baseLabel}-${nextLetter}` : join.length && baseLabel ? [baseLabel, ...joinLabels].join('+') : baseLabel;
  // Adding to a bill: its current amount is shown first, the new items are added on top.
  const prev = useApi<Order>(addTo ? `/orders/${addTo}` : null);
  const prevTotal = prev.data?.status === 'cancelled' ? 0 : prev.data?.total ?? 0;
  // Who sits here (split table: which bill is whose). Optional.
  const [persons, setPersons] = useState(0);
  const [seatName, setSeatName] = useState('');
  const [catId, setCatId] = useState('');
  const [q, setQ] = useState('');
  // Parcel: the waiter picks which menu price to bill (AC or Non-AC); one draft for both, so switching keeps the cart.
  const parcel = !!hall && !tableId && !addTo;
  // The price follows the table. Without a table it is the Non-AC price; only the admin can take the AC price.
  const pickPrice = parcel && user?.role === 'admin';
  const draftKey = addTo ? `srbh.draft.add.${addTo}` : parcel ? 'srbh.draft.parcel' : `srbh.draft.${hall}.${tableId || NO_TABLE}${split ? '.split' : ''}${sp.get('join') ? `.j${sp.get('join')}` : ''}`;
  // Items carried over when the chosen table was taken by someone else meanwhile.
  const [lines, setLines] = useState<Line[]>(() => {
    try {
      const carry = !addTo && sessionStorage.getItem(CARRY);
      if (carry) { sessionStorage.removeItem(CARRY); return JSON.parse(carry); }
      return JSON.parse(sessionStorage.getItem(draftKey) ?? '[]');
    } catch { return []; }
  });
  const [extra, setExtra] = useState<{ itemId: string; amount: string; note: string } | null>(null);
  const [review, setReview] = useState(false);
  // A new bill goes to the running shift. No shift running → asked before the order starts (only the next one can be
  // chosen); the shift ended while the order was being made → asked again before it is saved.
  const [goesTo, setGoesTo] = useState<ShiftDay | null>(() => { const n = bizNow(); return n.inShift ? { date: n.date, shift: n.shift } : null; });
  const [shiftWas, setShiftWas] = useState<ShiftDay | null>(null);
  const [saving, setSaving] = useState(false);
  const [doneMsg, setDoneMsg] = useState('');
  const idem = useRef(sessionStorage.getItem(`${draftKey}.key`) ?? uuid());

  useEffect(() => { sessionStorage.setItem(draftKey, JSON.stringify(lines)); sessionStorage.setItem(`${draftKey}.key`, idem.current); }, [lines, draftKey]);

  // Only enabled categories and active items (server already filters this for waiters).
  const cats = useMemo(() => (menu.data?.categories ?? []).filter((c) => c.active), [menu.data]);
  const allActive = useMemo(() => {
    const enabled = new Set(cats.map((c) => c.id));
    return (menu.data?.items ?? []).filter((m) => m.active && enabled.has(m.categoryId) && inHall(m, priceHall));
  }, [menu.data, cats, priceHall]);
  // Search matches item name, description or category name (all stored in English), ignoring case/spaces/dashes.
  const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');
  const catName = (id: string) => cats.find((c) => c.id === id)?.name ?? '';
  const active = allActive.filter((m) => (!catId || m.categoryId === catId) &&
    (!q.trim() || norm(`${m.name} ${m.description} ${catName(m.categoryId)}`).includes(norm(q))));
  const total = cartTotal(lines);
  /** Cart re-priced for a hall's menu (items not sold there are dropped). */
  const repriced = (ls: Line[], h: PriceCategory) => ls.flatMap((l) => {
    const m = menu.data?.items.find((x) => x.id === l.menuItemId);
    if (!m || !inHall(m, h)) return [];
    return [l.type === 'fixed' ? { ...l, unitPrice: priceFor(m, h) } : l];
  });
  const switchPrice = (h: PriceCategory) => {
    if (h === priceHall) return;
    const next = repriced(lines, h);
    if (next.length < lines.length) toast(t('parcel.dropped', { n: lines.length - next.length }), 'info');
    setLines(next);
    nav(`/new?hall=${h}&table=${NO_TABLE}`, { replace: true });
  };
  const qtyOf = (id: string) => lines.find((l) => l.menuItemId === id && l.type === 'fixed')?.quantity ?? 0;

  /** Sets an item's quantity (typed or via −/+). 0 removes it. */
  const setQty = (m: MenuItem, qty: number) => setLines((ls) => {
    const n = Math.max(0, Math.min(500, qty));
    const i = ls.findIndex((l) => l.menuItemId === m.id && l.type === 'fixed');
    if (i < 0) return n > 0 ? [...ls, { key: m.id, menuItemId: m.id, name: m.name, type: 'fixed', isThali: m.isThali, quantity: n, unitPrice: priceFor(m, priceHall) }] : ls;
    return n <= 0 ? ls.filter((_, k) => k !== i) : ls.map((l, k) => (k === i ? { ...l, quantity: n } : l));
  });
  const addExtra = () => {
    const amt = validExtra(extra!.amount);
    const m = allActive.find((x) => x.id === extra!.itemId);
    if (amt == null || !m) return;
    setLines((ls) => [...ls, { key: uuid(), menuItemId: m.id, name: m.name, type: 'custom', isThali: m.isThali, quantity: 1, unitPrice: amt, description: extra!.note.trim().slice(0, 120) }]);
    setExtra(null);
  };

  const clearDraft = () => { sessionStorage.removeItem(draftKey); sessionStorage.removeItem(`${draftKey}.key`); };
  const finish = (path: string) => { clearDraft(); nav(path, { replace: true }); };
  const submit = async (agreed = goesTo) => {
    const n = bizNow();
    if (!addTo && (agreed?.date !== n.date || agreed.shift !== n.shift)) { setShiftWas(agreed); setGoesTo(null); return; }
    setSaving(true);
    try {
      if (addTo) {
        await api<Order>(`/orders/${addTo}/items`, { method: 'POST', body: { items: toOrderBody({ idempotencyKey: idem.current, items: lines }).items } });
        setDoneMsg(t('anim.itemsAdded')); await pause(900);
        finish(`/orders/${addTo}`);
        return;
      }
      const r = await api<{ order: Order }>('/orders', { method: 'POST', body: toOrderBody({ idempotencyKey: idem.current, items: lines, hall, tableId, split, persons, seatName, parcel: !tableId, joinTables: join, ...agreed }) });
      if (!n.inShift || (r.order.shift && r.order.shift !== n.shift)) toast(t('shift.savedIn', { no: r.order.billNo, shift: shiftName(t, r.order.shift ?? n.shift) }), 'success');
      setDoneMsg(t('anim.orderDone', { bill: r.order.billNo })); await pause(900);
      finish(`/orders/${r.order.id}`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 0 && !addTo) {
        addPending({ idempotencyKey: idem.current, waiterId: user!.id, waiterName: user!.displayName, hall, tableId, tableLabel, createdAt: hotelNow().toISOString(), items: lines, total, split, persons, seatName, parcel: !tableId, joinTables: join, ...agreed });
        toast(t('order.savedOffline'), 'info');
        finish(`/orders?print=${idem.current}`);
      } else if (e instanceof ApiError && e.status === 409 && !addTo) { // table taken meanwhile → choose again, keep the items
        toast(errorText(e), 'error'); setReview(false);
        sessionStorage.setItem(CARRY, JSON.stringify(lines)); clearDraft();
        nav(`/new?hall=${hall}`, { replace: true });
      } else { toast(errorText(e), 'error'); setReview(false); }
    } finally { setSaving(false); }
  };
  const leave = async () => {
    if (lines.length && !(await confirm({ title: t('order.leaveConfirm'), danger: true, confirmText: t('common.back') }))) return;
    clearDraft();
    nav(addTo ? `/orders/${addTo}` : `/new?hall=${hall}`);
  };

  if (menu.loading && !menu.data) return <Loader label={t('loader.menu')} />;
  if (menu.error && !menu.data) return <div className="card p-6 text-center"><p className="mb-3">{errorText(menu.error)}</p><button className="btn-primary" onClick={() => menu.reload()}>{t('common.retry')}</button></div>;

  const where = parcel ? `🥡 ${t('parcel.title')} · ${t(`parcel.${priceHall}Price`)}` : hall ? [t(`hall.${hall}`), tableId ? `${join.length ? '🔗 ' : ''}${t('common.table')} ${tableLabel}${split ? ` · ✂ ${t('tables.splitOrder')}` : ''}` : `🥡 ${t('parcel.title')}`].join(' · ')
    : addTo ? [prev.data?.parcel ? `🥡 ${t('parcel.title')}` : t(`hall.${priceHall}`), (prev.data?.tableLabel || sp.get('tl')) ? `${(prev.data?.tableIds?.length ?? 0) > 1 || sp.get('tl')?.includes('+') ? '🔗 ' : ''}${t('common.table')} ${prev.data?.tableLabel || sp.get('tl')}` : ''].filter(Boolean).join(' · ') : '';
  return (
    <div className="pb-24 md:pb-28">
      <div className="flex items-center gap-2 mb-4">
        <BackButton onBack={leave} />
        <div className="min-w-0">
          <h1 className="text-2xl font-bold">{addTo ? `${t('bill.addItem')} · ${t('bill.billNo')} ${sp.get('bill') ?? ''}` : hall && !tableId ? `🥡 ${t('parcel.order')}` : t('tables.newOrder')}</h1>
          {where && <div className="text-sm font-semibold text-primary" data-testid="order-where">{where}</div>}
        </div>
      </div>

      {/* Parcel: which menu price to bill — each button shows this parcel's total at that price */}
      {pickPrice && (
        <div className="card p-2 mb-3" data-testid="parcel-price">
          <div className="text-xs font-bold text-muted px-1 mb-1">🥡 {t('parcel.pickPrice')}</div>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('parcel.pickPrice')}>
            {(['nonac', 'ac'] as const).map((h) => {
              const on = priceHall === h;
              return (
                <button key={h} type="button" role="radio" aria-checked={on} onClick={() => switchPrice(h)} data-testid={`parcel-price-${h}`}
                  className={`flex min-h-14 flex-col items-center justify-center rounded-xl border-2 px-2 py-1 leading-tight transition active:scale-95 ${on ? (h === 'ac' ? 'border-secondary bg-secondary text-white' : 'border-primary bg-primary text-white') : 'border-line bg-white text-ink'}`}>
                  <span className="text-sm font-bold">{h === 'ac' ? '❄️' : '🌀'} {t(`parcel.${h}Price`)}{on ? ' ✓' : ''}</span>
                  {lines.length > 0 && <span className={`text-base font-extrabold tabular-nums ${on ? '' : 'text-muted'}`}>{inr(cartTotal(repriced(lines, h)))}</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <div className="flex gap-2 overflow-x-auto pb-2 mb-3 -mx-1 px-1" role="tablist">
        {[{ id: '', name: t('common.all') }, ...cats].map((c) => (
          <button key={c.id} role="tab" aria-selected={catId === c.id} onClick={() => setCatId(c.id)} data-testid={`cat-${c.id || 'all'}`}
            className={`chip whitespace-nowrap !min-h-11 border ${catId === c.id ? 'bg-ink text-white border-ink' : 'bg-white border-line'}`}>{c.name}</button>
        ))}
      </div>
      <div className="relative mb-3">
        <span aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 text-muted">🔍</span>
        <input type="search" className="input pl-10" placeholder={t('search.menu')} value={q} onChange={(e) => setQ(e.target.value)}
          aria-label={t('search.menu')} lang="en" autoCapitalize="none" autoCorrect="off" spellCheck={false} data-testid="menu-search" />
      </div>
      {!active.length && <div className="card p-6 text-center text-muted">{q.trim() ? t('search.none', { q }) : t('menu.noItems')}</div>}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {active.map((m) => m.type === 'fixed' ? (
          <div key={m.id} className="card p-4 flex items-center gap-3 sm:flex-col sm:items-stretch sm:justify-between" data-testid={`menu-${m.id}`}>
            <div className="flex-1 min-w-0">
              <div className="font-bold text-lg">{m.name}</div>
              <div className="text-primary font-bold text-lg tabular-nums">{inr(priceFor(m, priceHall))}</div>
              {/* Parcel: the other hall's price too, so the waiter can compare */}
              {pickPrice && priceFor(m, 'ac') !== priceFor(m, 'nonac') && (
                <div className="text-xs font-semibold text-muted tabular-nums" data-testid={`both-prices-${m.id}`}>
                  {(['nonac', 'ac'] as const).map((h) => <span key={h} className={h === priceHall ? 'text-ink' : ''}>{h === 'ac' ? '❄️' : '🌀'} {inr(priceFor(m, h))}{h === 'nonac' ? ' · ' : ''}</span>)}
                </div>
              )}
              {m.description && <div className="text-sm text-muted">{m.description}</div>}
            </div>
            <div className="flex items-center gap-1.5 sm:self-end">
              <button className="h-12 w-12 rounded-xl border border-line text-2xl font-bold disabled:opacity-30" disabled={!qtyOf(m.id)} onClick={() => setQty(m, qtyOf(m.id) - 1)} aria-label="−">−</button>
              {/* Quantity can be typed: number keypad only */}
              <input className="h-12 w-14 rounded-xl border border-line bg-white text-center text-xl font-bold tabular-nums focus:border-primary focus:outline-none"
                inputMode="numeric" pattern="[0-9]*" enterKeyHint="done" maxLength={3} placeholder="0" aria-label={`${m.name} ${t('common.qty')}`}
                value={qtyOf(m.id) || ''} onFocus={(e) => e.target.select()} onChange={(e) => setQty(m, parseQty(e.target.value))} data-testid={`qty-${m.id}`} />
              <button className="h-12 w-12 rounded-xl bg-primary text-white text-2xl font-bold" onClick={() => setQty(m, qtyOf(m.id) + 1)} aria-label="+">+</button>
            </div>
          </div>
        ) : (
          <button key={m.id} className="card p-4 text-left border-dashed border-primary" onClick={() => setExtra({ itemId: m.id, amount: '', note: '' })} data-testid={`menu-${m.id}`}>
            <div className="font-bold text-lg">➕ {t('order.addExtra')} · {m.name}</div>
            {m.description && <div className="text-sm text-muted">{m.description}</div>}
          </button>
        ))}
      </div>

      {lines.some((l) => l.type === 'custom') && (
        <div className="card p-3 mt-3 space-y-2">
          {lines.filter((l) => l.type === 'custom').map((l) => (
            <div key={l.key} className="flex items-center justify-between gap-2">
              <span className="min-w-0">{l.name}{l.description ? ` · ${l.description}` : ''}</span>
              <span className="flex items-center gap-2"><b className="tabular-nums">{inr(l.unitPrice)}</b>
                <button className="text-error font-semibold px-2 min-h-10" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>{t('order.remove')}</button></span>
            </div>
          ))}
        </div>
      )}

      {/* Cart bar: docked right above the bottom bar (phones) / at the bottom edge (tablets, laptops) */}
      <div className="fixed inset-x-0 bottom-[var(--bottom-bar)] md:bottom-0 md:left-[var(--sidebar-w)] z-20 border-t border-line bg-card/95 backdrop-blur p-3 md:pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-6px_20px_rgba(43,29,20,.08)]">
        <div className="mx-auto max-w-6xl flex items-center gap-3">
          <div className="flex-1 min-w-0">
            <div className="text-sm text-muted truncate">{addTo && prev.data
              ? <span data-testid="cart-prev">{t('order.prevBill')} <b className="tabular-nums text-ink">{inr(prevTotal)}</b>{lines.length ? <> + {t('order.newItems')} <b className="tabular-nums text-ink">{inr(total)}</b></> : null}</span>
              : lines.length ? t('order.itemsCount', { n: lines.reduce((s, l) => s + l.quantity, 0) }) : t('order.empty')}</div>
            <div className="text-2xl font-bold tabular-nums" data-testid="cart-total">{addTo && prev.loading && !prev.data ? <Spinner /> : inr(total + prevTotal)}</div>
          </div>
          <button className="btn-primary px-6" disabled={!lines.length} onClick={() => setReview(true)}>{t('order.review')} →</button>
        </div>
      </div>

      <Modal open={!!extra} onClose={() => setExtra(null)} title={t('order.addExtra')}
        footer={<><button className="btn-ghost" onClick={() => setExtra(null)}>{t('common.cancel')}</button>
          <button className="btn-primary" disabled={!extra || validExtra(extra.amount) == null} onClick={addExtra}>{t('common.add')}</button></>}>
        {extra && <>
          <Field label={t('order.extraAmount')} hint={extra.amount && validExtra(extra.amount) == null ? t('order.invalidAmount') : undefined}>
            <input className="input text-2xl font-bold" inputMode="decimal" pattern="[0-9]*[.]?[0-9]*" autoFocus value={extra.amount} data-testid="extra-amount"
              onChange={(e) => setExtra({ ...extra, amount: e.target.value.replace(/[^\d.]/g, '') })} />
          </Field>
          <Field label={`${t('order.extraNote')} (${t('common.optional')})`}>
            <input className="input" maxLength={120} placeholder={t('order.extraNotePh')} value={extra.note} onChange={(e) => setExtra({ ...extra, note: e.target.value })} />
          </Field>
        </>}
      </Modal>

      <Modal open={review} onClose={() => !saving && setReview(false)} title={where ? `${t('order.review')} · ${where}` : t('order.review')}
        footer={<><button className="btn-ghost" disabled={saving} onClick={() => setReview(false)}>{t('common.back')}</button>
          <button className="btn-primary" disabled={saving} onClick={() => void submit()} data-testid="confirm-order">{saving ? <><Spinner /> {t('order.saving')}</> : `✓ ${t('order.confirm')}`}</button></>}>
        <table className="w-full text-sm">
          <thead><tr><th className="th">{t('common.item')}</th><th className="th text-right">{t('common.qty')}</th><th className="th text-right">{t('common.rate')}</th><th className="th text-right">{t('common.amount')}</th></tr></thead>
          <tbody>{lines.map((l) => (
            <tr key={l.key}><td className="td">{l.name}{l.description ? <div className="text-xs text-muted">{l.description}</div> : null}</td>
              <td className="td text-right tabular-nums">{l.quantity}</td><td className="td text-right tabular-nums">{inr(l.unitPrice)}</td>
              <td className="td text-right tabular-nums">{inr(Math.round(l.unitPrice * 100) * l.quantity / 100)}</td></tr>
          ))}</tbody>
          <tfoot>
            {addTo && prev.data && <>
              <tr><td className="td" colSpan={3}>{t('order.newItems')}</td><td className="td text-right tabular-nums">{inr(total)}</td></tr>
              <tr><td className="td" colSpan={3}>{t('order.prevBill')}</td><td className="td text-right tabular-nums">{inr(prevTotal)}</td></tr>
            </>}
            <tr><td className="td font-bold" colSpan={3}>{t('bill.grandTotal')}</td><td className="td text-right font-bold text-lg tabular-nums">{inr(total + prevTotal)}</td></tr>
          </tfoot>
        </table>
        {/* Table orders: how many persons and who (helps find the right bill when a table is split) */}
        {!addTo && tableId && <div className="mt-3 grid grid-cols-[auto_1fr] items-end gap-3">
          <Field label={t('tables.personsLabel')}>
            <div className="flex items-center gap-1">
              <button type="button" className="h-11 w-11 rounded-xl border border-line text-xl font-bold disabled:opacity-30" disabled={!persons} onClick={() => setPersons((n) => Math.max(0, n - 1))} aria-label="−">−</button>
              <span className="w-8 text-center text-xl font-bold tabular-nums" data-testid="persons">{persons || '–'}</span>
              <button type="button" className="h-11 w-11 rounded-xl border border-line text-xl font-bold" onClick={() => setPersons((n) => Math.min(20, n + 1))} aria-label="+">+</button>
            </div>
          </Field>
          <Field label={`${t('tables.seatName')} (${t('common.optional')})`}>
            <input className="input" maxLength={30} placeholder={t('tables.seatNamePh')} value={seatName} onChange={(e) => setSeatName(e.target.value)} data-testid="seat-name" />
          </Field>
        </div>}
      </Modal>
      <AskShift open={!addTo && !goesTo} was={shiftWas} onClose={() => { if (shiftWas) { setGoesTo(shiftWas); setShiftWas(null); } else void leave(); }}
        onPick={(d) => { setGoesTo(d); if (shiftWas) { setShiftWas(null); void submit(d); } }} />
      <ActionOverlay kind={doneMsg ? 'done' : saving ? 'saving' : null} label={doneMsg || (addTo ? t('anim.addingItems') : t('anim.placing'))} />
    </div>
  );
}
