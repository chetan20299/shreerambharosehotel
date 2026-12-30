import { useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import { useApi } from '../hooks';
import { api } from '../services/api';
import { useUi } from './ui';
import { MAX_PRINTS, printLimits } from '../utils/printLimit';
import type { PrintLimit, Settings } from '../types';

/** Admin: how many times a waiter may print one order and one shift report (each can be switched off = no limit). */
export function PrintLimitSetup() {
  const { t } = useI18n();
  const { toast, errorText } = useUi();
  const { data, reload } = useApi<Settings>('/settings', undefined, { cache: true });
  const [v, setV] = useState<PrintLimit>(() => printLimits(data ?? undefined));
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (data) setV(printLimits(data)); }, [data]);
  const set = (k: keyof PrintLimit, p: Partial<PrintLimit['bill']>) => setV({ ...v, [k]: { ...v[k], ...p } });
  const save = async () => {
    setSaving(true);
    try { await api('/settings', { method: 'PUT', body: { printLimit: v } }); toast(t('common.saved'), 'success'); void reload(true); }
    catch (e) { toast(errorText(e), 'error'); } finally { setSaving(false); }
  };
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">{t('limit.help')}</p>
      {(['bill', 'shift'] as const).map((k) => (
        <section key={k} className="rounded-2xl border border-line bg-white p-3" data-testid={`limit-${k}`}>
          <label className="flex min-h-11 cursor-pointer items-center gap-3">
            <span className="min-w-0 flex-1"><b className="block">{k === 'bill' ? '🧾' : '📋'} {t(`limit.${k}`)}</b><span className="block text-xs text-muted">{t(`limit.${k}Help`)}</span></span>
            <input type="checkbox" role="switch" className="switch" checked={v[k].on} onChange={(e) => set(k, { on: e.target.checked })} data-testid={`limit-${k}-on`} />
          </label>
          {v[k].on ? (
            <div className="mt-2 flex items-center justify-between gap-3 border-t border-line pt-3">
              <span className="min-w-0 text-sm font-semibold">{t('limit.times')}</span>
              <span className="flex shrink-0 items-center gap-2">
                <button type="button" className="btn-ghost !min-h-11 !min-w-11 !px-0 text-xl" disabled={v[k].max <= 1} onClick={() => set(k, { max: v[k].max - 1 })} aria-label={`${t(`limit.${k}`)} −`} data-testid={`limit-${k}-minus`}>−</button>
                <b className="w-8 text-center text-2xl tabular-nums" data-testid={`limit-${k}-value`}>{v[k].max}</b>
                <button type="button" className="btn-ghost !min-h-11 !min-w-11 !px-0 text-xl" disabled={v[k].max >= MAX_PRINTS} onClick={() => set(k, { max: v[k].max + 1 })} aria-label={`${t(`limit.${k}`)} +`} data-testid={`limit-${k}-plus`}>+</button>
              </span>
            </div>
          ) : <p className="mt-2 border-t border-line pt-2 text-sm font-semibold text-muted">∞ {t('limit.none')}</p>}
        </section>
      ))}
      <p className="text-xs text-muted">ℹ️ {t('limit.note')}</p>
      <button type="button" className="btn-primary w-full !min-h-12" disabled={saving} onClick={save} data-testid="limit-save">💾 {t('common.save')}</button>
    </div>
  );
}
