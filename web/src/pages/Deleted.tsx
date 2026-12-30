import { useState } from 'react';
import { useI18n } from '../i18n';
import { useApi } from '../hooks';
import { DateStepper } from '../components/DateStepper';
import { Pager, usePaged } from '../components/Pager';
import { Empty, PageHeader, SkeletonList, useUi } from '../components/ui';
import { clock, inr, istToday } from '../utils/format';
import { shiftName } from '../utils/shift';
import type { AuditEntry, DayDeleted } from '../types';

type Kind = 'bills' | 'dishes' | 'expenses' | 'menu' | 'users' | 'tables';
const KINDS: Kind[] = ['bills', 'dishes', 'expenses', 'menu', 'users', 'tables'];
const KIND: Record<NonNullable<AuditEntry['what']>, Kind> = { bill: 'bills', billItem: 'dishes', expense: 'expenses', menuItem: 'menu', category: 'menu', user: 'users', table: 'tables' };
const ICON: Record<NonNullable<AuditEntry['what']> | 'merge', string> = { bill: '🧾', billItem: '🍽️', expense: '💸', menuItem: '📖', category: '🗂️', user: '👤', table: '🪑', merge: '🔗' };
const whatOf = (x: AuditEntry) => (x.type === 'merge' ? 'merge' : x.what ?? 'bill');
const kindOf = (x: AuditEntry): Kind => KIND[x.what ?? 'bill'];

/** Admin only: everything deleted on a day — what it was, who deleted it and when. */
export default function DeletedPage() {
  const { t } = useI18n();
  const { errorText } = useUi();
  const [date, setDate] = useState(istToday());
  const [kind, setKind] = useState<Kind | ''>('');
  const { data: got, loading, error, reload } = useApi<DayDeleted>('/deleted', { date });
  const data = got?.date === date ? got : null, all = data?.rows ?? [];
  const pg = usePaged(all.filter((x) => !kind || kindOf(x) === kind), 20, `${date}|${kind}`);
  const chip = (k: Kind | '', label: string) => (
    <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} data-testid={`deleted-kind-${k || 'all'}`}
      className={`btn border !min-h-12 !px-2 text-sm ${kind === k ? 'bg-ink text-white border-ink' : 'bg-white border-line text-ink'}`}>{label}{data ? ` (${k ? all.filter((x) => kindOf(x) === k).length : all.length})` : ''}</button>);
  return (
    <div className="space-y-4">
      <PageHeader title={t('deleted.title')} />
      <p className="text-sm text-muted">{t('deleted.help')}</p>
      <div className="card p-3"><DateStepper label={t('common.date')} value={date} onChange={setDate} testId="deleted-date" /></div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label={t('deleted.title')}>
        {chip('', t('common.all'))}{KINDS.map((k) => chip(k, t(`deleted.${k}`)))}
      </div>
      {error ? <Empty text={errorText(error)} onRetry={() => reload()} /> : loading || !data ? <SkeletonList rows={4} /> : !pg.rows.length ? <Empty text={t('deleted.none')} /> : <>
        <ul className="card divide-y divide-line px-4 py-1">{pg.rows.map((x) => {
          const what = whatOf(x), nos = x.nos?.join(', ') ?? x.no;
          return (
            <li key={x.id} className="space-y-0.5 py-2" data-testid={`deleted-${what}`}>
              <div className="flex items-start justify-between gap-3">
                <b className="min-w-0"><span aria-hidden>{ICON[what]}</span> {t(`deleted.what.${what}`)}</b>
                {x.amount !== undefined && <b className="shrink-0 tabular-nums">{inr(x.amount)}</b>}
              </div>
              {x.label && <div className="[overflow-wrap:anywhere]">{x.label}</div>}
              {(nos || x.shift) && <div className="text-sm tabular-nums [overflow-wrap:anywhere]">
                {nos && <>{t('bill.billNo')} <b>{nos}</b>{x.into ? <> → <b>{x.into}</b></> : ''}</>}{nos && x.shift ? ' · ' : ''}{x.shift ? shiftName(t, x.shift) : ''}</div>}
              <div className="text-sm text-muted">{t('deleted.by')}: <b className="text-ink">{x.byName || x.by}</b> ({x.by}){x.at ? ` · ${clock(x.at, date)}` : ''}</div>
            </li>);
        })}</ul>
        <Pager p={pg} />
      </>}
    </div>
  );
}
