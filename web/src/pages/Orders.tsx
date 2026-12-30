import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { useI18n } from '../i18n';
import { useApi, usePending } from '../hooks';
import { api } from '../services/api';
import { removePending, type PendingOrder } from '../services/offlineQueue';
import { Pager, usePaged } from '../components/Pager';
import { BillView } from '../components/BillView';
import { Empty, Modal, PageHeader, SkeletonList, Spinner, useUi } from '../components/ui';
import { PROVISIONAL } from '../printing/receipt';
import { inr, ampm, istToday } from '../utils/format';
import { dmy, orderBy, orderShiftName, soldOn } from '../utils/shift';
import type { Order, Summary } from '../types';
import { freedUnprinted } from '../types';
import { isOrderNo, orderNumbers } from '../../../functions/src/orders';

type PayFilter = 'all' | 'unpaid' | 'cash' | 'online' | 'guest';
const PAY_FILTERS: PayFilter[] = ['all', 'unpaid', 'cash', 'online', 'guest'];
const payMatch = (o: Order, k: PayFilter) => k === 'all' || (o.status !== 'cancelled' && (
  k === 'guest' ? !!o.guest : k === 'unpaid' ? !o.guest && !o.payment && o.total > 0 : !o.guest && o.payment === k));
const PAGE = 50; // bills read per page (each bill read counts against the free daily reads)

const STATUS_CHIP: Record<Order['status'], string> = {
  confirmed: 'bg-primary-soft text-primary', billed: 'bg-[#1F5F4A] text-white font-bold', cancelled: 'bg-error/10 text-error',
};

/** Pending offline order shaped like an order so it can be shown/printed as a PROVISIONAL bill. */
export const pendingAsOrder = (p: PendingOrder): Order => {
  const d = new Date(p.createdAt);
  const ist = new Date(d.getTime() + 5.5 * 3600_000).toISOString();
  return {
    id: p.idempotencyKey, billNo: PROVISIONAL, date: ist.slice(0, 10), time: ist.slice(11, 19), waiterId: p.waiterId, waiterName: p.waiterName,
    tableId: p.tableId, tableLabel: p.tableLabel, total: p.total, status: 'confirmed', createdAt: p.createdAt, priceCategory: p.hall,
    items: p.items.map((i) => ({ ...i, description: i.description ?? '', amount: Math.round(i.unitPrice * 100) * i.quantity / 100 })),
  };
};

