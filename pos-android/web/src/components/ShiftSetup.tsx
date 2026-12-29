import { useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import { api } from '../services/api';
import { Field, useUi } from './ui';
import { shiftHours, useShifts } from '../utils/shift';
import { checkShifts, MAX_SHIFTS, setShifts, type ShiftDef } from '../../../functions/src/orders';

/** One hour later ("23:30" → "00:30"). */
const plusHour = (t: string) => `${String((Number(t.slice(0, 2)) + 1) % 24).padStart(2, '0')}${t.slice(2)}`;

/** Admin: add, rename, move, change or remove shifts, in the order of the hotel's day. Every open app follows at once. */
export function ShiftSetup() {
  const { t } = useI18n();
  const { toast, confirm, errorText } = useUi();
  const saved = useShifts();
  const [v, setV] = useState<ShiftDef[]>(saved);
  const [saving, setSaving] = useState(false);
  useEffect(() => setV(saved), [saved]);
  const ok = checkShifts(v), changed = JSON.stringify(ok) !== JSON.stringify(saved);
  const set = (i: number, p: Partial<ShiftDef>) => setV(v.map((s, k) => (k === i ? { ...s, ...p } : s)));
  const move = (i: number) => setV(v.map((s, k) => (k === i - 1 ? v[i]! : k === i ? v[i - 1]! : s)));
  const label = (s: ShiftDef) => s.name?.trim() || t('shift.name', { n: s.id });
  const add = () => { const start = v.at(-1)!.end; setV([...v, { id: Math.max(...v.map((s) => s.id), ...saved.map((s) => s.id)) + 1, start, end: plusHour(start) }]); };
  const remove = async (s: ShiftDef) => {
    if (saved.some((x) => x.id === s.id) && !(await confirm({ title: t('shift.removeAsk', { shift: label(s) }), message: t('shift.removeHelp'), danger: true, confirmText: t('common.delete') }))) return;
    setV((xs) => xs.filter((x) => x.id !== s.id));
  };
  const save = async () => {
    setSaving(true);
    try { await api('/settings', { method: 'PUT', body: { shifts: ok } }); setShifts(ok); toast(t('shift.timesSaved'), 'success'); }
    catch (e) { toast(errorText(e), 'error'); } finally { setSaving(false); }
  };
  return (
    <div>
      <p className="mb-3 text-sm text-muted">{t('shift.timesHelp')}</p>
      <div className="grid gap-3 sm:grid-cols-2" data-testid="shift-times">
        {v.map((s, i) => (
          <div key={s.id} className="min-w-0 rounded-xl border border-line bg-white p-3" data-testid={`shift-def-${s.id}`}>
            <div className="mb-2 flex items-center gap-2">
              <input className="input min-w-0 flex-1 font-bold" maxLength={20} placeholder={t('shift.name', { n: s.id })} aria-label={t('shift.nameLabel')} value={s.name ?? ''} onChange={(e) => set(i, { name: e.target.value })} data-testid={`s${s.id}-name`} />
              {i > 0 && <button type="button" className="btn-ghost !min-h-11 !min-w-11 !px-0 shrink-0" onClick={() => move(i)} aria-label={t('shift.moveUp')} title={t('shift.moveUp')} data-testid={`s${s.id}-up`}>↑</button>}
              {v.length > 1 && <button type="button" className="btn-ghost !min-h-11 !min-w-11 !px-0 shrink-0 text-error" onClick={() => remove(s)} aria-label={t('common.delete')} data-testid={`s${s.id}-remove`}>🗑️</button>}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field label={t('shift.start')}><input type="time" className="input min-w-0 !px-2" value={s.start} onChange={(e) => set(i, { start: e.target.value })} data-testid={`s${s.id}-start`} /></Field>
              <Field label={t('shift.end')}><input type="time" className="input min-w-0 !px-2" value={s.end} onChange={(e) => set(i, { end: e.target.value })} data-testid={`s${s.id}-end`} /></Field>
            </div>
            {ok && <div className="text-xs text-muted tabular-nums">{shiftHours(s.id, ok)}{(s.end <= s.start || s.start < v[0]!.start) && ` · 🌙 ${t('shift.nextDay')}`}</div>}
          </div>
        ))}
      </div>
      {!ok && <p role="alert" className="mt-2 text-sm font-semibold text-error" data-testid="shift-times-error">⚠️ {t('shift.timesBad')}</p>}
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <button type="button" className="btn-secondary !min-h-12" disabled={v.length >= MAX_SHIFTS} onClick={add} data-testid="shift-add">＋ {t('shift.add')}</button>
        <button type="button" className="btn-primary !min-h-12" disabled={!ok || !changed || saving} onClick={save} data-testid="shift-times-save">{t('shift.timesSave')}</button>
      </div>
    </div>
  );
}
