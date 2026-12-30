import { useMemo, useState } from 'react';
import { useAuth } from '../auth/AuthContext';
import { useI18n } from '../i18n';
import { useApi } from '../hooks';
import { Filters, filterQuery, initialFilters, PRESETS, WAITER_PRESETS, type FilterState } from '../components/Filters';
import { Loader } from '../components/Brand';
import { Empty, Modal, PageHeader, SkeletonList, Stat, useUi } from '../components/ui';
import { reportModel, reportPdf, shareOrDownload, HOTEL, type ReportModel } from '../exports';
import { ReportPreview } from '../components/ReportPreview';
import { Pager, usePaged } from '../components/Pager';
import { saveReport } from '../utils/saveFolder';
import { dmy, orderShiftName, reportName, soldOn, orderBy, orderHall } from '../utils/shift';
import { api } from '../services/api';
import { inr, istToday, ampm } from '../utils/format';
import type { Expense, Order, Summary } from '../types';
import { billSeq } from '../../../functions/src/orders';

export const rangeLabel = (f: Pick<FilterState, 'from' | 'to' | 'fromTime' | 'toTime'>) =>
  `${f.from}${f.fromTime ? ` ${f.fromTime}` : ''}${f.to !== f.from || f.toTime ? ` to ${f.to}${f.toTime ? ` ${f.toTime}` : ''}` : ''}`;

type OrdersRes = { from: string; to: string; orders: Order[]; summary: Summary };
type ReportRes = { from: string; to: string; summary: Summary; wholeMonths: boolean; openingCash: number; expensesTotal: number; expenseItems: { name: string; amount: number }[] };

/**
 * Reports by day / week / month / quarter / year. Admin totals come from the day totals and (for earlier months)
 * the monthly roll-ups, so long periods stay cheap; the bill-by-bill list is shown only for the current month.
 * Preview first, then save (fixed folder if chosen in Settings) or share.
 */
