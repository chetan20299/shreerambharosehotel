import { useEffect, useMemo, useState } from 'react';
import { useI18n } from '../i18n';
import { useApi } from '../hooks';
import { api } from '../services/api';
import { Spinner, useUi } from './ui';
import { Pager, usePaged } from './Pager';
import { inr, ampm } from '../utils/format';
import { Amount } from './Amount';
import { orderShift, shiftName, shiftPos, type Shift } from '../utils/shift';
import type { Order, Payment } from '../types';

type Mark = Payment | null; // null = not paid yet
const sum = (xs: Order[]) => xs.reduce((s, o) => s + Math.round(o.total * 100), 0) / 100;
/** "12 15.18" → 12, 15, 18 (typed on the normal keyboard, number keypads often have no space key; any sign separates). */
export const orderNumbers = (q: string) => [...new Set(q.split(/\D+/).filter(Boolean).map((n) => String(Number(n))))];

/**
 * Shift closing — payments. Choose Online (default) or Cash, then tick the orders paid that way. Save marks the ticked
 * orders, and every order of this shift that is not marked yet gets the other one. Orders already marked keep their mark
 * unless their tick is changed. Waiters see only their own bills; the admin everyone's. Guest and cancelled bills are not listed.
 */
export function ShiftPayments({ date, shift, onSaved }: { date: string; shift: Shift; onSaved: () => void }) {
  const { t } = useI18n();
  const { toast, confirm, errorText } = useUi();
  const { data, loading, error, reload } = useApi<{ orders: Order[] }>('/orders', { from: date, to: date });
  const [wholeDay, setWholeDay] = useState(false);
  const [q, setQ] = useState('');
  const [mode, setMode] = useState<Payment>('online'); // what a tick means
  const other: Payment = mode === 'online' ? 'cash' : 'online'; // what the rest becomes
  const [only, setOnly] = useState<'' | 'online' | 'cash' | 'unpaid'>('');
  const [draft, setDraft] = useState<Record<string, Mark>>({}); // ticked here, not saved yet (kept when the list refreshes)
  const [saved, setSaved] = useState<Record<string, Mark>>({}); // saved here since the list was read (saves reading every bill again)
  const [saving, setSaving] = useState(false);
  useEffect(() => setSaved({}), [data]);
  useEffect(() => { setDraft({}); setQ(''); setOnly(''); setMode('online'); }, [date, shift]);

  const day = useMemo(() => (data?.orders ?? [])
    .filter((o) => o.status !== 'cancelled' && !o.guest && o.total > 0 && o.date === date)
    .sort((a, b) => shiftPos(orderShift(a)) - shiftPos(orderShift(b)) || Number(a.billNo) - Number(b.billNo) || a.time.localeCompare(b.time)), [data, date]);
  const savedOf = (o: Order): Mark => (o.id in saved ? saved[o.id]! : o.payment ?? null);
  const markOf = (o: Order): Mark => (o.id in draft ? draft[o.id]! : savedOf(o));
  const scope = wholeDay ? day : day.filter((o) => orderShift(o) === shift);
  // Every shift counts its orders from 1, so a search stays in the chosen shift ("Whole day": all, shown with their shift).
  const nums = orderNumbers(q);
  const found = nums.length ? scope.filter((o) => nums.includes(String(Number(o.billNo)))) : scope;
  const missing = nums.filter((n) => !scope.some((o) => String(Number(o.billNo)) === n));
  const shown = found.filter((o) => !only || [savedOf(o) ?? 'unpaid', markOf(o) ?? 'unpaid'].includes(only)); // a bill ticked just now stays in view
  const pg = usePaged(shown, 10, `${q}|${only}|${wholeDay}|${shift}|${date}`);
  const noOf = (o: Order) => (wholeDay ? `${shiftName(t, orderShift(o))}: ${o.billNo}` : o.billNo);
  /** The mark a bill has after Save: not marked yet → the other one (only this shift, also while "Whole day" is shown). */
  const willBe = (o: Order): Mark => markOf(o) ?? (orderShift(o) === shift ? other : null);
  const changed = day.filter((o) => willBe(o) !== savedOf(o));
  const unpaid = scope.filter((o) => !markOf(o));

  const tick = (os: Order[], on: boolean) => setDraft((d) => {
    const n = { ...d };
    for (const o of os) {
      if (on ? savedOf(o) === mode : savedOf(o) !== mode) delete n[o.id]; else n[o.id] = on ? mode : other;
    }
    return n;
  });

  const markName = (m: Mark) => (m ? `${m === 'online' ? '📱' : '💵'} ${t(`pay.${m}`)}` : `⏳ ${t('pay.unpaid')}`);
  const dropDraft = (bills: Order[]) => setDraft((d) => Object.fromEntries(Object.entries(d).filter(([id]) => !bills.some((o) => o.id === id))));
  /** Asks, then saves these bills with their new mark. The popup lists every bill under the mark it will have, and names those that had another one. */
  const send = async (bills: Order[], to: (o: Order) => Mark) => {
    const todo = bills.filter((o) => to(o) !== savedOf(o));
    if (!todo.length) { dropDraft(bills); toast(t('close.nothing'), 'info'); return; }
    const before = (o: Order): Mark => (markOf(o) === to(o) ? savedOf(o) : markOf(o)); // what the screen shows now, or what was saved
    const ok = await confirm({
      title: t('close.confirmTitle'), confirmText: t('common.save'),
      message: <div className="space-y-2 tabular-nums" data-testid="close-confirm">
        {(['online', 'cash', null] as const).map((m) => {
          const xs = bills.filter((o) => to(o) === m);
          return xs.length > 0 && <div key={String(m)} className="space-y-1.5" data-testid={`confirm-${m ?? 'unpaid'}`}><p>{markName(m)}: <b>{xs.length}</b> · <b>{inr(sum(xs))}</b></p>
            <ul aria-label={t('bill.billNo')} className="flex max-h-40 flex-wrap gap-1 overflow-y-auto">
              {xs.map((o) => <li key={o.id} className="min-w-9 rounded-lg border border-line bg-white px-1.5 py-0.5 text-center text-sm font-semibold text-ink">{noOf(o)}</li>)}</ul>
            {(['online', 'cash'] as const).map((w) => {
              const was = xs.filter((o) => w !== m && before(o) === w);
              return was.length > 0 && <p key={w} className="max-h-24 overflow-y-auto rounded-lg bg-warning/15 px-2 py-1.5 text-sm text-ink" data-testid={`confirm-was-${w}`}>
                ⚠️ {t('close.willChange', { from: t(`pay.${w}`), to: t(`pay.${m ?? 'unpaid'}`), n: was.length })} <b>{was.map(noOf).join(', ')}</b></p>;
            })}</div>;
        })}
      </div>,
    });
    if (!ok) return;
    setSaving(true);
    let done = 0, skipped = 0;
    try {
      for (let i = 0; i < todo.length; i += 200) { // the server takes a limited number of bills per request
        const part = todo.slice(i, i + 200), ids = (m: Mark) => part.filter((o) => to(o) === m).map((o) => o.id);
        const r = await api<{ done: number; skipped?: number }>('/orders/payments', { method: 'POST', noQueue: true, body: { online: ids('online'), cash: ids('cash'), clear: ids(null) } });
        done += r.done; skipped += r.skipped ?? 0;
        setSaved((s) => ({ ...s, ...Object.fromEntries(part.map((o) => [o.id, to(o)])) }));
      }
      dropDraft(bills);
      toast(t('close.saved', { n: done }), 'success');
    } catch (e) { toast(errorText(e), 'error'); skipped++; } finally { setSaving(false); }
    if (skipped) void reload(true); // changed by someone else meanwhile, or failed: show what is really saved
    if (done) onSaved();
  };

  const tile = (k: 'online' | 'cash' | 'unpaid', cls: string) => {
    const xs = scope.filter((o) => (markOf(o) ?? 'unpaid') === k);
    return (
      <button key={k} type="button" aria-pressed={only === k} onClick={() => setOnly(only === k ? '' : k)} data-testid={`close-tile-${k}`}
        className={`rounded-xl border-2 px-2 py-2 text-left leading-snug ${cls} ${only === k ? 'border-ink' : 'border-transparent'}`}>
        <span className="block text-xs font-semibold">{markName(k === 'unpaid' ? null : k)}</span><b>{xs.length}</b><span className="block font-bold"><Amount small n={sum(xs)} /></span></button>
    );
  };
  const ticked = scope.filter((o) => markOf(o) === mode), allFound = shown.length > 0 && shown.every((o) => markOf(o) === mode);

  return (
    <section className="card p-4 space-y-3" data-testid="shift-payments">
      <div>
        <h2 className="text-lg font-bold">💳 {t('close.title')}</h2>
        <p className="text-sm text-muted">{t('close.help')}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[12rem]">
          <span aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 text-muted">🔍</span>
          <input className="input pl-10 pr-10 tabular-nums" inputMode="text" autoComplete="off" placeholder={t('close.searchPh')} value={q}
            onChange={(e) => setQ(e.target.value.replace(/\D+/g, ' ').trimStart())} aria-label={t('close.searchPh')} data-testid="close-search" />
          {q && <button type="button" onClick={() => setQ('')} aria-label={t('common.close')} className="absolute right-1 top-1/2 -translate-y-1/2 grid place-items-center h-10 w-10 text-muted" data-testid="close-search-clear">✕</button>}
        </div>
        <button type="button" className={`btn border !min-h-11 ${wholeDay ? 'bg-ink text-white border-ink' : 'bg-white border-line text-ink'}`} aria-pressed={wholeDay} onClick={() => setWholeDay(!wholeDay)} data-testid="close-whole-day">
          {wholeDay ? t('close.wholeDay') : t('close.thisShift')}</button>
      </div>
      <p className="text-xs text-muted !mt-1">{t('close.searchHelp')}</p>
      {missing.length > 0 && data && <p className="rounded-xl bg-warning/15 px-3 py-2 text-sm font-semibold" role="status" data-testid="close-missing">⚠️ {t('close.notFound', { list: missing.join(', ') })}</p>}
      {loading && !data ? <div className="py-4 text-center"><Spinner /></div> : error && !data ? <p className="text-error font-semibold">{errorText(error)}</p> : !scope.length && !nums.length ? (
        <p className="text-muted">{t('close.none')}</p>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2 text-sm tabular-nums">
            {tile('online', 'bg-secondary-soft')}{tile('cash', 'bg-success/15')}{tile('unpaid', 'bg-warning/15')}
          </div>
          {scope.length > 0 && !unpaid.length && <p className="rounded-xl bg-success/15 px-3 py-2 text-sm font-semibold text-success" data-testid="close-all-marked">✓ {t('close.allMarked', { n: scope.length })}</p>}

          <div className="rounded-xl border border-line bg-bg p-2 space-y-2" data-testid="close-mode">
            <div className="text-sm font-semibold">{t('close.pickMode')}</div>
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('close.pickMode')}>
              {(['online', 'cash'] as const).map((p) => (
                <button key={p} type="button" role="radio" aria-checked={mode === p} disabled={saving} onClick={() => setMode(p)} data-testid={`mode-${p}`}
                  className={`flex min-h-12 items-center justify-center gap-2 rounded-xl border-2 px-2 font-bold transition ${mode === p ? (p === 'online' ? 'border-secondary bg-secondary text-white' : 'border-success bg-success text-white') : 'border-line bg-white text-ink'}`}>
                  <span aria-hidden className={`grid h-5 w-5 shrink-0 place-items-center rounded border-2 text-xs font-black leading-none ${mode === p ? 'border-white bg-white text-ink' : 'border-muted/60 bg-white'}`}>{mode === p ? '✓' : ''}</span>
                  {p === 'online' ? '📱' : '💵'} {t(`pay.${p}`)}</button>
              ))}
            </div>
            <p className="text-sm tabular-nums" data-testid="close-rest">{t('close.rest', { mode: t(`pay.${mode}`), n: ticked.length, other: t(`pay.${other}`), rest: scope.filter((o) => !markOf(o) && orderShift(o) === shift).length })}</p>
            <div className={`grid gap-2 ${nums.length ? 'grid-cols-[1fr_auto]' : ''}`}>
              {nums.length > 0 && <button type="button" className="btn border !min-h-11 !px-2 border-ink bg-white text-sm" disabled={saving || !shown.length} onClick={() => tick(shown, !allFound)} data-testid="close-tick-found">{allFound ? '☐' : '☑'} {t(allFound ? 'close.untickFound' : 'close.tickFound', { n: shown.length })}</button>}
              <button type="button" className="btn border !min-h-11 !px-3 border-error/50 bg-white text-sm text-error" disabled={saving || !shown.some(savedOf)} onClick={() => send(shown, () => null)} data-testid="close-reset">↺ {t('close.reset')}</button>
            </div>
          </div>

          <ul className="divide-y divide-line rounded-xl border border-line bg-white">
            {pg.rows.map((o) => {
              const m = markOf(o), on = m === mode, will = willBe(o);
              return (
                <li key={o.id} data-testid={`close-bill-${o.billNo}`}>
                  <button type="button" role="checkbox" aria-checked={on} aria-label={`${t('bill.billNo')} ${o.billNo} ${t(`pay.${mode}`)}`} disabled={saving} onClick={() => tick([o], !on)} data-testid={`pick-${o.billNo}`}
                    className={`flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left ${o.id in draft ? 'bg-accent-soft/60' : ''}`}>
                    <span aria-hidden className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg border-2 text-base font-black leading-none ${on ? (mode === 'online' ? 'border-secondary bg-secondary text-white' : 'border-success bg-success text-white') : 'border-muted/60 bg-white'}`}>{on ? '✓' : ''}</span>
                    <span className="min-w-0 flex-1">
                      <b>{t('bill.billNo')} {o.billNo}</b>
                      <span className="block text-xs text-muted">{wholeDay ? `${shiftName(t, orderShift(o))} · ` : ''}{ampm(o.time)}{o.tableLabel ? ` · ${o.priceCategory ? t(`hall.${o.priceCategory}`) : ''} ${o.tableLabel}` : ''}{o.waiterName ? ` · ${o.waiterName}` : ''}</span>
                    </span>
                    <span className="shrink-0 text-right"><b className="block tabular-nums">{inr(o.total)}</b>
                      <span className={`block text-xs font-semibold ${m === 'online' ? 'text-secondary' : m === 'cash' ? 'text-success' : 'text-muted'}`} data-testid={`state-${o.billNo}`} data-mark={m ?? 'unpaid'}>{m ? markName(m) : will ? `⏳ → ${t(`pay.${will}`)}` : markName(null)}</span>
                      {o.id in draft && <span className="block text-xs font-semibold text-warning">{t('close.notSaved')}</span>}</span>
                  </button>
                </li>
              );
            })}
            {!shown.length && <li className="px-3 py-4 text-center text-sm text-muted">{t('common.noData')}</li>}
          </ul>
          <Pager p={pg} testId="close-pager" />

          <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
            <button className="btn-primary !min-h-12" disabled={saving || !changed.length} onClick={() => send(changed, willBe)} data-testid="close-save">
              {saving ? <Spinner /> : '✓'} {changed.length ? t('close.save', { n: changed.length }) : t('close.nothing')}</button>
            <button className="btn-ghost bg-white !min-h-12" disabled={saving || !Object.keys(draft).length} onClick={() => setDraft({})} data-testid="close-undo">↺ {t('close.undo')}</button>
          </div>
        </>
      )}
    </section>
  );
}
