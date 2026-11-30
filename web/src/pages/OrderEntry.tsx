import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { useI18n } from '../i18n';
import { useApi } from '../hooks';
import { api, ApiError } from '../services/api';
import { addPending, toOrderBody } from '../services/offlineQueue';
import { Loader } from '../components/Brand';
import { BackButton, Field, Modal, Spinner, useUi } from '../components/ui';
import { ActionOverlay, pause } from '../components/ActionOverlay';
import { FloorPlan } from '../components/FloorPlan';
import { OpeningCashCard } from '../components/OpeningCash';
import { POLL } from '../utils/polling';
import { inr, uuid } from '../utils/format';
import { inHall, priceFor, type LayoutTable, type MenuData, type MenuItem, type Order, type PriceCategory, type TablesData } from '../types';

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
 *   /new?add=<orderId>         → add items to an existing bill
 */
export function OrderEntryPage() {
  const [sp] = useSearchParams();
  const hall = sp.get('hall') === 'ac' ? 'ac' : sp.get('hall') === 'nonac' ? 'nonac' : null;
  const table = sp.get('table');
  if (sp.get('add')) return <MenuStep />;
  if (!hall) return <HallStep />;
  if (table === null) return <TableStep hall={hall} />;
  return <MenuStep hall={hall} tableId={table === NO_TABLE ? '' : table} />;
}

const useTables = () => useApi<TablesData>('/tables', undefined, { poll: POLL.tables, cache: true });

function HallStep() {
  const { t } = useI18n();
  const { user } = useAuth();
  const nav = useNavigate();
  const { data } = useTables();
  const freeIn = (h: PriceCategory) => {
    const ts = data?.layout.halls[h].tables ?? [];
    return { free: ts.filter((x) => !data?.status[x.id]).length, total: ts.length };
  };
  return (
    <div className="space-y-4 max-w-3xl">
      {/* Waiters start here (home); the admin came from the dashboard → Back */}
      <div className="flex items-center gap-2">{user?.role === 'admin' && <BackButton fallback="/dashboard" />}<h1 className="text-2xl font-bold">{t('tables.newOrder')}</h1></div>
      <OpeningCashCard />
      <p className="text-muted">{t('neworder.choose')}</p>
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
  const isAdmin = user?.role === 'admin';
  const info = busy ? data?.status[busy.id] : undefined;
  const canOpen = !!info && (isAdmin || info.waiterId === user?.id);

  const pick = (tb: LayoutTable) => { if (data?.status[tb.id]) setBusy(tb); else nav(`/new?hall=${hall}&table=${tb.id}`); };
  const free = async () => {
    if (!busy || !(await confirm({ title: t('tables.free'), message: t('tables.freeConfirm', { table: busy.label }) }))) return;
    try { await api(`/tables/${busy.id}/free`, { method: 'POST' }); setBusy(null); void reload(true); } catch (e) { toast(errorText(e), 'error'); }
  };

  if (loading && !data) return <Loader label={t('loader.loading')} />;
  if (error && !data) return <div className="card p-6 text-center"><p className="mb-3">{errorText(error)}</p><button className="btn-primary" onClick={() => reload()}>{t('common.retry')}</button></div>;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <BackButton onBack={() => nav('/new')} />
        <h1 className="text-2xl font-bold flex-1 min-w-0">{hall === 'ac' ? '❄️' : '🌀'} {t(`hall.${hall}`)}</h1>
        <button className="btn-ghost bg-white !min-h-11" onClick={() => nav(`/new?hall=${hall}&table=${NO_TABLE}`)} data-testid="no-table">🥡 {t('tables.noTable')}</button>
      </div>
      {staleAt && <div className="mb-3 rounded-xl bg-warning/15 px-3 py-2 text-sm font-semibold">{t('net.stale', { time: new Date(staleAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) })}</div>}
      <p className="text-sm text-muted mb-2">{t('tables.pickHint')}</p>
      {data && <FloorPlan hall={hall} data={data} isAdmin={isAdmin} userId={user?.id ?? ''} onTable={pick} onSaved={() => void reload(true)} />}

      <Modal open={!!busy} onClose={() => setBusy(null)} title={busy ? `${t('common.table')} ${busy.label} · ${t('tables.occupied')}` : ''}>
        {busy && info && <div className="grid gap-2" data-testid="busy-table">
          <p className="text-muted">{t('tables.busyInfo', { n: info.orderNo, name: info.waiterName })}</p>
          {canOpen && <button className="btn-primary" onClick={() => nav(`/orders/${info.orderId}`)} data-testid="busy-open-bill">🧾 {t('tables.viewBill')}</button>}
          {canOpen && <button className="btn-ghost bg-white" onClick={() => nav(`/new?add=${info.orderId}&bill=${info.orderNo}&hall=${hall}`)}>＋ {t('bill.addItem')}</button>}
          <button className="btn-ghost bg-white" onClick={free} data-testid="busy-free">✅ {t('tables.free')}</button>
        </div>}
      </Modal>
    </div>
  );
}

