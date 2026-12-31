import { useState } from 'react';
import { useI18n } from '../i18n';
import { api } from '../services/api';
import { Modal, Spinner, useUi } from './ui';
import { validMoney } from './OpeningCash';
import { inr } from '../utils/format';

/** Shift report: an amount added to (+) or taken off (−) the calculated cash in hand, e.g. to make it a round figure. Saved with the shift. */
export function CashAdjust({ date, shift, counted, adjust, disabled, onSaved }: { date: string; shift: number; /** Cash in hand before it. */ counted: number; /** Signed; 0 = none. */ adjust: number; /** Waiter, shift completed: shown, not to be changed. */ disabled?: boolean; onSaved: () => void }) {
  const { t } = useI18n();
  const { toast, errorText } = useUi();
  const [edit, setEdit] = useState<string | null>(null);
  const [op, setOp] = useState<'-' | '+'>('-');
  const [saving, setSaving] = useState(false);
  const ok = edit !== null && validMoney(edit), signed = (op === '-' ? -1 : 1) * (ok ? Number(edit) : 0);
  const save = async (amount: number) => {
    setSaving(true);
    try { await api('/shift-report/adjust', { method: 'PUT', body: { date, shift, amount } }); toast(t('common.saved'), 'success'); setEdit(null); onSaved(); }
    catch (e) { toast(errorText(e), 'error'); } finally { setSaving(false); }
  };
  return (
    <>
      <button type="button" className="btn-ghost mt-2 w-full bg-white !min-h-11" disabled={disabled} onClick={() => { setOp(adjust > 0 ? '+' : '-'); setEdit(adjust ? String(Math.abs(adjust)) : ''); }} data-testid="adjust-edit">
        {adjust ? `✏️ ${t('adjust.edit')}` : `± ${t('adjust.add')}`}</button>
      <Modal open={edit !== null} onClose={() => !saving && setEdit(null)} title={`± ${t('adjust.title')}`}
        footer={<><button className="btn-ghost" disabled={saving} onClick={() => (adjust ? void save(0) : setEdit(null))} data-testid="adjust-remove">{adjust ? `🗑️ ${t('adjust.remove')}` : t('common.cancel')}</button>
          <button className="btn-primary" disabled={saving || !ok} onClick={() => void save(signed)} data-testid="adjust-save">{saving ? <Spinner /> : '✓'} {t('common.save')}</button></>}>
        <p className="text-sm text-muted mb-3">{t('adjust.help')}</p>
        <div className="mb-3 grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('adjust.title')}>
          {(['-', '+'] as const).map((o) => (
            <button key={o} type="button" role="radio" aria-checked={op === o} onClick={() => setOp(o)} data-testid={o === '-' ? 'adjust-minus' : 'adjust-plus'}
              className={`min-h-12 rounded-xl border-2 px-2 font-bold ${op === o ? (o === '-' ? 'border-error bg-error text-white' : 'border-success bg-success text-white') : 'border-line bg-white'}`}>{o === '-' ? `− ${t('adjust.less')}` : `+ ${t('adjust.more')}`}</button>
          ))}
        </div>
        <div className="relative">
          <span aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 text-muted text-xl">₹</span>
          <input className="input pl-8 text-2xl font-bold tabular-nums" inputMode="decimal" autoFocus placeholder="0" aria-label={t('adjust.title')}
            value={edit ?? ''} onChange={(e) => setEdit(e.target.value.replace(/[^\d.]/g, ''))} data-testid="adjust-amount" />
        </div>
        <div className="mt-3 space-y-1 rounded-xl bg-bg px-3 py-2">
          <div className="flex justify-between gap-3 text-sm"><span>{t('adjust.before')}</span><span className="tabular-nums">{inr(counted)}</span></div>
          <div className="flex justify-between gap-3 font-bold"><span>{t('shift.cashInHand')}</span><span className="tabular-nums" data-testid="adjust-result">{inr(Math.round((counted + signed) * 100) / 100)}</span></div>
        </div>
      </Modal>
    </>
  );
}
