import { useI18n } from '../i18n';
import { inr } from '../utils/format';
import { userCountsOk, userMoreOk } from '../../../functions/src/orders';
import type { Bucket, ShiftReport } from '../types';

/** Shift report, admin only: how many orders each user made, and where: AC hall, Non-AC hall, parcel; and their extras, bills with a discount and guest bills. */
export function UserCounts({ summary }: { summary: ShiftReport['summary'] }) {
  const { t } = useI18n();
  const users = summary.byWaiter, moreOk = userMoreOk(summary); // (a day closed before these were counted: —)
  const sum = (k: 'orders' | 'ac' | 'nonac' | 'parcel' | 'extras' | 'extra' | 'discounts' | 'guests') => users.reduce((n, u) => n + (u[k] ?? 0), 0);
  const all: Bucket = { key: 'all', label: t('uwise.all'), amount: 0, orders: sum('orders'), ac: sum('ac'), nonac: sum('nonac'), parcel: sum('parcel'), extras: sum('extras'), discounts: sum('discounts'), guests: sum('guests'), extra: Math.round(sum('extra') * 100) / 100 };
  const row = (u: Bucket) => {
    const ok = userCountsOk({ byWaiter: [u] }); // (a day counted by an older app has no numbers per hall)
    return (
      <li key={u.key} className={`rounded-xl border p-2.5 ${u.key === 'all' ? 'border-secondary bg-secondary-soft' : 'border-line bg-white'}`} data-testid={`user-count-${u.key}`}>
        <div className="flex items-baseline justify-between gap-3 font-bold"><span className="min-w-0 [overflow-wrap:anywhere]">👤 {u.label}</span><span className="shrink-0 tabular-nums">🧾 {t('dash.orders')}: <span className="text-xl" data-testid="user-orders">{u.orders}</span></span></div>
        <dl className="mt-1.5 grid grid-cols-3 gap-1.5 sm:grid-cols-6 text-center">
          {([['ac', '❄️', t('uwise.ac')], ['nonac', '🌀', t('uwise.nonac')], ['parcel', '🥡', t('parcel.title')], ['extras', '➕', t('uwise.extra')], ['discounts', '🏷️', t('bill.discount')], ['guests', '🤝', t('bill.guest')]] as const).map(([k, icon, l]) => (
            <div key={k} className="min-w-0 rounded-lg bg-bg px-1 py-1.5"><dt className="text-xs leading-tight text-muted">{icon} {l}</dt>
              <dd className="font-bold tabular-nums" data-testid={`user-${k}`}>{(k === 'extras' || (k === 'discounts' || k === 'guests' ? moreOk : ok)) ? u[k] ?? 0 : '—'}</dd>
              {k === 'extras' && !!u.extra && <dd className="text-xs tabular-nums text-muted">{inr(u.extra)}</dd>}</div>))}
        </dl>
      </li>
    );
  };
  return (
    <section className="card p-3" data-testid="user-counts">
      <h2 className="font-bold">👥 {t('uwise.title')}</h2>
      <p className="mb-2 text-xs text-muted">🔒 {t('uwise.help')}</p>
      <ul className="space-y-2">{users.length > 1 && row(all)}{[...users].sort((a, b) => b.orders - a.orders).map(row)}</ul>
    </section>
  );
}