function MenuStep({ hall, tableId = '' }: { hall?: PriceCategory; tableId?: string }) {
  const [sp] = useSearchParams();
  const addTo = sp.get('add');
  // Each hall has its own menu (items + prices). Adding to a bill uses that bill's hall (passed in the URL).
  const priceHall: PriceCategory = hall ?? (sp.get('hall') === 'ac' ? 'ac' : 'nonac');
  const { user } = useAuth();
  const { t } = useI18n();
  const { toast, confirm, errorText } = useUi();
  const nav = useNavigate();
  const menu = useApi<MenuData>('/menu', undefined, { cache: true });
  const tables = useApi<TablesData>(tableId ? '/tables' : null, undefined, { cache: true });
  const tableLabel = (hall && tables.data?.layout.halls[hall].tables.find((x) => x.id === tableId)?.label) ?? '';
  const [catId, setCatId] = useState('');
  const [q, setQ] = useState('');
  const draftKey = addTo ? `srbh.draft.add.${addTo}` : `srbh.draft.${hall}.${tableId || NO_TABLE}`;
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
  const submit = async () => {
    setSaving(true);
    try {
      if (addTo) {
        await api<Order>(`/orders/${addTo}/items`, { method: 'POST', body: { items: toOrderBody({ idempotencyKey: idem.current, items: lines }).items } });
        setDoneMsg(t('anim.itemsAdded')); await pause(900);
        finish(`/orders/${addTo}`);
        return;
      }
      const r = await api<{ order: Order }>('/orders', { method: 'POST', body: toOrderBody({ idempotencyKey: idem.current, items: lines, hall, tableId }) });
      setDoneMsg(t('anim.orderDone', { bill: r.order.billNo })); await pause(900);
      finish(`/orders/${r.order.id}`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 0 && !addTo) {
        addPending({ idempotencyKey: idem.current, waiterId: user!.id, waiterName: user!.displayName, hall, tableId, tableLabel, createdAt: new Date().toISOString(), items: lines, total });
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

  const where = hall ? [t(`hall.${hall}`), tableId ? `${t('common.table')} ${tableLabel}` : t('tables.noTable')].join(' · ') : addTo ? t(`hall.${priceHall}`) : '';
  return (
    <div className="pb-24 md:pb-28">
      <div className="flex items-center gap-2 mb-4">
        <BackButton onBack={leave} />
        <div className="min-w-0">
          <h1 className="text-2xl font-bold">{addTo ? `${t('bill.addItem')} · ${t('bill.billNo')} ${sp.get('bill') ?? ''}` : t('tables.newOrder')}</h1>
          {where && <div className="text-sm font-semibold text-primary" data-testid="order-where">{where}</div>}
        </div>
      </div>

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
            <div className="text-sm text-muted">{lines.length ? t('order.itemsCount', { n: lines.reduce((s, l) => s + l.quantity, 0) }) : t('order.empty')}</div>
            <div className="text-2xl font-bold tabular-nums" data-testid="cart-total">{inr(total)}</div>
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
          <button className="btn-primary" disabled={saving} onClick={submit} data-testid="confirm-order">{saving ? <><Spinner /> {t('order.saving')}</> : `✓ ${t('order.confirm')}`}</button></>}>
        <table className="w-full text-sm">
          <thead><tr><th className="th">{t('common.item')}</th><th className="th text-right">{t('common.qty')}</th><th className="th text-right">{t('common.rate')}</th><th className="th text-right">{t('common.amount')}</th></tr></thead>
          <tbody>{lines.map((l) => (
            <tr key={l.key}><td className="td">{l.name}{l.description ? <div className="text-xs text-muted">{l.description}</div> : null}</td>
              <td className="td text-right tabular-nums">{l.quantity}</td><td className="td text-right tabular-nums">{inr(l.unitPrice)}</td>
              <td className="td text-right tabular-nums">{inr(Math.round(l.unitPrice * 100) * l.quantity / 100)}</td></tr>
          ))}</tbody>
          <tfoot><tr><td className="td font-bold" colSpan={3}>{t('bill.grandTotal')}</td><td className="td text-right font-bold text-lg tabular-nums">{inr(total)}</td></tr></tfoot>
        </table>
      </Modal>
      <ActionOverlay kind={doneMsg ? 'done' : saving ? 'saving' : null} label={doneMsg || (addTo ? t('anim.addingItems') : t('anim.placing'))} />
    </div>
  );
}
