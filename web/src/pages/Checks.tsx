import { useEffect, useState, type ReactNode } from 'react';
import { nameOf } from '../utils/names';
import { Link } from 'react-router';
import { useI18n } from '../i18n';
import { useApi } from '../hooks';
import { api } from '../services/api';
import { DateStepper } from '../components/DateStepper';
import { Pager, usePaged } from '../components/Pager';
import { Empty, PageHeader, SkeletonList, Spinner, useUi } from '../components/ui';
import { clock, inr, istToday } from '../utils/format';
import { setChecksSeen } from '../utils/checks';
import { shiftName, orderBy, orderHall } from '../utils/shift';
import type { AuditEntry, DayChecks, PrintRow } from '../types';

type Tab = 'changes' | 'merged' | 'numbers' | 'open' | 'prints' | 'waiters';
const TABS: Tab[] = ['changes', 'merged', 'numbers', 'open', 'prints', 'waiters'];
const ICON: Record<AuditEntry['type'], string> = { opening: '💵', adjust: '±', merge: '🔗', delete: '🗑️', removed: '🗑️', lock: '🔒', unlock: '🔓', allow: '🖨️', device: '📱', mismatch: '⚠️' };
const isChange = (x: AuditEntry) => x.type !== 'merge' && x.type !== 'removed'; // (deleted things have their own page)
const PRINT = { desk: '🖨️', customer: '🧾', share: '📤' } as const;

/** Admin only: who changed what on a day, merged bills, missing order numbers, unprinted bills, every print and the extras per waiter. */
export default function ChecksPage() {
  const { t } = useI18n();
  const { errorText } = useUi();
  const [date, setDate] = useState(istToday());
  const [tab, setTab] = useState<Tab>('changes');
  const { data, loading, error, reload } = useApi<DayChecks>('/checks', { date });
  useEffect(() => { if (data) setChecksSeen(); }, [data]); // the Dashboard hint starts again from now
  const count: Partial<Record<Tab, number>> = data ? { changes: data.audit.filter(isChange).length, merged: data.audit.filter((x) => x.type === 'merge').length, numbers: data.numbers.reduce((n, x) => n + x.missing, 0), open: data.open.length } : {};
  return (
    <div className="space-y-4">
      <PageHeader title={t('checks.title')} />
      <p className="text-sm text-muted">{t('checks.help')}</p>
      <div className="card p-3"><DateStepper label={t('common.date')} value={date} onChange={setDate} testId="checks-date" /></div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="tablist" aria-label={t('checks.title')}>
        {TABS.map((k) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} data-testid={`checks-tab-${k}`}
          className={`btn border !min-h-12 !px-2 text-sm ${tab === k ? 'bg-ink text-white border-ink' : 'bg-white border-line text-ink'}`}>{t(`checks.${k}`)}{count[k] !== undefined ? ` (${count[k]})` : ''}</button>)}
      </div>
      {loading && !data ? <SkeletonList rows={4} /> : error ? <Empty text={errorText(error)} onRetry={() => reload()} /> : data && data.date === date && (
        tab === 'changes' ? <Changes rows={data.audit.filter(isChange)} date={date} />
          : tab === 'merged' ? <Merged rows={data.audit.filter((x) => x.type === 'merge')} date={date} />
            : tab === 'numbers' ? <Numbers key={date} data={data} />
              : tab === 'open' ? <Rows>{data.open.map((o) => <li key={o.id}><Link to={`/orders/${o.id}`} className="flex min-h-12 items-center justify-between gap-3 py-2" data-testid={`open-${o.billNo}`}>
                <span><b>{o.billNo}</b> · {[orderHall(t, o), orderBy(t, o)].filter(Boolean).join(' · ')}<span className={`block text-sm font-semibold ${o.printCount ? 'text-warning' : 'text-error'}`}>{t(o.printCount ? 'checks.after' : 'checks.never')}</span></span><b className="tabular-nums">{inr(o.total)}</b></Link></li>)}</Rows>
                : tab === 'prints' ? <Prints key={date} date={date} />
                  : <Rows>{[...data.waiters].sort((a, b) => (b.extra ?? 0) - (a.extra ?? 0)).map((w) => <li key={w.key} className="flex items-center justify-between gap-3 py-2" data-testid={`extra-${w.key}`}>
                    <span><b>{w.label}</b><span className="block text-sm text-muted">{t('checks.extras', { n: w.extras ?? 0 })} · {t('dash.orders')}: {w.orders}</span></span><b className="tabular-nums">{inr(w.extra ?? 0)}</b></li>)}</Rows>
      )}
    </div>
  );
}

