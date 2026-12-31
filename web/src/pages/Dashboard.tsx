import { useState } from 'react';
import { Link } from 'react-router';
import { useI18n } from '../i18n';
import { useApi } from '../hooks';
import { Filters, filterQuery, initialFilters } from '../components/Filters';
import { SimpleChart } from '../components/Chart';
import { Empty, PageHeader, SkeletonGrid, Stat, useUi } from '../components/ui';
import { inr, ampm } from '../utils/format';
import { orderShiftName, shiftName, orderBy, orderHall } from '../utils/shift';
import { checksSeen } from '../utils/checks';
import type { Bucket, Order, Summary } from '../types';

interface Dash { from: string; to: string; summary: Summary; recent: Order[]; expensesTotal?: number; openingCash?: number; wholeMonths?: boolean }
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Admin home: money (income − expenses), cash in counter, payments, discount/guest, halls & shifts, items, latest bills. */
export default function DashboardPage() {
  const { t, lang } = useI18n();
  const { errorText } = useUi();
  const [f, setF] = useState(initialFilters('today'));
  const { data, loading, error, reload } = useApi<Dash>('/dashboard', filterQuery(f), { poll: 300_000 }); // every 5 min (≈15 reads each)
  const s = data?.summary;
  const [seen] = useState(checksSeen);
  const fresh = useApi<{ count: number; alerts: number }>('/checks/new', { since: seen }).data;
  const longDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(`${lang}-IN`, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const avg = s && s.orderCount ? Math.round(s.totalAmount / s.orderCount) : 0;
  const spent = data?.expensesTotal ?? 0;
  const net = r2((s?.totalAmount ?? 0) - spent);
  const counter = r2((data?.openingCash ?? 0) + (s?.cashAmount ?? 0) - spent);

  return (
    <div className="space-y-4">
      <PageHeader back={false} title={t('dash.title')} actions={<Link to="/shift" className="btn-ghost bg-white">🧾 {t('shift.title')}</Link>} />
      <Filters value={f} onChange={setF} times={false} />
      {!!fresh?.count && <Link to="/checks" className={`flex min-h-12 items-center justify-between gap-2 rounded-2xl border-2 px-3 py-2 font-semibold ${fresh.alerts ? 'border-error bg-error/10 text-error' : 'border-line bg-white'}`} data-testid="checks-new"><span>🛡️ {t('checks.new', { n: fresh.count >= 20 ? '20+' : fresh.count })}</span><span aria-hidden>→</span></Link>}
      {loading && !data ? <SkeletonGrid count={4} /> : error && !data ? <Empty text={errorText(error)} onRetry={() => reload()} /> : s && data && (
        <>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-base font-semibold" data-testid="dash-period"><span>📅 {t('dash.showing', { range: '' }).trim()}</span>
            <b className="rounded-xl bg-primary px-3 py-1.5 font-sans text-lg tabular-nums text-white shadow-sm sm:text-xl">{data.from === data.to ? longDate(data.from) : `${longDate(data.from)} → ${longDate(data.to)}`}</b></p>
          {data.wholeMonths && <p className="text-sm text-warning font-semibold -mt-2">ℹ️ {t('reports.wholeMonths')}</p>}

          {/* Money: income − expenses = gross profit */}
          <div>
            <h2 className="font-bold mb-2">{t('dash.money')}</h2>
            <div className="grid grid-cols-1 min-[420px]:grid-cols-3 gap-3" data-testid="dash-profit">
              <Stat icon="💰" label={t('dash.income')} value={inr(s.totalAmount)} tone="secondary" hint={t('dash.incomeHint', { n: s.orderCount })} testId="stat-income" />
              <Stat icon="🧾" label={t('dash.expenses')} value={`− ${inr(spent)}`} tone="error" hint={t('dash.expensesHint')} testId="stat-expenses" />
              <Stat icon={net >= 0 ? '📈' : '📉'} label={net >= 0 ? t('dash.netProfit') : t('dash.netLoss')} value={inr(Math.abs(net))} tone={net >= 0 ? 'success' : 'error'}
                hint={t('dash.netHint')} testId="stat-net" />
            </div>
          </div>

          {/* Payments + cash in counter */}
          <div>
            <h2 className="font-bold mb-2">{t('dash.payments')}</h2>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" data-testid="dash-payments">
              <Stat icon="💵" label={t('pay.cash')} value={inr(s.cashAmount ?? 0)} tone="success" testId="stat-cash" />
              <Stat icon="📱" label={t('pay.online')} value={inr(s.onlineAmount ?? 0)} tone="secondary" testId="stat-online" />
              <Stat icon="⏳" label={t('pay.unpaid')} value={inr(s.unpaidAmount ?? 0)} tone={(s.unpaidAmount ?? 0) > 0 ? 'error' : 'ink'} hint={t('pay.unpaidHint')} />
              <Stat icon="🗄️" label={t('dash.cashCounter')} value={inr(counter)} tone="primary" testId="stat-counter"
                hint={t('dash.cashCounterHint', { open: inr(data.openingCash ?? 0), cash: inr(s.cashAmount ?? 0), exp: inr(spent) })} />
            </div>
          </div>

          {/* Sales details */}
          <div>
            <h2 className="font-bold mb-2">{t('dash.salesDetails')}</h2>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <Stat icon="🧾" label={t('dash.bills')} value={s.orderCount} hint={s.cancelledCount ? t('reports.cancelledNote', { n: s.cancelledCount }) : undefined} />
              <Stat icon="🍽️" label={t('dash.thalis')} value={s.thaliCount} tone="secondary" />
              <Stat icon="🥡" label={t('parcel.count')} value={s.parcelCount ?? 0} tone="accent" hint={t('parcel.countHint', { amount: inr(s.parcelAmount ?? 0) })} testId="stat-parcel" />
              <Stat icon="🏷️" label={t('bill.discount')} value={inr(s.discountAmount ?? 0)} tone="error" hint={t('dash.discountHint', { n: s.discountOrders ?? 0, th: s.discountThalis ?? 0 })} testId="stat-discount" />
              <Stat icon="🎁" label={t('bill.guest')} value={inr(s.guestAmount ?? 0)} tone="accent" hint={t('dash.guestHint', { n: s.guestCount ?? 0 })} testId="stat-guest" />
              <Stat icon="➗" label={t('dash.avgBill')} value={inr(avg)} hint={t('dash.avgHint')} />
              <Stat icon="➕" label={t('reports.extra')} value={inr(s.extraAmount)} tone="accent" hint={t('dash.extraHint')} />
              <Stat icon="🗄️" label={t('cash.opening')} value={inr(data.openingCash ?? 0)} hint={t('cash.notIncome')} />
              <Stat icon="📊" label={t('dash.gross')} value={inr(s.grossAmount ?? s.totalAmount)} hint={t('dash.grossHint')} />
            </div>
          </div>

          {s.orderCount === 0 ? <Empty text={t('orders.none')} /> : (
            <>
              <div className="grid gap-4 2xl:grid-cols-2">
                <BucketTable title={t('dash.hallSplit')} rows={s.byCategory ?? []} label={(b) => (b.key === 'ac' || b.key === 'nonac' ? t(`hall.${b.key}`) : b.label)} testId="dash-halls" />
                <BucketTable title={t('dash.shiftSplit')} rows={s.byShift ?? []} label={(b) => shiftName(t, b.key)} testId="dash-shifts" />
              </div>
              <div className="grid gap-4 lg:grid-cols-2">
                {s.byDay.length > 1 && (
                  <section className="card p-4 min-w-0">
                    <h2 className="font-bold mb-3">{t('dash.dailySales')}</h2>
                    <SimpleChart type="bar" label={t('dash.dailySales')} labels={s.byDay.map((d) => d.label.slice(5))} values={s.byDay.map((d) => d.amount)}
                      color="#B4441B" format={inr} extra={(i) => `${s.byDay[i]!.orders} ${t('dash.orders')}`} />
                  </section>
                )}
                <section className="card p-4 min-w-0">
                  <h2 className="font-bold mb-3">{t('reports.itemSummary')}</h2>
                  <ul className="divide-y divide-line">
                    {s.byItem.slice(0, 8).map((i) => (
                      <li key={i.menuItemId} className="flex items-center justify-between gap-2 py-2 text-sm">
                        <span className="min-w-0 truncate">{i.name}</span>
                        <span className="shrink-0 tabular-nums"><b>×{i.quantity}</b> <span className="text-muted">· {inr(i.amount)}</span></span>
                      </li>
                    ))}
                  </ul>
                </section>
              </div>

              <section className="card p-4">
                <div className="flex items-center justify-between mb-2">
                  <h2 className="font-bold">{t('dash.recent')}</h2>
                  <Link to="/orders" className="text-sm font-semibold text-primary">{t('nav.orders')} →</Link>
                </div>
                <ul className="divide-y divide-line">
                  {data.recent.slice(0, 5).map((o) => ( // latest 5 only
                    <li key={o.id}>
                      <Link to={`/orders/${o.id}`} className={`flex items-center justify-between gap-2 py-2 ${o.status === 'cancelled' ? 'opacity-60 line-through' : ''}`}>
                        <span className="min-w-0"><b className="text-primary">{t('bill.billNo')} {o.billNo}</b> <span className="text-sm text-muted">{[orderShiftName(t, o), ampm(o.time), orderHall(t, o), o.tableLabel, orderBy(t, o)].filter(Boolean).join(' · ')}</span></span>
                        <span className="shrink-0 text-right"><b className="tabular-nums">{inr(o.total)}</b>
                          <span className="block text-xs text-muted">{o.guest ? `🎁 ${t('bill.guest')}` : o.payment ? t(`pay.${o.payment}`) : t('pay.unpaid')}</span></span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            </>
          )}
        </>
      )}
    </div>
  );
}

function BucketTable({ title, rows, label, testId }: { title: string; rows: Bucket[]; label: (b: Bucket) => string; testId: string }) {
  const { t } = useI18n();
  return (
    <section className="card p-4 min-w-0 overflow-x-auto" data-testid={testId}>
      <h2 className="font-bold mb-2">{title}</h2>
      {/* Phones: one compact row per hall/shift (5 columns do not fit); tablets and up: the table. */}
      <ul className="sm:hidden divide-y divide-line">
        {rows.map((b) => (
          <li key={b.key} className="py-2">
            <div className="flex items-baseline justify-between gap-2"><span className="font-semibold">{label(b)}</span><b className="tabular-nums">{inr(b.amount)}</b></div>
            <div className="text-xs text-muted tabular-nums">{t('dash.bills')}: {b.orders} · {t('dash.thalis')}: {b.thalis ?? 0} · {t('bill.discount')}: <span className="text-error">{inr(b.discount ?? 0)}</span></div>
          </li>))}
        {!rows.length && <li className="py-2 text-sm text-muted">{t('common.noData')}</li>}
      </ul>
      <table className="hidden sm:table w-full text-sm">
        <thead><tr><th className="th"></th><th className="th text-right">{t('dash.bills')}</th><th className="th text-right">{t('dash.thalis')}</th><th className="th text-right">{t('bill.discount')}</th><th className="th text-right">{t('common.amount')}</th></tr></thead>
        <tbody>{rows.map((b) => (
          <tr key={b.key}><td className="td font-semibold whitespace-nowrap">{label(b)}</td><td className="td text-right tabular-nums">{b.orders}</td><td className="td text-right tabular-nums">{b.thalis ?? 0}</td>
            <td className="td text-right tabular-nums text-error">{inr(b.discount ?? 0)}</td><td className="td text-right tabular-nums font-bold">{inr(b.amount)}</td></tr>))}
          {!rows.length && <tr><td className="td text-muted" colSpan={5}>{t('common.noData')}</td></tr>}</tbody>
      </table>
    </section>
  );
}
