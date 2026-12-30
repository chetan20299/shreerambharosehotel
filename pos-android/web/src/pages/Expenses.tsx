import { useState } from 'react';
import { useAuth } from '../auth/AuthContext';
import { useI18n } from '../i18n';
import { useApi, usePendingOps } from '../hooks';
import { api } from '../services/api';
import { removePendingOp } from '../services/offlineQueue';
import { Amount } from '../components/Amount';
import { shiftName, useShifts } from '../utils/shift';
import { ExpenseForm } from '../components/ExpenseForm';
import { Filters, initialFilters } from '../components/Filters';
import { Pager, usePaged } from '../components/Pager';
import { Empty, PageHeader, SkeletonList, useUi } from '../components/ui';
import { inr, istToday } from '../utils/format';
import type { Expense } from '../types';
import { useLocks } from '../components/ShiftLock';
import { dayOpen, isLocked } from '../../../functions/src/orders';
import { DEFAULT_EXPENSE, expenseLabel } from '../utils/expenseItems';

const sumOf = (xs: Expense[]) => xs.reduce((s, x) => s + Math.round(x.amount * 100), 0) / 100;

/** Hotel expenses per shift: an amount, with a name if wanted. Admin and waiters both add; the admin sees everyone's. */
export default function ExpensesPage() {
  const { user } = useAuth();
  const { t, lang } = useI18n();
  const { toast, confirm, errorText } = useUi();
  const isAdmin = user?.role === 'admin';
  const locks = useLocks(isAdmin ? null : undefined);
  /** Waiters: their own, of the open day, until the shift is closed. */
  const canDelete = (x: Expense) => isAdmin || (x.addedBy === user?.id && dayOpen(x.date) && !(x.date === istToday() && isLocked(locks, x.shift ?? 0)));
  const [f, setF] = useState(initialFilters('today'));
  const [shift, setShift] = useState(0); // 0 = all
  const list = useShifts().map((s) => s.id);
  const { data, loading, error, reload } = useApi<{ expenses: Expense[]; total: number }>('/expenses', { from: f.from, to: f.to }, { cache: true });
  const pendingExp = usePendingOps().filter((x) => x.userId === user?.id && x.method === 'POST' && x.path === '/expenses');
  const all = data?.expenses ?? [], rows = shift ? all.filter((x) => x.shift === shift) : all;
  const expPg = usePaged(rows, 20, `${f.from}|${f.to}|${shift}`);
  const label = (x: { description?: string }) => expenseLabel(x.description || DEFAULT_EXPENSE, lang);

  const remove = async (x: Expense) => {
    if (!(await confirm({ title: t('exp.deleteConfirm', { name: label(x), amount: inr(x.amount) }), danger: true, confirmText: t('common.delete') }))) return;
    try { await api(`/expenses/${x.id}`, { method: 'DELETE' }); void reload(true); } catch (err) { toast(errorText(err), 'error'); }
  };

  return (
    <div className="space-y-4">
      <PageHeader title={t('exp.title')} />
      <ExpenseForm onSaved={() => void reload(true)} />
      <Filters value={f} onChange={setF} times={false} />

      {pendingExp.length > 0 && (
        <section className="card p-4 border-warning bg-accent-soft/50" data-testid="pending-expenses">
          <h2 className="font-bold mb-2">⏳ {t('exp.pending', { n: pendingExp.length })}</h2>
          <ul className="divide-y divide-line">
            {pendingExp.map((x) => {
              const b = x.body as { description?: string; amount: number; date: string; time: string; shift?: number };
              return (
                <li key={x.key} className="flex items-center gap-3 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold truncate">{label(b)} <span className="chip bg-warning text-white text-xs ml-1">{t('net.pendingBadge')}</span></div>
                    <div className="text-xs text-muted">{b.date} · {b.shift ? shiftName(t, b.shift) : b.time}</div>
                  </div>
                  <b className="tabular-nums shrink-0">{inr(b.amount)}</b>
                  <button className="btn-ghost !min-h-10 !px-3 text-error shrink-0" aria-label={t('net.discard')}
                    onClick={async () => { if (await confirm({ title: t('net.discard'), message: `${label(b)} · ${inr(b.amount)}`, danger: true, confirmText: t('net.discard') })) removePendingOp(x.key); }}>🗑️</button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {loading && !data ? <SkeletonList rows={4} /> : error ? <Empty text={errorText(error)} onRetry={() => reload()} /> : !all.length ? <Empty text={t('exp.none')} /> : (
        <section className="card p-4">
          <div className="grid grid-cols-3 gap-2 mb-3 tabular-nums" role="tablist" aria-label={t('shift.which')}>
            {[0, ...list, ...new Set(all.flatMap((x) => (x.shift && !list.includes(x.shift) ? [x.shift] : [])))].map((n) => (
              <button key={n} type="button" role="tab" aria-selected={shift === n} onClick={() => setShift(n)} data-testid={`expense-tab-${n}`}
                className={`rounded-xl border px-2 py-2 text-left leading-snug ${shift === n ? 'bg-ink text-white border-ink' : 'bg-white border-line'}`}>
                <span className="block truncate text-xs font-semibold">{n ? shiftName(t, n) : t('common.total')}</span>
                <b data-testid={n ? undefined : 'expense-total'}><Amount small n={sumOf(n ? all.filter((x) => x.shift === n) : all)} /></b></button>
            ))}
          </div>
          <ul className="divide-y divide-line">
            {expPg.rows.map((x) => (
              <li key={x.id} className="flex items-center gap-3 py-2" data-testid="expense-row">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold truncate">{label(x)}</div>
                  <div className="text-xs text-muted">{x.date} · {x.shift ? `${shiftName(t, x.shift)} · ` : ''}{x.time}{isAdmin ? ` · ${x.addedByName}` : ''}</div>
                </div>
                <b className="tabular-nums shrink-0">{inr(x.amount)}</b>
                {canDelete(x) && (
                  <button className="btn-ghost !min-h-10 !px-3 text-error shrink-0" onClick={() => remove(x)} aria-label={t('common.delete')}>🗑️</button>
                )}
              </li>
            ))}
            {!rows.length && <li className="py-3 text-sm text-muted">{t('exp.none')}</li>}
          </ul>
          <Pager p={expPg} />
        </section>
      )}
    </div>
  );
}
