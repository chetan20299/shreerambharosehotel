import { useState } from 'react';
import { useI18n } from '../i18n';
import { Spinner, useUi } from './ui';
import { usePrinter } from '../printing/printer';
import { appBuild, applyUpdate, appVersion, checkForUpdate, reloadApp, useUpdateReady, type CheckResult } from '../utils/appUpdate';

const when = (iso: string) => (iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
/** "v2.2.0 · 01/12/2026, 01:55 pm" — version + build time (two builds of one version differ by time). */
export const versionText = (version = appVersion(), build = appBuild()) => `v${version || '?'} · ${when(build)}`;

/**
 * Settings → App update: the version on this phone and the version live on the server, "Check for updates",
 * "Update now" (installs + restarts) and "Reload app". Never restarts in the middle of a print.
 */
export function AppUpdateCard() {
  const { t } = useI18n();
  const { toast } = useUi();
  const ready = useUpdateReady();
  const printing = usePrinter().status === 'printing';
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<CheckResult | null>(null);

  const check = async () => {
    setChecking(true); setResult(null);
    try {
      const r = await checkForUpdate();
      setResult(r);
      if (r.status === 'offline') toast(t('err.offline'), 'error');
    } catch { setResult({ status: 'unsupported', live: null }); } finally { setChecking(false); }
  };
  const status = ready ? 'ready' : result?.status;

  return (
    <div className="space-y-3" data-testid="app-update">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        <dt className="text-muted">{t('update.installed')}</dt><dd className="font-bold tabular-nums" data-testid="app-version">{versionText()}</dd>
        {result?.live && <><dt className="text-muted">{t('update.live')}</dt><dd className="font-bold tabular-nums">{versionText(result.live.version, result.live.build)}</dd></>}
      </dl>
      {status === 'ready' && <p className="rounded-xl bg-secondary text-white px-3 py-2 text-sm font-semibold">✨ {t('update.available')}</p>}
      {status === 'latest' && <p className="rounded-xl bg-success/15 text-success px-3 py-2 text-sm font-semibold">✓ {t('update.latest')}</p>}
      {status === 'unsupported' && <p className="rounded-xl bg-warning/15 px-3 py-2 text-sm font-semibold">⚠️ {t('update.unsupported')}</p>}
      {status === 'ready' ? (
        <button className="btn-primary w-full !min-h-12" onClick={applyUpdate} disabled={printing} data-testid="update-now">⬇️ {t('app.updateNow')}</button>
      ) : (
        <button className="btn-secondary w-full !min-h-12" onClick={check} disabled={checking} data-testid="update-check">
          {checking ? <><Spinner /> {t('update.checking')}</> : `🔄 ${t('update.check')}`}</button>
      )}
      <button className={`w-full ${status === 'unsupported' ? 'btn-primary' : 'btn-ghost bg-white'}`} onClick={reloadApp} disabled={printing} data-testid="update-reload">↻ {t('update.reload')}</button>
      <p className="text-xs text-muted">{printing ? t('update.waitPrint') : t('update.help')}</p>
    </div>
  );
}