/** A list, or "nothing on this day". */
function Rows({ children }: { children: ReactNode[] }) {
  const { t } = useI18n();
  return children.length ? <ul className="card divide-y divide-line px-4 py-1">{children}</ul> : <Empty text={t('checks.none')} />;
}

function Changes({ rows, date }: { rows: AuditEntry[]; date: string }) {
  const { t } = useI18n();
  const pg = usePaged(rows, 20, date);
  const money = (v: number | null | undefined) => (v === null || v === undefined ? t('cash.notSet') : inr(v));
  const title = (x: AuditEntry) => (x.type === 'opening' ? t('cash.opening') : x.type === 'adjust' ? t('adjust.title') : t(x.type === 'merge' ? 'checks.merged' : x.type === 'removed' ? 'deleted.title' : `checks.${x.type}`));
  return (
    <>
      <Rows>{pg.rows.map((x) => (
        <li key={x.id} className="py-2" data-testid={`change-${x.type}`}>
          <div className="flex items-start justify-between gap-3">
            <span className="min-w-0"><b><span aria-hidden>{ICON[x.type]}</span> {title(x)}</b>{x.shift ? ` · ${shiftName(t, x.shift)}` : ''}{x.no ? ` · ${x.no}` : ''}</span>
            <span className="shrink-0 text-sm text-muted tabular-nums">{x.at ? clock(x.at, date) : ''}</span>
          </div>
          {(x.type === 'opening' || x.type === 'adjust' || x.type === 'mismatch') && <div className="font-semibold tabular-nums">{money(x.from)} → {money(x.to)}</div>}
          {x.type === 'delete' && <div className="text-sm [overflow-wrap:anywhere]">{x.nos?.join(', ')} · {inr(x.amount ?? 0)}</div>}
          {x.type === 'device' && <div className="text-sm">{x.oldDevice || '—'} → {x.device}</div>}
          {x.byName && <div className="text-sm text-muted">{x.byName}</div>}
        </li>))}</Rows>
      <Pager p={pg} />
    </>
  );
}

function Merged({ rows, date }: { rows: AuditEntry[]; date: string }) {
  const { t } = useI18n();
  const pg = usePaged(rows, 20, date);
  return (
    <>
      <Rows>{pg.rows.map((x) => <li key={x.id} className="py-2" data-testid={`merged-${x.no}`}>
        <div className="font-semibold tabular-nums">{x.no} {inr(x.amount ?? 0)} → {x.into}, {t('checks.newTotal', { amount: inr(x.total ?? 0) })}</div>
        <div className="text-sm text-muted">{x.byName} · {x.at ? clock(x.at, date) : ''}</div></li>)}</Rows>
      <Pager p={pg} />
    </>
  );
}

