import { useState } from 'react';
import { useI18n } from '../i18n';
import { useApi } from '../hooks';
import { SimpleChart } from '../components/Chart';
import { Empty, PageHeader, SkeletonList, useUi } from '../components/ui';
import { Pager, usePaged } from '../components/Pager';
import { inr, monthLabel } from '../utils/format';
import type { Summary } from '../types';

type Period = Summary & { expensesTotal: number; openingCash: number; halls: Partial<Record<'ac' | 'nonac', Summary>> };
type Row = Period & { month?: string; year?: string; current?: boolean };
type History = { months: Row[]; years: Row[] };

/**
 * History: one record per month of this year (the current month so far + closed months) and one per ended year.
 * Bills are kept only for today; each day, month and year is closed into such a record automatically.
 */
export default function HistoryPage() {
  const { t } = useI18n();
  const { errorText } = useUi();
  const { data, loading, error, reload } = useApi<History>('/history');
  const [tab, setTab] = useState<'months' | 'years'>('months');
  const rows: Row[] = tab === 'months' ? data?.months ?? [] : data?.years ?? [];
  const pg = usePaged(rows, 12, tab);
  const chart = [...rows].reverse();
  const key = (r: Row) => r.month ?? r.year ?? '';
  const label = (r: Row) => (r.month ? monthLabel(r.month) : r.year ?? '');

  return (
    <div>
      <PageHeader title={t('history.title')} />
      <p className="text-muted mb-3">{t('history.help')}</p>
      <div className="grid grid-cols-2 gap-2 mb-4 max-w-md" role="tablist">
        {(['months', 'years'] as const).map((k) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} data-testid={`history-${k}`}
            className={`btn border !min-h-11 ${tab === k ? 'bg-ink text-white border-ink' : 'bg-white border-line text-ink'}`}>
            {k === 'months' ? `📅 ${t('history.months')}` : `🗓️ ${t('history.years')}`}{data ? ` (${(k === 'months' ? data.months : data.years).length})` : ''}</button>
        ))}
      </div>
      {loading && !data ? <SkeletonList rows={4} /> : error ? <Empty text={errorText(error)} onRetry={() => reload()} /> : !rows.length ? <Empty text={tab === 'months' ? t('history.none') : t('history.noYears')} /> : (
        <div className="space-y-4">
          {chart.length > 1 && (
            <section className="card p-4">
              <h2 className="font-bold mb-3">{t('dash.sales')}</h2>
              <SimpleChart type="bar" label={t('dash.sales')} labels={chart.map(key)} values={chart.map((r) => r.totalAmount)} color="#B4441B" format={inr} />
            </section>
          )}
          <div className="grid gap-3 md:grid-cols-2">
            {pg.rows.map((r) => {
              const profit = Math.round((r.totalAmount - (r.expensesTotal ?? 0)) * 100) / 100;
              return (
                <details key={key(r)} className="card p-4" data-testid="history-row">
                  <summary className="cursor-pointer flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-bold text-lg">{label(r)}{r.current ? <span className="chip bg-accent-soft text-primary-dark text-xs ml-2">{t('history.soFar')}</span> : null}</span>
                    <span className="font-bold text-primary text-lg tabular-nums">{inr(r.totalAmount)}</span>
                  </summary>
                  <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-2 mt-3 text-sm">
                    {([
                      [t('dash.expenses'), inr(r.expensesTotal ?? 0)], [profit >= 0 ? t('dash.netProfit') : t('dash.netLoss'), inr(Math.abs(profit))],
                      [t('pay.cash'), inr(r.cashAmount ?? 0)], [t('pay.online'), inr(r.onlineAmount ?? 0)], [t('pay.unpaid'), inr(r.unpaidAmount ?? 0)],
                      [t('dash.bills'), r.orderCount], [t('dash.thalis'), r.thaliCount], [t('bill.discount'), inr(r.discountAmount ?? 0)],
                      [t('bill.guest'), inr(r.guestAmount ?? 0)], [t('reports.extra'), inr(r.extraAmount)], [t('cash.opening'), inr(r.openingCash ?? 0)],
                    ] as [string, string | number][]).map(([k, v]) => <div key={k}><dt className="text-muted">{k}</dt><dd className="font-bold tabular-nums">{v}</dd></div>)}
                  </dl>
                  <table className="w-full text-sm mt-3">
                    <thead><tr><th className="th">{t('common.hall')}</th><th className="th text-right">{t('dash.bills')}</th><th className="th text-right">{t('dash.thalis')}</th><th className="th text-right">{t('common.amount')}</th></tr></thead>
                    <tbody>{(['ac', 'nonac'] as const).map((h) => { const x = r.halls?.[h]; return (
                      <tr key={h}><td className="td font-semibold">{t(`hall.${h}`)}</td><td className="td text-right tabular-nums">{x?.orderCount ?? 0}</td><td className="td text-right tabular-nums">{x?.thaliCount ?? 0}</td><td className="td text-right tabular-nums">{inr(x?.totalAmount ?? 0)}</td></tr>); })}</tbody>
                  </table>
                  {r.byItem.length > 0 && (
                    <table className="w-full text-sm mt-3">
                      <thead><tr><th className="th">{t('common.item')}</th><th className="th text-right">{t('common.qty')}</th><th className="th text-right">{t('common.amount')}</th></tr></thead>
                      <tbody>{r.byItem.slice(0, 15).map((i) => <tr key={i.menuItemId}><td className="td">{i.name}</td><td className="td text-right tabular-nums">{i.quantity}</td><td className="td text-right tabular-nums">{inr(i.amount)}</td></tr>)}</tbody>
                    </table>
                  )}
                </details>
              );
            })}
          </div>
          <Pager p={pg} />
        </div>
      )}
    </div>
  );
}
