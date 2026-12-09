import { useEffect, useMemo, useState } from 'react';
import { useI18n } from '../i18n';
import { useApi } from '../hooks';
import { api } from '../services/api';
import { Spinner, useUi } from './ui';
import { Pager, usePaged } from './Pager';
import { inr, ampm } from '../utils/format';
import { orderShift, type Shift } from '../utils/shift';
import type { Order } from '../types';

/**
 * Shift closing — payments. Bills are printed without choosing Cash/Online; at closing the counter ticks the bills
 * that were paid ONLINE (search by order number) and saves: ticked → Online, all others → Cash, in one go.
 * Waiters see only their own bills; the admin sees everyone's. Guest and cancelled bills are not listed.
 */
export function ShiftPayments({ date, shift, onSaved }: { date: string; shift: Shift; onSaved: () => void }) {
  const { t } = useI18n();
  const { toast, confirm, errorText } = useUi();
  const { data, loading, error, reload } = useApi<{ orders: Order[] }>('/orders', { from: date, to: date });
  const [wholeDay, setWholeDay] = useState(false);
  const [q, setQ] = useState('');
  const [online, setOnline] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const bills = useMemo(() => (data?.orders ?? [])
    .filter((o) => o.status !== 'cancelled' && !o.guest && o.total > 0 && o.date === date && (wholeDay || orderShift(o) === shift))
    .sort((a, b) => Number(a.billNo) - Number(b.billNo) || a.time.localeCompare(b.time)), [data, wholeDay, shift]);
  // Start from what is saved: bills already marked Online are ticked.
  useEffect(() => { setOnline(new Set(bills.filter((o) => o.payment === 'online').map((o) => o.id))); }, [bills]);
  const shown = bills.filter((o) => !q.trim() || o.billNo.startsWith(q.trim()) || o.billNo === q.trim());
  const pg = usePaged(shown, 20, `${q}|${wholeDay}|${shift}|${date}`);
  const toggle = (id: string) => setOnline((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const sum = (xs: Order[]) => xs.reduce((s, o) => s + Math.round(o.total * 100), 0) / 100;
  const onl = bills.filter((o) => online.has(o.id)), cash = bills.filter((o) => !online.has(o.id));
  const changed = bills.some((o) => (online.has(o.id) ? 'online' : 'cash') !== o.payment);

  const save = async () => {
    const ok = await confirm({
      title: t('close.confirmTitle'), confirmText: t('close.save'),
      message: <div className="space-y-1 tabular-nums">
        <p>📱 {t('pay.online')}: <b>{onl.length}</b> · {inr(sum(onl))}</p>
        <p>💵 {t('pay.cash')}: <b>{cash.length}</b> · {inr(sum(cash))}</p>
      </div>,
    });
    if (!ok) return;
    setSaving(true);
    try {
      const r = await api<{ done: number }>('/orders/payments', { method: 'POST', noQueue: true, body: { online: onl.filter((o) => o.payment !== 'online').map((o) => o.id), cash: cash.filter((o) => o.payment !== 'cash').map((o) => o.id) } }); // only changed bills: unchanged ones cost a read each for nothing
      toast(t('close.saved', { n: r.done }), 'success');
      void reload(true); onSaved();
    } catch (e) { toast(errorText(e), 'error'); } finally { setSaving(false); }
  };

  return (
    <section className="card p-4 space-y-3" data-testid="shift-payments">
      <div>
        <h2 className="text-lg font-bold">💳 {t('close.title')}</h2>
        <p className="text-sm text-muted">{t('close.help')}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[10rem]">
          <span aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 text-muted">🔍</span>
          <input className="input pl-10" inputMode="numeric" pattern="[0-9]*" placeholder={t('close.searchPh')} value={q}
            onChange={(e) => setQ(e.target.value.replace(/\D/g, ''))} aria-label={t('close.searchPh')} data-testid="close-search" />
        </div>
        <button type="button" className={`btn border !min-h-11 ${wholeDay ? 'bg-ink text-white border-ink' : 'bg-white border-line text-ink'}`} aria-pressed={wholeDay} onClick={() => setWholeDay(!wholeDay)}>
          {wholeDay ? t('close.wholeDay') : t('close.thisShift')}</button>
      </div>
      {loading && !data ? <div className="py-4 text-center"><Spinner /></div> : error ? <p className="text-error font-semibold">{errorText(error)}</p> : !bills.length ? (
        <p className="text-muted">{t('close.none')}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="text-muted">{t('close.tickOnline')}</span>
            <span className="flex gap-2">
              <button type="button" className="btn-ghost bg-white !min-h-10 !px-3 text-sm" onClick={() => setOnline(new Set([...online, ...shown.map((o) => o.id)]))}>☑ {t('close.allOnline')}</button>
              <button type="button" className="btn-ghost bg-white !min-h-10 !px-3 text-sm" onClick={() => setOnline(new Set([...online].filter((id) => !shown.some((o) => o.id === id))))}>☐ {t('close.allCash')}</button>
            </span>
          </div>
          <ul className="divide-y divide-line rounded-xl border border-line bg-white">
            {pg.rows.map((o) => {
              const on = online.has(o.id);
              return (
                <li key={o.id}>
                  <label className="flex items-center gap-3 px-3 min-h-14 cursor-pointer" data-testid={`close-bill-${o.billNo}`}>
                    <input type="checkbox" className="h-6 w-6 accent-secondary shrink-0" checked={on} onChange={() => toggle(o.id)} />
                    <span className="flex-1 min-w-0">
                      <b>{t('bill.billNo')} {o.billNo}</b>
                      <span className="block text-xs text-muted">{ampm(o.time)}{o.tableLabel ? ` · ${o.priceCategory ? t(`hall.${o.priceCategory}`) : ''} ${o.tableLabel}` : ''}{o.waiterName ? ` · ${o.waiterName}` : ''}</span>
                    </span>
                    <span className="text-right shrink-0">
                      <b className="tabular-nums">{inr(o.total)}</b>
                      <span className={`block text-xs font-bold ${on ? 'text-secondary' : 'text-success'}`}>{on ? `📱 ${t('pay.online')}` : `💵 ${t('pay.cash')}`}</span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          <Pager p={pg} testId="close-pager" />
          <div className="grid grid-cols-2 gap-2 text-sm tabular-nums">
            <div className="rounded-xl bg-secondary-soft px-3 py-2">📱 {t('pay.online')}: <b>{onl.length}</b><span className="block font-bold">{inr(sum(onl))}</span></div>
            <div className="rounded-xl bg-success/15 px-3 py-2">💵 {t('pay.cash')}: <b>{cash.length}</b><span className="block font-bold">{inr(sum(cash))}</span></div>
          </div>
          <button className="btn-primary w-full !min-h-12" disabled={saving || !changed} onClick={save} data-testid="close-save">
            {saving ? <Spinner /> : '✓'} {changed ? t('close.save') : t('close.nothing')}</button>
        </>
      )}
    </section>
  );
}
