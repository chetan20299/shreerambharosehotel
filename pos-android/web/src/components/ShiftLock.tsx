import { useI18n } from '../i18n';
import { nameOf } from '../utils/names';
import { useApi } from '../hooks';
import { api } from '../services/api';
import { useUi } from './ui';
import { clock, istToday } from '../utils/format';
import { shiftName, type Shift } from '../utils/shift';
import type { ShiftDay } from '../../../functions/src/orders';
import type { DayLocks, ShiftLock } from '../types';

/** Closed shifts of a day (default today). Costs one read per phone and day. */
export const useLocksApi = (date: string | null = istToday()) => useApi<{ locks: DayLocks }>(date ? '/shift-lock' : null, date ? { date } : undefined, { cache: true });
export const useLocks = (date?: string | null) => useLocksApi(date).data?.locks;

/** Waiters: the shift before must be completed (report given) before a new one starts. `prev` = that shift. */
export const useShiftReady = (waiter: boolean) => useApi<{ prev: ShiftDay | null }>(waiter ? '/shift-ready' : null);
/** `onGo` missing: that shift is the one on the screen. */
export function PrevShiftFirst({ prev, onGo }: { prev: ShiftDay; onGo?: () => void }) {
  const { t } = useI18n();
  const name = `${shiftName(t, prev.shift)} (${prev.date.split('-').reverse().join('/')})`;
  return (
    <div className="rounded-2xl border-2 border-warning bg-warning/15 p-3" role="status" data-testid="prev-first">
      <b className="block">⚠️ {t('lock.prevFirst', { shift: name })}</b>
      {onGo && <button type="button" className="btn-primary mt-2 w-full !min-h-12 sm:w-auto" onClick={onGo} data-testid="prev-go">🧾 {t('lock.prevGo', { shift: name })}</button>}
    </div>
  );
}

/** Says that a shift is closed (when, by whom). The admin opens it again here, or closes it without printing. */
export function ShiftLockBar({ date, shift, lock, canClose, canOpen, onChange }: { date: string; shift: Shift; lock?: ShiftLock; canClose: boolean; canOpen: boolean; onChange: () => void }) {
  const { t } = useI18n();
  const { toast, confirm, errorText } = useUi();
  const set = async (locked: boolean) => {
    if (!(await confirm({ title: `${t(locked ? 'lock.close' : 'lock.open')} · ${shiftName(t, shift)}`, message: t(locked ? 'lock.closeConfirm' : 'lock.openConfirm'), confirmText: t(locked ? 'lock.close' : 'lock.open') }))) return;
    try { await api('/shift-lock', { method: 'POST', body: { date, shift, locked } }); toast(t('common.saved'), 'success'); onChange(); } catch (e) { toast(errorText(e), 'error'); }
  };
  if (!lock?.on) return canClose ? <button type="button" className="btn-ghost w-full bg-white !min-h-11" onClick={() => void set(true)} data-testid="lock-close">🔒 {t('lock.close')}</button> : null;
  return (
    <div className="rounded-2xl border-2 border-warning bg-warning/15 p-3" role="status" data-testid="shift-locked">
      <b className="block">🔒 {t('lock.banner', { time: clock(lock.at, date), name: nameOf(lock.given ?? lock.by) })}</b>
      <p className="text-sm">{t('lock.bannerHelp')}</p>
      {canOpen && <button type="button" className="btn-secondary mt-2 w-full !min-h-11 sm:w-auto" onClick={() => void set(false)} data-testid="lock-open">🔓 {t('lock.open')}</button>}
    </div>
  );
}
