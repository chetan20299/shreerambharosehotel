import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { Modal, useUi } from './ui';
import { bizNow, dmy, shiftHours, shiftIcon, shiftName, shiftPos, useShifts } from '../utils/shift';
import type { ShiftDay } from '../../../functions/src/orders';

/** Says so when a shift starts or ends while the app is open. */
export function ShiftNotice() {
  const { t } = useI18n();
  const { toast } = useUi();
  const list = useShifts();
  const last = useRef('');
  useEffect(() => {
    const look = () => {
      const n = bizNow(), key = `${n.date}|${n.shift}|${n.inShift}`, was = last.current;
      last.current = key;
      if (!was || was === key) return;
      const next = { shift: shiftName(t, n.shift), hours: shiftHours(n.shift) };
      toast(n.inShift ? `${shiftIcon(n.shift)} ${t('shift.started', next)}` : `⏰ ${t('shift.ended', { ended: shiftName(t, n.ended.shift), ...next })}`, 'info');
    };
    look();
    const id = setInterval(look, 15_000);
    return () => clearInterval(id);
  }, [t, toast, list]);
  return null;
}

/**
 * Asked before a new order when no shift is running (and again if the shift changed while the order was being made).
 * All shifts of the day are listed; only the next one can be chosen, a finished one never.
 */
export function AskShift({ open, was, onPick, onClose }: { open: boolean; /** The shift this order was started in, when it ended meanwhile. */ was?: ShiftDay | null; onPick: (d: ShiftDay) => void; onClose: () => void }) {
  const { t } = useI18n();
  const { toast } = useUi();
  const list = useShifts();
  const [, tick] = useState(0);
  useEffect(() => { if (!open) return; const id = setInterval(() => tick((n) => n + 1), 15_000); return () => clearInterval(id); }, [open]);
  useEffect(() => { if (open && !was && bizNow().inShift) pick(); }); // a shift started meanwhile: nothing to ask any more
  const now = bizNow(), at = shiftPos(now.shift), name = shiftName(t, now.shift);
  const pick = () => { const n = bizNow(); onPick({ date: n.date, shift: n.shift }); };
  return (
    <Modal open={open} onClose={onClose} title={`⏰ ${t(was ? 'shift.changedTitle' : 'shift.outside')}`}
      footer={<><button className="btn-ghost" onClick={onClose} data-testid="ask-shift-cancel">{t('common.cancel')}</button>
        <button className="btn-primary" onClick={pick} data-testid="ask-shift-ok">✓ {t('shift.addTo', { shift: name })}</button></>}>
      <div data-testid="ask-shift">
        <p className="mb-3 text-sm">{was ? t('shift.changedHelp', { ended: shiftName(t, was.shift), shift: name }) : t('shift.chooseFor')} <b className="whitespace-nowrap">📅 {dmy(now.date)}</b></p>
        <div className="grid gap-2">
          {list.map((s, i) => {
            const on = i === at, over = i < at;
            return (
              <button key={s.id} type="button" aria-disabled={!on} data-testid={`ask-shift-${s.id}`}
                onClick={() => (on ? pick() : toast(t(over ? 'shift.isOver' : 'shift.onlyNext', { shift: shiftName(t, s.id), next: name }), 'error'))}
                className={`flex min-h-12 items-center justify-between gap-2 rounded-xl border-2 px-3 py-2 text-left ${on ? 'border-primary bg-primary text-white' : 'border-line bg-bg text-muted'}`}>
                <span className="min-w-0"><span className="block font-bold">{shiftIcon(s.id)} {shiftName(t, s.id)}</span><span className="block text-xs tabular-nums">{shiftHours(s.id)}</span></span>
                <span className="shrink-0 text-xs font-semibold">{over ? `✓ ${t('shift.over')}` : on ? t(now.inShift ? 'shift.running' : 'shift.next') : t('shift.later')}</span>
              </button>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}