export default function ReportsPage() {
  const { user } = useAuth();
  const { t } = useI18n();
  const { toast, errorText } = useUi();
  const isAdmin = user?.role === 'admin';
  const [f, setF] = useState(initialFilters('today'));
  const timed = !!(f.fromTime || f.toTime || f.waiterId || f.menuItemId);
  // Only today's bills are kept (earlier days are closed into totals), so the bill list exists only for today.
  const hasToday = f.to >= istToday();
  // Admin: fast totals for any period (unless filtered by time/waiter/item → computed from the bills).
  const report = useApi<ReportRes>(isAdmin && !timed ? '/report' : null, { from: f.from, to: f.to });
  // Admin: today's bill-by-bill list reads every bill (up to ~2,000 reads), so it loads only on "Show today's bills".
  const [showBills, setShowBills] = useState(false);
  const orders = useApi<OrdersRes>(!isAdmin || timed || (hasToday && showBills) ? '/orders' : null, filterQuery(f));
  const summary = isAdmin && !timed ? report.data?.summary : orders.data?.summary;
  const range = isAdmin && !timed ? report.data : orders.data;
  const loading = (isAdmin && !timed ? report.loading && !report.data : orders.loading && !orders.data);
  const error = isAdmin && !timed ? report.error : orders.error;
  const [busy, setBusy] = useState(false);
  const [withExpense, setWithExpense] = useState(true);
  const [preview, setPreview] = useState<ReportModel | null>(null);
  const itemsPg = usePaged(summary?.byItem ?? [], 20, `${f.from}|${f.to}`);
  // Detailed transactions: newest first, 10 bills per page.
  const latestFirst = useMemo(() => [...(orders.data?.orders ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || billSeq(b) - billSeq(a)), [orders.data]);
  const billsPg = usePaged(latestFirst, 10, JSON.stringify(f));

  const build = async () => {
    if (!summary || !range) return null;
    const { from, to } = range; // server-clamped range (waiters: own orders, last 30 days)
    // Expenses per item for the period (closed days keep item totals; today's entries are live).
    const expenses = !withExpense ? undefined : report.data && !timed ? report.data.expenseItems
      : (await api<{ expenses: Expense[] }>('/expenses', { query: { from, to } })).expenses.map((e) => ({ name: e.description, amount: e.amount }));
    const note = report.data?.wholeMonths && !timed ? 'Earlier months are counted as whole months (monthly totals).' : undefined; // PDF is English
    return reportModel(summary, rangeLabel({ ...f, from, to }), { expenses, openingCash: report.data?.openingCash, note });
  };
  const openPreview = async () => {
    setBusy(true);
    try { setPreview(await build()); } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); }
  };
  const exportPdf = async (share: boolean) => {
    setBusy(true);
    try {
      const m = preview ?? await build();
      if (!m) return;
      const blob = await reportPdf(m);
      const name = reportName();
      if (share) {
        const r = await shareOrDownload(blob, name, `${HOTEL} report ${m.range}`);
        if (r !== 'cancelled') toast(r === 'shared' ? t('bill.shared') : t('bill.downloaded'), 'success');
      } else {
        const r = await saveReport(blob, name);
        toast(r === 'saved' ? t('reports.savedFolder', { name }) : t('reports.savedDownloads', { name }), 'success');
      }
    } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); }
  };

  const s = summary;
  return (
    <div>
      <PageHeader title={t('reports.title')} />
      <Filters value={f} onChange={setF} admin={isAdmin} presets={isAdmin ? PRESETS : WAITER_PRESETS} />
      {busy && <Loader full label={t('loader.export')} />}
      {loading ? <SkeletonList /> : error ? <Empty text={errorText(error)} onRetry={() => { void report.reload(); void orders.reload(); }} /> : s && range && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-3">
            <Stat label={t('reports.totalOrders')} value={s.orderCount} />
            <Stat label={t('reports.totalThalis')} value={s.thaliCount} tone="secondary" />
            <Stat label={t('pay.cash')} value={inr(s.cashAmount ?? 0)} tone="success" />
            <Stat label={t('pay.online')} value={inr(s.onlineAmount ?? 0)} tone="secondary" />
            <Stat label={t('bill.discount')} value={inr(s.discountAmount ?? 0)} tone="error" hint={t('dash.discountHint', { n: s.discountOrders ?? 0, th: s.discountThalis ?? 0 })} />
            <Stat label={t('bill.guest')} value={inr(s.guestAmount ?? 0)} tone="accent" hint={t('dash.guestHint', { n: s.guestCount ?? 0 })} />
            <Stat label={`🥡 ${t('parcel.count')}`} value={s.parcelCount ?? 0} tone="accent" hint={t('parcel.countHint', { amount: inr(s.parcelAmount ?? 0) })} />
            <Stat label={t('reports.extra')} value={inr(s.extraAmount)} tone="accent" />
            <Stat label={t('reports.collection')} value={inr(s.totalAmount)} tone="primary" />
          </div>
          {s.cancelledCount > 0 && <p className="text-sm text-muted mb-2">{t('reports.cancelledNote', { n: s.cancelledCount })}</p>}
          {report.data?.wholeMonths && !timed && <p className="text-sm text-warning font-semibold mb-2">ℹ️ {t('reports.wholeMonths')}</p>}

          <div className="card p-4 mb-4">
            <div className="font-bold mb-3">📤 {t('reports.download')} / {t('reports.share')}</div>
            <div className="label">{t('reports.pdfType')}</div>
            <div className="grid grid-cols-2 gap-2 mb-3" role="radiogroup" aria-label={t('reports.pdfType')}>
              {([true, false] as const).map((w) => (
                <button key={String(w)} type="button" role="radio" aria-checked={withExpense === w} onClick={() => { setWithExpense(w); setPreview(null); }}
                  data-testid={w ? 'pdf-with-expense' : 'pdf-without-expense'}
                  className={`btn border ${withExpense === w ? 'bg-ink text-white border-ink' : 'bg-white border-line text-ink'}`}>
                  {w ? '🧾 ' + t('reports.withExpense') : '📄 ' + t('reports.withoutExpense')}</button>
              ))}
            </div>
            <div className="grid grid-cols-1 min-[420px]:grid-cols-3 gap-2">
              <button className="btn-secondary" disabled={busy} onClick={openPreview} data-testid="preview-pdf">👁️ {t('reports.preview')}</button>
              <button className="btn-primary" disabled={busy} onClick={() => exportPdf(false)} data-testid="export-pdf">⬇️ {t('reports.savePdf')}</button>
              <button className="btn-ghost" disabled={busy} onClick={() => exportPdf(true)} data-testid="share-pdf">📤 {t('reports.sharePdf')}</button>
            </div>
            <p className="text-xs text-muted mt-2">{t('reports.nameNote', { name: reportName() })} {t('reports.englishNote')}</p>
          </div>

          <h2 className="font-bold mb-2">{t('reports.itemSummary')}</h2>
          <div className="card overflow-x-auto mb-4">
            <table className="w-full text-sm">
              <thead><tr><th className="th">{t('common.item')}</th><th className="th text-right">{t('common.qty')}</th><th className="th text-right">{t('common.amount')}</th></tr></thead>
              <tbody>{itemsPg.rows.map((i) => <tr key={i.menuItemId}><td className="td">{i.name}{i.isThali ? ' 🍽️' : ''}</td><td className="td text-right tabular-nums">{i.quantity}</td><td className="td text-right tabular-nums">{inr(i.amount)}</td></tr>)}</tbody>
            </table>
          </div>
          <Pager p={itemsPg} testId="items-pager" />

          <h2 className="font-bold mb-2">{t('reports.detailed')}</h2>
          {isAdmin && !timed && hasToday && !showBills ? (
            <div className="card p-4 text-center">
              <button className="btn-secondary" onClick={() => setShowBills(true)} data-testid="show-bills">📋 {t('reports.showBills')}</button>
              <p className="text-xs text-muted mt-2">{t('reports.billsHint')}</p>
            </div>
          ) : !orders.data ? <Empty text={t('reports.detailMonthOnly')} /> : !orders.data.orders.length ? <Empty text={t('orders.none')} /> : (
            <>
            {/* Phones: one card per bill (no sideways scrolling); tablets/laptops: the full table */}
            <div className="grid gap-2 sm:hidden" data-testid="bills-cards">
              {billsPg.rows.map((o) => (
                <div key={o.id} className={`card p-3 ${o.status === 'cancelled' ? 'opacity-60' : ''}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className={`font-bold ${o.status === 'cancelled' ? 'line-through' : ''}`}>{t('bill.billNo')} {o.billNo}</div>
                      <div className="text-xs text-muted">{dmy(soldOn(o))} · {orderShiftName(t, o)} · {ampm(o.time)}{orderHall(t, o) && ` · ${orderHall(t, o)}`}{o.tableLabel ? ` · ${t('common.table')} ${o.tableLabel}` : ''}</div>
                      {o.waiterName && <div className="text-xs font-semibold">👤 {orderBy(t, o)}</div>}
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-bold tabular-nums">{inr(o.total)}</div>
                      <div className="text-xs text-muted">{o.guest ? t('bill.guest') : o.payment ? t(`pay.${o.payment}`) : '—'}{o.discount ? <span className="text-error"> · −{inr(o.discount)}</span> : null}</div>
                    </div>
                  </div>
                  <ul className="mt-2 border-t border-line pt-1.5 text-sm space-y-0.5">
                    {o.items.map((i, k) => <li key={k} className="flex justify-between gap-2"><span className="min-w-0">{i.name}{i.description ? ` (${i.description})` : ''} <span className="text-muted">×{i.quantity}</span></span><span className="tabular-nums shrink-0">{inr(i.amount)}</span></li>)}
                  </ul>
                </div>
              ))}
            </div>
            <div className="card overflow-x-auto max-sm:hidden">
              <table className="w-full text-sm min-w-[760px]">
                <thead><tr>{(['bill.billNo', 'common.date', 'common.time', 'common.waiter', 'common.hall', 'common.table', 'common.item', 'common.qty', 'common.amount', 'pay.title', 'common.total'] as const).map((k) =>
                  <th key={k} className={`th ${['common.qty', 'common.amount', 'common.total'].includes(k) ? 'text-right' : ''}`}>{t(k)}</th>)}</tr></thead>
                <tbody>{billsPg.rows.flatMap((o) => o.items.map((i, k) => (
                  <tr key={`${o.id}-${k}`} className={o.status === 'cancelled' ? 'line-through text-muted' : ''}>
                    <td className="td">{k ? '' : o.billNo}</td><td className="td">{k ? '' : soldOn(o)}</td><td className="td">{k ? '' : `${ampm(o.time)} · ${orderShiftName(t, o)}`}</td>
                    <td className="td">{k ? '' : o.waiterName}</td><td className="td">{k ? '' : orderHall(t, o)}</td><td className="td">{k ? '' : o.tableLabel}</td>
                    <td className="td">{i.name}{i.description ? ` (${i.description})` : ''}</td>
                    <td className="td text-right tabular-nums">{i.quantity}</td><td className="td text-right tabular-nums">{inr(i.amount)}</td>
                    <td className="td">{k ? '' : o.guest ? t('bill.guest') : o.payment ? t(`pay.${o.payment}`) : '—'}</td>
                    <td className="td text-right tabular-nums font-semibold">{k ? '' : inr(o.total)}{!k && o.discount ? <div className="text-xs text-error">−{inr(o.discount)}</div> : null}</td>
                  </tr>)))}</tbody>
              </table>
            </div>
            <Pager p={billsPg} testId="bills-pager" /></>
          )}
        </>
      )}

      <Modal open={!!preview} onClose={() => setPreview(null)} title={`👁️ ${t('reports.preview')}`}
        footer={<><button className="btn-ghost" onClick={() => exportPdf(true)} disabled={busy}>📤 {t('reports.sharePdf')}</button>
          <button className="btn-primary" onClick={() => exportPdf(false)} disabled={busy} data-testid="preview-save">⬇️ {t('reports.savePdf')}</button></>}>
        {preview && <ReportPreview m={preview} />}
      </Modal>
    </div>
  );
}