/** Order numbers of each shift: every number is a bill, merged or deleted, or missing without a reason. */
function Numbers({ data }: { data: DayChecks }) {
  const { t } = useI18n();
  const { toast, errorText } = useUi();
  const [busy, setBusy] = useState(false);
  const [counted, setCounted] = useState<{ shift: number; saved: number; counted: number; missing: string[] }[] | null>(null);
  const recount = async () => {
    setBusy(true);
    try { setCounted((await api<{ rows: NonNullable<typeof counted> }>('/checks/recount', { query: { date: data.date } })).rows); } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-3">
      {!data.numbers.length ? <Empty text={t('checks.none')} /> : data.numbers.map((n) => {
        const c = counted?.find((x) => x.shift === n.shift), missing = c?.missing.filter((m) => ![...n.merged, ...n.deleted].includes(m)) ?? n.missingNos;
        return (
          <section key={n.shift} className="card p-4" data-testid={`numbers-${n.shift}`}>
            <h2 className="font-bold">{shiftName(t, n.shift)}</h2>
            <p className="text-sm tabular-nums">{t('checks.last')}: <b>{n.last}</b> · {t('checks.have')}: <b>{n.have}</b></p>
            {n.merged.length > 0 && <p className="text-sm [overflow-wrap:anywhere]">🔗 {t('checks.merged')}: <b>{n.merged.join(', ')}</b></p>}
            {n.deleted.length > 0 && <p className="text-sm [overflow-wrap:anywhere]">🗑️ {t('checks.deleted')}: <b>{n.deleted.join(', ')}</b></p>}
            {n.missing > 0 ? <p className="mt-2 rounded-xl bg-error/10 px-3 py-2 text-sm font-semibold text-error [overflow-wrap:anywhere]" data-testid={`missing-${n.shift}`}>⚠️ {t('checks.missing', { n: n.missing })}{missing?.length ? `: ${missing.join(', ')}` : ''}</p>
              : <p className="mt-2 rounded-xl bg-success/15 px-3 py-2 text-sm font-semibold text-success">✓ {t('checks.allThere')}</p>}
            {c && <p className={`mt-2 rounded-xl px-3 py-2 text-sm font-semibold ${c.saved === c.counted ? 'bg-success/15 text-success' : 'bg-error/10 text-error'}`} data-testid={`recount-${n.shift}`}>
              {c.saved === c.counted ? `✓ ${t('checks.same')} (${inr(c.counted)})` : `⚠️ ${t('checks.diff', { saved: inr(c.saved), counted: inr(c.counted), diff: inr(Math.abs(Math.round((c.saved - c.counted) * 100) / 100)) })}`}</p>}
          </section>);
      })}
      <p className="text-sm text-muted">{t('checks.offline')}</p>
      {!data.closed && data.numbers.length > 0 && <div className="card p-4">
        <button type="button" className="btn-secondary w-full !min-h-12" disabled={busy} onClick={recount} data-testid="recount">{busy ? <Spinner /> : '🧮'} {t('checks.recount')}</button>
        <p className="mt-2 text-xs text-muted">{t('checks.recountHelp')}</p></div>}
    </div>
  );
}

/** Every print and share of the day's bills. Read only when asked for (today: 1 read per bill, 50 at a time). */
function Prints({ date }: { date: string }) {
  const { t } = useI18n();
  const { toast, errorText } = useUi();
  const [got, setGot] = useState<{ rows: PrintRow[]; more: boolean; before?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const pg = usePaged(got?.rows ?? [], 20, date);
  const load = async () => {
    setBusy(true);
    try { const r = await api<NonNullable<typeof got>>('/checks/prints', { query: { date, before: got?.before } }); setGot({ ...r, rows: [...(got?.rows ?? []), ...r.rows] }); } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); }
  };
  const btn = (text: string) => <button type="button" className="btn-secondary w-full !min-h-12" disabled={busy} onClick={load} data-testid="prints-load">{busy ? <Spinner /> : '🖨️'} {text}</button>;
  if (!got) return btn(t('checks.showPrints'));
  return (
    <div className="space-y-3">
      <Rows>{pg.rows.map((r) => (
        <li key={r.billNo + (r.id ?? '')} className="py-2" data-testid={`prints-${r.billNo}`}>
          <div className="flex justify-between gap-3">{r.id ? <Link to={`/orders/${r.id}`} className="font-bold text-primary">{r.billNo}</Link> : <b>{r.billNo}</b>}<span className="tabular-nums">{r.waiterName} · {inr(r.total)}</span></div>
          {r.prints.length ? <ul className="text-sm text-muted tabular-nums">{r.prints.map((p, i) => <li key={i}>{PRINT[p.kind]} {clock(p.at, date)} · <b className="text-ink">{nameOf(p.by)}</b></li>)}</ul> : <div className="text-sm font-semibold text-error">{t('checks.never')}</div>}
        </li>))}</Rows>
      <Pager p={pg} />
      {got.more && btn(t('orders.loadMore'))}
    </div>
  );
}