export function OrdersPage() {
  const { user } = useAuth();
  const { t } = useI18n();
  const { toast, confirm, errorText } = useUi();
  const isAdmin = user?.role === 'admin';
  // Today's bills only (the hotel's day): earlier days are closed every night and kept as totals (see Reports).
  const today = istToday();
  const [who, setWho] = useState(''); // admin: only this user's orders
  const { data, loading, error, reload } = useApi<{ orders: Order[]; summary: Summary; more?: boolean }>('/orders', { from: today, to: today, limit: String(PAGE), waiterId: who || undefined });
  // "Load more": next pages, appended (cleared whenever the first page reloads).
  const [extra, setExtra] = useState<{ orders: Order[]; more: boolean } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  useEffect(() => setExtra(null), [data]);
  const loaded = [...(data?.orders ?? []), ...(extra?.orders ?? [])].filter((o) => !who || o.waiterId === who);
  const users = isAdmin ? data?.summary.byWaiter ?? [] : [];
  const hasMore = extra ? extra.more : !!data?.more;
  const loadMore = async () => {
    const last = loaded.at(-1);
    if (!last) return;
    setLoadingMore(true);
    try {
      const r = await api<{ orders: Order[]; more: boolean }>('/orders', { query: { from: today, to: today, limit: String(PAGE), before: last.createdAt, waiterId: who || undefined } });
      setExtra((x) => ({ orders: [...(x?.orders ?? []), ...r.orders], more: r.more }));
    } catch (e) { toast(errorText(e), 'error'); } finally { setLoadingMore(false); }
  };
  const pending = usePending().filter((p) => p.waiterId === user?.id || isAdmin);
  const [provisional, setProvisional] = useState<Order | null>(null);
  const [params, setParams] = useSearchParams();
  const printKey = params.get('print');
  useEffect(() => { // just saved offline → show its bill so the waiter can print it straight away
    const p = printKey && pending.find((x) => x.idempotencyKey === printKey);
    if (p) setProvisional(pendingAsOrder(p));
    if (printKey) setParams({}, { replace: true });
  }, [printKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [pay, setPay] = useState<PayFilter>('all');
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  // A bill number typed in the search: asked from the server directly (1 read), even if its page is not loaded.
  const no = orderNumbers(q).length === 1 && /^(s\d{1,2}-)?\d{1,6}$/i.test(q.trim()) ? orderNumbers(q)[0]! : ''; // "12" (any shift) or "S1-12"
  const num = no && String(Number(no.split('-').at(-1)));
  const byNo = useApi<{ orders: Order[] }>(num ? '/orders' : null, { from: today, to: today, orderNo: num, waiterId: who || undefined });
  const pool = [...(byNo.data?.orders ?? []).filter((o) => num && (!who || o.waiterId === who) && !loaded.some((x) => x.id === o.id)), ...loaded];
  const shown = pool.filter((o) => payMatch(o, pay) && (!q.trim() || (no.startsWith('S') ? isOrderNo(o, no) :
    norm(`${o.billNo} ${o.tableLabel} ${o.waiterName} ${o.guestName ?? ''} ${o.items.map((i) => `${i.name} ${i.description}`).join(' ')}`).includes(norm(q)))));
  const pg = usePaged(shown, 10, `${today}|${q}|${pay}|${who}`); // 10 bills per page, newest first

  const discard = async (p: PendingOrder) => {
    if (await confirm({ title: t('net.discard'), message: t('net.discardConfirm', { table: p.tableLabel }), danger: true, confirmText: t('net.discard') })) removePending(p.idempotencyKey);
  };
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allShown = shown.length > 0 && shown.every((o) => selected.has(o.id));
  const toggleAll = () => setSelected(allShown ? new Set() : new Set(shown.map((o) => o.id)));
  const deleteSelected = async () => {
    // The server takes up to 500 ids per request.
    const chunks: string[][] = [];
    for (const id of selected) { if (!chunks.length || chunks.at(-1)!.length === 500) chunks.push([]); chunks.at(-1)!.push(id); }
    const send = (ids: string[], dryRun: boolean) => api<{ count: number; total?: number; backupPath?: string }>('/orders/delete',
      { method: 'POST', body: { mode: 'ids', ids, dryRun, ...(dryRun ? {} : { confirm: 'DELETE' }) } });
    try {
      const dry = await Promise.all(chunks.map((c) => send(c, true)));
      const count = dry.reduce((s, d) => s + d.count, 0), total = dry.reduce((s, d) => s + (d.total ?? 0), 0);
      const ok = await confirm({ title: t('orders.deleteSelected', { n: count }), message: t('settings.affected', { n: count, amount: inr(total) }), danger: true, confirmText: t('common.delete') });
      if (!ok) return;
      let n = 0, path = '';
      for (const c of chunks) { const r = await send(c, false); n += r.count; path = r.backupPath ?? path; }
      toast(t('settings.deleted', { n, path }), 'success');
      setSelected(new Set()); void reload();
    } catch (e) { toast(errorText(e), 'error'); }
  };

  return (
    <div>
      <PageHeader title={t('orders.title')} actions={isAdmin && selected.size > 0 &&
        <button className="btn-danger" onClick={deleteSelected}>🗑️ {t('orders.deleteSelected', { n: selected.size })}</button>} />

      {pending.length > 0 && (
        <section className="mb-5">
          <h2 className="font-bold mb-2">⏳ {t('orders.pending')}</h2>
          <div className="grid gap-2">
            {pending.map((p) => (
              <div key={p.idempotencyKey} className="card p-3 border-warning bg-accent-soft/50 flex flex-wrap items-center gap-3">
                <div className="flex-1 min-w-0">
                  <div className="font-bold">{inr(p.total)} <span className="chip bg-warning text-white ml-1">{t('net.pendingBadge')}</span></div>
                  <div className="text-sm text-muted">{p.waiterName} · {new Date(p.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</div>
                  {p.error && <div className="text-sm text-error font-semibold">{p.error}</div>}
                </div>
                <button className="btn-ghost bg-white !min-h-10" onClick={() => setProvisional(pendingAsOrder(p))}>🖨️ {t('bill.printProvisional')}</button>
                {p.error && <button className="btn-ghost bg-white !min-h-10 text-error" onClick={() => discard(p)}>{t('net.discard')}</button>}
              </div>
            ))}
          </div>
        </section>
      )}

      {!isAdmin && <p className="text-sm text-muted mb-2">{t('orders.mine')}</p>}
      <div className="relative mb-3">
        <span aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 text-muted">🔍</span>
        <input type="search" className="input pl-10 pr-10" placeholder={t('search.orders')} value={q} onChange={(e) => setQ(e.target.value)}
          aria-label={t('search.orders')} lang="en" autoCapitalize="none" autoCorrect="off" spellCheck={false} data-testid="orders-search" />
        {q && <button type="button" onClick={() => setQ('')} aria-label={t('common.close')} className="absolute right-1 top-1/2 -translate-y-1/2 grid place-items-center h-10 w-10 text-muted">✕</button>}
      </div>

      {(users.length > 0 || who) && (
        <div className="flex gap-2 overflow-x-auto pb-2 mb-1 -mx-1 px-1" role="tablist" aria-label={t('uwise.title')} data-testid="user-filter">
          {[{ key: '', label: t('uwise.all'), orders: users.reduce((n, w) => n + w.orders, 0) }, ...users].map((w) => (
            <button key={w.key} role="tab" aria-selected={who === w.key} onClick={() => { setWho(w.key); setSelected(new Set()); }} data-testid={`user-filter-${w.key || 'all'}`}
              className={`chip whitespace-nowrap border !min-h-10 ${who === w.key ? 'bg-secondary text-white border-secondary' : 'bg-white border-line'}`}>👤 {w.label} ({w.orders})</button>
          ))}
        </div>
      )}
      <div className="flex gap-2 overflow-x-auto pb-2 mb-2 -mx-1 px-1" role="tablist" aria-label={t('pay.title')}>
        {PAY_FILTERS.map((k) => (
          <button key={k} role="tab" aria-selected={pay === k} onClick={() => setPay(k)} data-testid={`pay-filter-${k}`}
            className={`chip whitespace-nowrap border !min-h-10 ${pay === k ? 'bg-ink text-white border-ink' : 'bg-white border-line'}`}>
            {t(`pay.filter.${k}`)}{data ? ` (${loaded.filter((o) => payMatch(o, k)).length}${hasMore ? '+' : ''})` : ''}</button>
        ))}
      </div>

      {loading && !data ? <SkeletonList rows={5} /> : error ? <Empty text={errorText(error)} onRetry={() => reload()} /> : !pool.length ? <Empty text={t('orders.none')} /> : !shown.length ? <Empty text={t('search.none', { q })} /> : (
        <>
          {isAdmin && (
            <label className="card px-3 py-2 mb-2 flex items-center gap-3 font-semibold cursor-pointer select-none" data-testid="orders-select-all">
              <input type="checkbox" className="h-5 w-5 accent-primary" checked={allShown} onChange={toggleAll}
                ref={(el) => { if (el) el.indeterminate = selected.size > 0 && !allShown; }} />
              <span>{t('orders.selectAll', { n: shown.length })}</span>
              {selected.size > 0 && <button type="button" className="ml-auto text-sm text-primary" onClick={(e) => { e.preventDefault(); setSelected(new Set()); }}>{t('orders.clearSel')}</button>}
            </label>
          )}
          <div className="mb-3 text-sm font-semibold text-muted">{t('common.orders')}: {data?.summary.orderCount ?? 0} · {t('common.total')}: <span className="text-ink">{inr(data?.summary.totalAmount ?? 0)}</span></div>
          <div className="grid gap-2">
            {pg.rows.map((o) => (
              // Big, glanceable card: left = order no + table + hall, right = amount + print + paid; then date/time; then items.
              <div key={o.id} className={`card p-3 sm:p-4 flex items-start gap-3 ${o.status === 'cancelled' ? 'opacity-70' : ''}`} data-testid="order-card">
                {isAdmin && <input type="checkbox" className="h-6 w-6 mt-1.5 shrink-0 accent-primary" checked={selected.has(o.id)} onChange={() => toggle(o.id)} aria-label={o.billNo} />}
                <Link to={`/orders/${o.id}`} className="flex-1 min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className={`text-xl sm:text-2xl font-extrabold leading-tight ${o.status === 'cancelled' ? 'line-through' : ''}`}>{t('bill.billNo')} {o.billNo}</div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {o.tableLabel && <span className="chip bg-ink text-white text-base sm:text-lg font-extrabold !px-3 !py-0.5" data-testid="order-table">{t('common.table')} {o.tableLabel}</span>}
                        {o.parcel && <span className="chip bg-accent-soft text-primary-dark text-base font-bold !py-0.5">🥡 {t('parcel.title')}</span>}
                        {o.priceCategory && <span data-testid="order-hall" className={`chip text-base sm:text-lg font-extrabold !px-3 !py-0.5 border ${o.priceCategory === 'ac' ? 'bg-[#E3F0FB] text-[#1D4E89] border-[#9CC3EA]' : 'bg-accent-soft text-primary-dark border-accent/60'}`}>
                          {o.priceCategory === 'ac' ? '❄️' : '🌀'} {t(`hall.${o.priceCategory}`)}</span>}
                      </div>
                    </div>
                    <div className="text-right shrink-0 flex flex-col items-end gap-1">
                      <div className="text-2xl font-extrabold tabular-nums leading-tight">{inr(o.total)}</div>
                      {o.discount && !o.guest ? <span className="text-sm text-error font-bold tabular-nums">−{inr(o.discount)}</span> : null}
                      <span className={`chip text-sm whitespace-nowrap ${STATUS_CHIP[o.status]}`}>{o.status === 'billed' ? `✓ ${t('bill.stampPrinted')}${(o.printCount ?? 1) > 1 ? ` ×${o.printCount}` : ''}` : o.status === 'cancelled' ? t('bill.cancelled') : (o.printCount ?? 0) > 0 ? `🖨️ ${t('limit.pending')}` : t('bill.notPrinted')}</span>
                      {o.status !== 'cancelled' && <span className={`chip text-sm whitespace-nowrap ${o.guest ? 'bg-accent-soft text-primary-dark' : o.payment === 'cash' ? 'bg-success/15 text-success' : o.payment === 'online' ? 'bg-secondary-soft text-secondary' : 'bg-error/10 text-error'}`}>
                        {o.guest ? `🎁 ${o.guestName || t('bill.guest')}` : o.payment ? t(`pay.${o.payment}`) : t('pay.unpaid')}</span>}
                    </div>
                  </div>
                  <div className="mt-2 text-sm sm:text-base font-semibold text-muted tabular-nums" data-testid="order-when">🕒 {dmy(soldOn(o))} · {orderShiftName(t, o)} · {ampm(o.time)}</div>
                  {o.waiterName && <div className="mt-0.5 text-sm sm:text-base font-bold" data-testid="order-by">👤 {orderBy(t, o)}</div>}
                  {(freedUnprinted(o) || o.seatName || o.conflict || (isAdmin && o.offline)) && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {freedUnprinted(o) && <span className="chip bg-error text-white text-sm font-bold !py-0.5" data-testid="freed-unprinted">⚠️ {t('bill.freedShort')}</span>}
                      {o.seatName && <span className="chip bg-bg border border-line text-sm !py-0.5">{o.persons ? `👥 ${o.persons} · ` : ''}{o.seatName}</span>}
                      {isAdmin && o.offline && <span className="chip bg-bg border border-line text-sm !py-0.5">📴 {t('orders.offline')}</span>}
                      {o.conflict && <span className="text-sm font-semibold text-warning">⚠️ {t('orders.conflict')}</span>}
                    </div>
                  )}
                  <ul className="mt-2 border-t border-line pt-2 text-base space-y-1">
                    {o.items.map((i, k) => <li key={k} className="flex justify-between gap-2"><span className="min-w-0">{i.name}{i.description ? ` (${i.description})` : ''} <span className="text-muted font-semibold">×{i.quantity}</span></span><span className="tabular-nums shrink-0">{inr(i.amount)}</span></li>)}
                  </ul>
                </Link>
              </div>
            ))}
          </div>
          <Pager p={pg} />
          {hasMore && (
            <button className="btn-ghost bg-white w-full mt-3 !min-h-12" disabled={loadingMore} onClick={loadMore} data-testid="orders-load-more">
              {loadingMore ? <Spinner /> : '⬇️'} {t('orders.loadMore')}</button>
          )}
        </>
      )}

      <Modal open={!!provisional} onClose={() => setProvisional(null)} title={t('bill.printProvisional')}>
        {provisional && <BillView order={provisional} />}
      </Modal>
    </div>
  );
}
