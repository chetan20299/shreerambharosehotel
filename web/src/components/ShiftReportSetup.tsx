import { useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import { useApi } from '../hooks';
import { api } from '../services/api';
import { DEFAULT_SETTINGS } from './BillView';
import { SlipPreview } from './SlipPreview';
import { useUi } from './ui';
import { shiftLines } from '../printing/receipt';
import { istToday } from '../utils/format';
import { countsTwice, DEFAULT_SHIFT_SETUP, INFO_ROWS, SHIFT_ROWS, shiftSetup } from '../utils/shiftReport';
import type { Settings, ShiftOp, ShiftReport, ShiftRowKey, ShiftSetup } from '../types';

/** Sample shift for the preview (never saved): sales 5,000 = cash 3,000 + online 2,000. */
const SAMPLE: ShiftReport = {
  date: istToday(), shift: 1, openingCash: 1000, expensesTotal: 500, nextOpening: 800,
  summary: {
    orderCount: 20, cancelledCount: 0, totalAmount: 5000, thaliCount: 34, extraAmount: 200, cashAmount: 3000, onlineAmount: 2000, unpaidAmount: 0, discountAmount: 120, discountOrders: 3, guestAmount: 300, guestCount: 1,
    byCategory: [{ key: 'ac', label: 'AC Hall', orders: 8, amount: 2100, thalis: 14, extra: 100, cash: 1200, online: 900, extraCash: 60, extraOnline: 40, thalisCash: 8, thalisOnline: 6 }, { key: 'nonac', label: 'Non-AC Hall', orders: 12, amount: 2900, thalis: 20, extra: 100, cash: 1800, online: 1100, extraCash: 60, extraOnline: 40, thalisCash: 12, thalisOnline: 8 }],
    byItem: [{ menuItemId: 'a', name: 'Gujarati Thali - Full', isThali: true, type: 'fixed', quantity: 34, amount: 4800 }], byDay: [], byWaiter: [], byTable: [],
  },
};

/** Admin: which rows the shift report shows, and which are added (+) or subtracted (−), with a live preview of the slip. */
export function ShiftReportSetup() {
  const { t } = useI18n();
  const { toast, errorText } = useUi();
  const { data, reload } = useApi<Settings>('/settings', undefined, { cache: true });
  const [v, setV] = useState<ShiftSetup>(DEFAULT_SHIFT_SETUP);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (data) setV(shiftSetup(data)); }, [data]);
  const s = { ...DEFAULT_SETTINGS, ...data, shiftReport: v };
  const set = (k: ShiftRowKey, p: Partial<ShiftSetup['rows'][ShiftRowKey]>) => setV({ ...v, rows: { ...v.rows, [k]: { ...v.rows[k], ...p } } });
  const save = async () => {
    setSaving(true);
    try { await api('/settings', { method: 'PUT', body: { shiftReport: v } }); toast(t('common.saved'), 'success'); void reload(true); }
    catch (e) { toast(errorText(e), 'error'); } finally { setSaving(false); }
  };
  const ops: [ShiftOp, string][] = [['+', '+'], ['-', '−'], ['', '○']];
  return (
    <div>
      <p className="text-sm text-muted mb-3">{t('srow.help')}</p>
      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto] items-start">
        <div className="space-y-2" data-testid="shift-setup">
          {SHIFT_ROWS.map((k) => {
            const r = v.rows[k];
            return (
              <div key={k} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-line bg-white px-3 py-2">
                <label className="flex min-h-11 min-w-0 flex-1 basis-32 cursor-pointer items-center gap-3 font-semibold">
                  <input type="checkbox" className="h-6 w-6 shrink-0 accent-primary" checked={r.show} onChange={(e) => set(k, { show: e.target.checked })} data-testid={`srow-${k}-show`} />{t(`srow.${k}`)}</label>
                {!INFO_ROWS.includes(k) && <div className="flex shrink-0 gap-1" role="radiogroup" aria-label={t(`srow.${k}`)}>
                  {ops.map(([op, sign]) => (
                    <button key={sign} type="button" role="radio" aria-checked={r.op === op} aria-label={t(op === '+' ? 'srow.add' : op === '-' ? 'srow.minus' : 'srow.info')} onClick={() => set(k, { op })}
                      data-testid={`srow-${k}-${op === '+' ? 'plus' : op === '-' ? 'minus' : 'none'}`}
                      className={`grid h-11 w-11 place-items-center rounded-xl border text-xl font-bold ${r.op === op ? (op === '+' ? 'border-success bg-success text-white' : op === '-' ? 'border-error bg-error text-white' : 'border-ink bg-ink text-white') : 'border-line bg-white text-muted'}`}>{sign}</button>
                  ))}
                </div>}
              </div>
            );
          })}
          <p className="text-xs text-muted">+ {t('srow.add')} · − {t('srow.minus')} · ○ {t('srow.info')}</p>
          <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-line bg-white px-3 py-2 font-semibold">
            <input type="checkbox" className="h-6 w-6 shrink-0 accent-primary" checked={v.details} onChange={(e) => setV({ ...v, details: e.target.checked })} data-testid="srow-details" />{t('srow.details')}</label>
          {countsTwice(v) && <p role="alert" className="rounded-xl bg-warning/15 px-3 py-2 text-sm font-semibold" data-testid="srow-twice">⚠️ {t('srow.twice')}</p>}
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button type="button" className="btn-ghost bg-white" onClick={() => setV(DEFAULT_SHIFT_SETUP)} data-testid="srow-reset">↺ {t('srow.reset')}</button>
            <button type="button" className="btn-primary" disabled={saving} onClick={save} data-testid="srow-save">💾 {t('common.save')}</button>
          </div>
        </div>
        <div>
          <div className="label text-center">👁️ {t('srow.preview')}</div>
          <SlipPreview lines={shiftLines(SAMPLE, s, '28/12/2026, 04:00 pm')} paperWidth={s.paperWidth} />
        </div>
      </div>
    </div>
  );
}
