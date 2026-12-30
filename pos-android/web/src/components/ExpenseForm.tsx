import { useState, type FormEvent } from 'react';
import { useI18n } from '../i18n';
import { api } from '../services/api';
import { Field, Spinner, useUi } from './ui';
import { ShiftPick } from './ShiftPick';
import { inr, istToday } from '../utils/format';
import { hotelNow, isLocked, sameShift, waiterShifts, type ShiftDay } from '../../../functions/src/orders';
import { useAuth } from '../auth/AuthContext';
import { useApi } from '../hooks';
import { DEFAULT_EXPENSE, expenseLabel } from '../utils/expenseItems';
import type { Expense } from '../types';
import { useLocks } from './ShiftLock';
import { dmy, reportShift, shiftIcon, shiftName, type Shift } from '../utils/shift';

/** Current time in India as HH:mm. */
const istNow = () => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(hotelNow());
export const validAmount = (v: string) => /^\d+(\.\d{1,2})?$/.test(v.trim()) && Number(v) > 0 && Number(v) <= 1_000_000;

/** Shift report: this shift's expenses under the form (waiters: their own), so a wrong one can be deleted. */
export function ShiftExpenses({ date, shift, onChange }: { date: string; shift: Shift; onChange: () => void }) {
  const { t, lang } = useI18n();
  const { toast, confirm, errorText } = useUi();
  const rows = useApi<{ expenses: Expense[] }>('/expenses', { from: date, to: date }).data?.expenses.filter((x) => x.shift === shift) ?? [];
  const label = (x: Expense) => expenseLabel(x.description || DEFAULT_EXPENSE, lang);
  const remove = async (x: Expense) => {
    if (!(await confirm({ title: t('exp.deleteConfirm', { name: label(x), amount: inr(x.amount) }), danger: true, confirmText: t('common.delete') }))) return;
    try { await api(`/expenses/${x.id}`, { method: 'DELETE' }); onChange(); } catch (e) { toast(errorText(e), 'error'); }
  };
  if (!rows.length) return null;
  return (
    <ul className="card divide-y divide-line px-4 py-1" data-testid="shift-expenses">
      {rows.map((x) => <li key={x.id} className="flex items-center gap-3 py-1.5"><span className="min-w-0 flex-1"><b className="block truncate">{label(x)}</b><span className="text-xs text-muted">{x.time} · {x.addedByName}</span></span>
        <b className="shrink-0 tabular-nums">{inr(x.amount)}</b><button type="button" className="btn-ghost shrink-0 !min-h-10 !px-3 text-error" onClick={() => void remove(x)} aria-label={t('common.delete')}>🗑️</button></li>)}
    </ul>
  );
}

/** Add an expense: just the amount (the name is optional), for one shift. `fixed`: that day + shift, else the person chooses. */
export function ExpenseForm({ fixed, onSaved }: { fixed?: { date: string; shift: Shift }; onSaved: () => void }) {
  const { t } = useI18n();
  const { toast, errorText } = useUi();
  const [amount, setAmount] = useState('');
  const [name, setName] = useState('');
  const isAdmin = useAuth().user?.role === 'admin', locks = useLocks(fixed || isAdmin ? null : istToday());
  // Waiters: only the shift running now or the one that just ended (not when it is closed); the admin any day.
  const now: ShiftDay[] = isAdmin || fixed ? [] : waiterShifts(locks).filter((s, i, all) => all.findIndex((x) => sameShift(x, s)) === i && !(s.date === istToday() && isLocked(locks, s.shift)));
  const [chosen, setPicked] = useState<{ date: string; shift: Shift } | null>(null);
  const wanted = chosen ?? reportShift(), picked = isAdmin || !now.length || now.some((s) => sameShift(s, wanted)) ? wanted : now[0]!;
  const [saving, setSaving] = useState(false);
  const when = fixed ?? picked;
  const add = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api('/expenses', { method: 'POST', body: { amount: Number(amount), description: name.trim(), date: when.date, shift: when.shift, time: istNow() } });
      toast(t('exp.addedTo', { amount: inr(Number(amount)), shift: shiftName(t, when.shift) }), 'success');
      setAmount(''); setName(''); onSaved();
    } catch (err) { toast(errorText(err), 'error'); } finally { setSaving(false); }
  };
  return (
    <form onSubmit={add} className="card p-4" data-testid="expense-form">
      <h2 className="font-bold mb-2">➕ {t('exp.add')}{fixed ? ` · ${shiftName(t, fixed.shift)}` : ''}</h2>
      {!fixed && !isAdmin && now.length > 0 && (
        <div className="mb-3"><span className="label">{t('shift.which')}</span>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('shift.which')}>
            {now.map((s) => <button key={`${s.date}-${s.shift}`} type="button" role="radio" aria-checked={sameShift(s, picked)} onClick={() => setPicked(s)} data-testid={`expense-shift-${s.shift}`}
              className={`btn border !min-h-12 min-w-0 flex-col !gap-0 !px-1 ${sameShift(s, picked) ? 'bg-ink text-white border-ink' : 'bg-white border-line text-ink'}`}>
              <span className="max-w-full truncate">{shiftIcon(s.shift)} {shiftName(t, s.shift)}</span><span className="text-xs font-normal opacity-80">{dmy(s.date)}</span></button>)}
          </div></div>
      )}
      {!fixed && isAdmin && (
        <div className="grid gap-x-4 sm:grid-cols-2">
          <Field label={`📅 ${t('common.date')}`}>
            <input type="date" className="input w-full min-w-0" max={istToday()} value={picked.date} onChange={(e) => setPicked({ ...picked, date: e.target.value })} data-testid="expense-date" /></Field>
          <div className="mb-3"><ShiftPick value={picked.shift} onChange={(shift) => setPicked({ ...picked, shift })} testId="expense-shift" /></div>
        </div>
      )}
      <div className="grid gap-x-4 sm:grid-cols-2">
        <Field label={t('exp.amount')}>
          <span className="relative block"><span aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 text-xl text-muted">₹</span>
            <input className={`input pl-8 text-xl font-bold tabular-nums ${amount && !validAmount(amount) ? '!border-error' : ''}`} inputMode="decimal" pattern="[0-9]*[.]?[0-9]*" placeholder="0" autoComplete="off"
              value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} data-testid="expense-amount" /></span></Field>
        <Field label={`${t('exp.description')} (${t('common.optional')})`}>
          <input className="input" maxLength={120} autoComplete="off" placeholder={t('exp.descriptionPh')} value={name} onChange={(e) => setName(e.target.value)} data-testid="expense-name" /></Field>
      </div>
      <button className="btn-primary w-full sm:w-auto" disabled={!validAmount(amount) || !when.date || saving} data-testid="expense-save">{saving ? <Spinner /> : '✓'} {t('exp.add')}</button>
    </form>
  );
}
