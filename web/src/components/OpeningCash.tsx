import { useState } from 'react';
import { useI18n } from '../i18n';
import { useApi } from '../hooks';
import { api } from '../services/api';
import { Modal, Spinner, useUi } from './ui';
import { istToday } from '../utils/format';
import { Amount } from './Amount';
import { currentShift, shiftIcon, shiftName } from '../utils/shift';

type Cash = { entries: { date: string; shift: number; amount: number; byName: string }[]; total: number };
export const validMoney = (v: string, min = 0) => /^\d+(\.\d{1,2})?$/.test(v.trim()) && Number(v) >= min && Number(v) <= 1_000_000;

/** Morning / shift start: cash kept at the counter for giving change. Counted in "Cash in counter", never as income. */
/** Opening cash of one shift (default: today, current shift). `closing`: the same record of the next shift = the cash this shift leaves. Side by side on the Shift report. */
export function OpeningCashCard({ date = istToday(), shift = currentShift(), onSaved, closing = false, keep = false, locked = false, testId = 'opening-cash' }: { date?: string; shift?: number; onSaved?: () => void; closing?: boolean; /** An amount that is already entered stays as it is. */ keep?: boolean; /** Only shown: the shift has not started. */ locked?: boolean; testId?: string }) {
  const { t } = useI18n();
  const { toast, errorText } = useUi();
  const today = date, head = t(closing ? 'cash.closing' : 'cash.opening'), sub = closing ? t('cash.forShift', { shift: shiftName(t, shift) }) : shiftName(t, shift), title = `${head} · ${sub}`;
  const { data, reload } = useApi<Cash>('/opening-cash', { from: today, to: today }, { cache: true });
  const cur = data?.entries.find((e) => e.shift === shift);
  const [edit, setEdit] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      await api('/opening-cash', { method: 'PUT', body: { date: today, shift, amount: Number(edit) } });
      toast(t('cash.saved'), 'success'); setEdit(null); void reload(true); onSaved?.();
    } catch (e) { toast(errorText(e), 'error'); } finally { setSaving(false); }
  };
  return (
    <div className={`card p-3 flex min-w-0 flex-col gap-2 ${cur ? '' : 'border-warning bg-accent-soft/40'}`} data-testid={testId}>
      <div className="flex-1 min-w-0 leading-snug">
        {/* One line each on every phone: what it is, which shift, the amount, who */}
        <div className="truncate text-[13px] font-bold min-[400px]:text-sm sm:text-base">{head}</div>
        <div className="truncate text-xs font-semibold text-muted">{shiftIcon(shift)} {sub}</div>
        <div className="mt-1 truncate font-bold">{cur ? <Amount n={cur.amount} /> : <span className="text-sm text-warning">{t('cash.notSet')}</span>}</div>
        {cur && <div className="truncate text-xs text-muted">{t('cash.by', { name: cur.byName })}</div>}
      </div>
      {!locked && !(keep && cur) && <button className={`w-full !px-2 !min-h-11 ${cur ? 'btn-ghost bg-white' : 'btn-primary'}`} onClick={() => setEdit(cur ? String(cur.amount) : '')} data-testid={`${testId}-edit`}>
        {cur ? `✏️ ${t('common.edit')}` : `＋ ${t('cash.add')}`}</button>}
      <Modal open={edit !== null} onClose={() => !saving && setEdit(null)} title={title}
        footer={<><button className="btn-ghost" disabled={saving} onClick={() => setEdit(null)}>{t('common.cancel')}</button>
          <button className="btn-primary" disabled={saving || edit === null || !validMoney(edit)} onClick={save} data-testid={`${testId}-save`}>{saving ? <Spinner /> : '✓'} {t('common.save')}</button></>}>
        <p className="text-sm text-muted mb-3">{t(closing ? 'cash.nextHelp' : 'cash.help')}</p>
        <div className="relative">
          <span aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 text-muted text-xl">₹</span>
          <input className="input pl-8 text-2xl font-bold tabular-nums" inputMode="decimal" pattern="[0-9]*[.]?[0-9]*" autoFocus placeholder="0"
            value={edit ?? ''} onChange={(e) => setEdit(e.target.value.replace(/[^\d.]/g, ''))} data-testid={`${testId}-amount`} />
        </div>
      </Modal>
    </div>
  );
}
