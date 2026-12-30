import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { useI18n, type Key } from '../i18n';
import { useApi } from '../hooks';
import { api } from '../services/api';
import { Modal, Spinner, useUi } from './ui';
import { PublishApk } from './PublishApk';
import { printerErrorKey } from './PrinterStatus';
import { connectPrinter, PrinterError, usePrinter } from '../printing/printer';
import { call, nativeBridge, nativeInfo, nativeUpdateStatus, type BluetoothResult, type NativeInfo, type UpdateStatus } from '../printing/native';
import { UpdateFrame } from './UpdateScreen';
import { showUpdate, useUpdateScreen } from '../utils/appUpdate';
import { directDownload, isNewer, type ApkUpdate } from '../utils/apkUpdate';

/** Android-app-only screens: App setup (permissions), APK update card and banner. */

/** What the app can do right now (re-read when the app comes back from Android settings). */
function useNativeInfo() {
  const [info, setInfo] = useState<NativeInfo | null>(nativeInfo);
  useEffect(() => {
    const on = () => { if (document.visibilityState === 'visible') setInfo(nativeInfo()); };
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  return [info, () => setInfo(nativeInfo())] as const;
}

type Row = { id: string; ok: boolean; optional?: boolean; title: Key; hint?: Key; action?: ReactNode };
/** Rows of the setup list; `missing` = needed items that are not done yet. */
function useSetupRows() {
  const { t } = useI18n();
  const { toast } = useUi();
  const p = usePrinter();
  const [info, refresh] = useNativeInfo();
  const [permanent, setPermanent] = useState(false);
  const nb = nativeBridge();
  const choose = async () => {
    try { await connectPrinter(); toast(t('printer.connected'), 'success'); }
    catch (e) { if (!(e instanceof PrinterError && e.code === 'cancelled')) toast(t(printerErrorKey(e)), 'error'); }
    refresh();
  };
  const allowBt = async () => {
    const r = await call<BluetoothResult>('requestBluetooth').catch(() => ({ ok: false, permanent: false }));
    setPermanent(!r.ok && r.permanent); refresh();
  };
  const btn = (label: string, onClick: () => void, id: string) =>
    <button className="btn-secondary !min-h-10 !px-3 text-sm shrink-0" onClick={onClick} data-testid={`setup-${id}`}>{label}</button>;
  const bt = info?.bluetooth;
  const chosen = p.status === 'connected' || p.status === 'printing';
  const rows: Row[] = [
    { id: 'printer', ok: chosen, title: 'appSetup.printer', hint: chosen ? undefined : 'appSetup.printerHint', action: btn(t(chosen ? 'printer.change' : 'printer.choose'), choose, 'printer') },
    ...(bt && bt !== 'none' ? [
      { id: 'btPerm', ok: bt !== 'noPermission', title: 'appSetup.btPerm' as Key, hint: bt === 'noPermission' ? (permanent ? 'appSetup.btPermBlocked' : 'appSetup.btPermHint') as Key : undefined,
        action: bt === 'noPermission' && (permanent ? btn(t('appSetup.openSettings'), () => nb?.openAppSettings(), 'app-settings') : btn(t('appSetup.allow'), allowBt, 'bt-allow')) },
      ...(bt !== 'noPermission' ? [{ id: 'btOn', ok: bt === 'ok', optional: p.kind !== null && p.kind !== 'bt', title: 'appSetup.btOn' as Key, hint: bt === 'off' ? 'appSetup.btOnHint' as Key : undefined,
        action: bt === 'off' && btn(t('appSetup.turnOn'), choose, 'bt-on') }] : []),
    ] : []),
    { id: 'install', ok: !!info?.canInstall, title: 'appSetup.install', hint: info?.canInstall ? undefined : 'appSetup.installHint', action: !info?.canInstall && btn(t('appSetup.allow'), () => nb?.openInstallSettings(), 'install') },
  ];
  return { rows, missing: info ? rows.filter((r) => !r.ok && !r.optional) : [] };
}

/** Settings → App setup (and the start-up dialog): what the app needs, each with a ✓ or a button to fix it. */
export function AppSetup() {
  const { t } = useI18n();
  const { rows } = useSetupRows();
  return (
    <ul className="space-y-2" data-testid="app-setup">
      {rows.map((r) => (
        <li key={r.id} className="flex items-center gap-3 rounded-xl border border-line bg-white p-3" data-testid={`setup-row-${r.id}`} data-ok={r.ok}>
          <span aria-hidden className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-base font-bold ${r.ok ? 'bg-success/15 text-success' : r.optional ? 'bg-line text-muted' : 'bg-warning/20 text-warning'}`}>
            {r.ok ? '✓' : r.optional ? 'i' : '!'}</span>
          <div className="min-w-0 flex-1 leading-snug">
            <div className="font-semibold">{t(r.title)}{r.optional && <span className="ml-1 text-xs font-normal text-muted">({t('appSetup.optional')})</span>}</div>
            {r.hint && !r.ok && <div className="text-xs text-muted">{t(r.hint)}</div>}
          </div>
          {r.action}
        </li>
      ))}
    </ul>
  );
}

const SHOWN = 'srbh.setupShown'; // once per app start (session storage survives page reloads, not an app restart)
const wasShown = () => { try { return !!sessionStorage.getItem(SHOWN); } catch { return false; } };
/** After login: opens App setup by itself when something needed is missing. Never for the admin (dashboard only; Settings has it). */
export function AppSetupPrompt() {
  const { t } = useI18n();
  const { user } = useAuth();
  const { missing } = useSetupRows();
  const [open, setOpen] = useState(false);
  const staff = user?.role === 'waiter';
  useEffect(() => { if (staff && !wasShown() && missing.length) { try { sessionStorage.setItem(SHOWN, '1'); } catch { /* ignore */ } setOpen(true); } }, [missing.length, staff]);
  if (!nativeBridge()) return null;
  return (
    <Modal open={open} onClose={() => setOpen(false)} title={`⚙️ ${t('appSetup.title')}`}
      footer={<button className="btn-ghost" onClick={() => setOpen(false)} data-testid="setup-later">{missing.length ? t('appSetup.later') : t('common.close')}</button>}>
      <p className="text-sm text-muted mb-3">{t('appSetup.help')}</p>
      <AppSetup />
    </Modal>
  );
}

const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };
const DONE = 'srbh.apkDone', TRY = 'srbh.apkTry'; // link already installed here · link being installed + the version it started from
/** The link this phone needs no more: its app was installed, or it turned out to be the version already on the phone. */
function doneLink(installed: number | undefined) {
  try {
    const x = JSON.parse(get(TRY) ?? 'null') as { url: string; from: number } | null;
    if (x && installed !== undefined && (installed > x.from || nativeUpdateStatus()?.state === 'latest')) { put(DONE, x.url); localStorage.removeItem(TRY); }
  } catch { /* ignore */ }
  return get(DONE);
}

/** Published app version (all staff read it; checked every 30 min). */
export function useApkUpdate() {
  const app = !!nativeBridge();
  const latest = useApi<ApkUpdate | null>(app ? '/apk-update' : null, undefined, { cache: true, poll: 30 * 60_000 });
  const { reload } = latest;
  useEffect(() => { // back in the app: look for a new version now, not only every 30 min (live listener: no read)
    const on = () => { if (app && document.visibilityState === 'visible') void reload(true); };
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, [app, reload]);
  const info = app ? nativeInfo() : null;
  return { latest, info, newer: app && isNewer(latest.data, info?.versionCode, doneLink(info?.versionCode)) };
}
let lastUrl = '';
export const startApkUpdate = (url: string) => {
  lastUrl = url; showUpdate('apk');
  put(TRY, JSON.stringify({ url, from: nativeInfo()?.versionCode ?? 0 }));
  return nativeBridge()?.downloadUpdate(directDownload(url));
};

/** The update in the middle of the screen: download with its real progress, then Android's own "Install" question. */
export function ApkUpdateScreen() {
  const { t } = useI18n();
  const on = useUpdateScreen() === 'apk';
  const [st, setSt] = useState<UpdateStatus | null>(null);
  useEffect(() => {
    if (!on) return;
    const look = () => setSt(nativeUpdateStatus());
    look();
    const id = setInterval(look, 500);
    return () => { clearInterval(id); setSt(null); };
  }, [on]);
  if (!on) return null;
  const s = st?.state ?? 'idle', close = () => showUpdate(null), pct = Math.round(Math.max(0, Math.min(100, st?.progress ?? 0)));
  const again = <button type="button" className="btn-primary w-full !min-h-12" onClick={() => startApkUpdate(lastUrl)} data-testid="apk-screen-retry">🔄 {t('common.retry')}</button>;
  const hide = <button type="button" className="btn-ghost w-full bg-white !min-h-11" onClick={close} data-testid="apk-screen-close">{t(s === 'downloading' || s === 'idle' ? 'upd.hide' : 'common.close')}</button>;
  if (s === 'latest') return <UpdateFrame testId="apk-screen" done title={t('update.latest')}>{hide}</UpdateFrame>;
  if (s === 'failed') return (
    <UpdateFrame testId="apk-screen" title={`⚠️ ${st!.error === 'allowInstall' ? t('appSetup.install') : t('upd.failed')}`} sub={st!.error === 'allowInstall' ? t('appSetup.installHint') : t('apk.failed', { error: st!.error ?? '' })}>
      {st!.error === 'allowInstall' && <button type="button" className="btn-secondary w-full !min-h-12" onClick={() => nativeBridge()?.openInstallSettings()}>{t('appSetup.allow')}</button>}{again}{hide}
    </UpdateFrame>);
  if (s === 'installing') return (
    <UpdateFrame testId="apk-screen" pct={100} title={t('upd.title')} sub={t('apk.installing')}>
      <button type="button" className="btn-secondary w-full !min-h-12" onClick={() => nativeBridge()?.installUpdate()}>{t('apk.installAgain')}</button>{hide}
    </UpdateFrame>);
  return <UpdateFrame testId="apk-screen" pct={pct} title={t('upd.title')} sub={<><b className="text-base text-ink tabular-nums">{t('apk.downloading')} {pct}%</b><p className="mt-2 text-xs">{t('upd.keep')}</p></>}>{hide}</UpdateFrame>;
}

/** Header banner in the app: a newer version was published. */
export function ApkUpdateBanner() {
  const { t } = useI18n();
  const nav = useNavigate();
  const { latest, newer } = useApkUpdate();
  if (!newer || !latest.data) return null;
  const go = () => { startApkUpdate(latest.data!.url); nav('/settings/update'); };
  return (
    <div className="bg-secondary text-white px-4 py-2 text-sm font-semibold flex flex-wrap items-center justify-between gap-2" data-testid="apk-banner">
      <span>✨ {t('apk.banner', { v: latest.data.versionName })}</span>
      <button className="btn !min-h-10 !py-1 bg-white text-secondary" onClick={go} data-testid="apk-banner-update">{t('apk.update')}</button>
    </div>
  );
}

/** Settings → App update (inside the app): installed vs published version, Update now with progress, admin publish form. */
export function ApkUpdateCard() {
  const { t } = useI18n();
  const { user } = useAuth();
  const { latest, info, newer } = useApkUpdate();
  const [st, setSt] = useState<UpdateStatus | null>(nativeUpdateStatus);
  useEffect(() => { const id = setInterval(() => setSt(nativeUpdateStatus()), 1000); return () => clearInterval(id); }, []);
  const busy = st?.state === 'downloading' || st?.state === 'installing';
  const { toast, errorText } = useUi();
  const [checking, setChecking] = useState(false);
  /** One tap: looks for a newer version and, if there is one, downloads it right away (Android then asks to install). */
  const check = async () => {
    if (!navigator.onLine) { toast(t('err.offline'), 'error'); return; }
    setChecking(true);
    try {
      const code = nativeInfo()?.versionCode, found = await api<ApkUpdate | null>('/apk-update');
      latest.setData(found);
      if (found && isNewer(found, code, doneLink(code))) { startApkUpdate(found.url); setSt(nativeUpdateStatus()); } else toast(t(found ? 'update.latest' : 'apk.none'), found ? 'success' : 'info');
    } catch (e) { toast(errorText(e), 'error'); } finally { setChecking(false); }
  };
  const pct = Math.round(Math.max(0, Math.min(100, st?.progress ?? 0)));
  const l = latest.data;
  return (
    <div className="space-y-3" data-testid="apk-update">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        <dt className="text-muted">{t('update.installed')}</dt><dd className="font-bold tabular-nums" data-testid="apk-installed">{info ? `v${info.versionName}` : '—'}</dd>
        <dt className="text-muted">{t('apk.latest')}</dt><dd className="font-bold tabular-nums" data-testid="apk-latest">{l ? l.versionName : latest.loading ? '…' : t('apk.none')}</dd>
      </dl>
      {l?.notes && <p className="text-sm rounded-xl bg-bg px-3 py-2">{l.notes}</p>}
      {busy ? (
        <div role="status" data-testid="apk-progress">
          <div className="text-sm font-semibold mb-1"><Spinner /> {st!.state === 'installing' ? t('apk.installing') : `${t('apk.downloading')} ${pct}%`}</div>
          <div className="h-3 rounded-full bg-line overflow-hidden"><div className="h-full bg-primary transition-all" style={{ width: `${st!.state === 'installing' ? 100 : pct}%` }} /></div>
          {st!.state === 'installing' && <button className="btn-secondary mt-3 w-full" onClick={() => nativeBridge()?.installUpdate()} data-testid="apk-install-again">{t('apk.installAgain')}</button>}
        </div>
      ) : newer && l ? (
        <button className="btn-primary w-full !min-h-12" onClick={() => { startApkUpdate(l.url); setSt(nativeUpdateStatus()); }} data-testid="apk-update-now">⬇️ {t('app.updateNow')} · {l.versionName}</button>
      ) : l && <p className="rounded-xl bg-success/15 text-success px-3 py-2 text-sm font-semibold">✓ {t('update.latest')}</p>}
      {!busy && <button className="btn-secondary w-full !min-h-12" onClick={check} disabled={checking} data-testid="apk-check">
        {checking ? <><Spinner /> {t('update.checking')}</> : `🔄 ${t('update.check')}`}</button>}
      {st?.state === 'failed' && (st.error === 'allowInstall'
        ? <div role="alert" className="rounded-xl bg-warning/15 p-3 text-sm space-y-2"><div className="font-semibold">{t('appSetup.installHint')}</div>
            <button className="btn-secondary w-full" onClick={() => nativeBridge()?.openInstallSettings()} data-testid="apk-allow">{t('appSetup.allow')}</button></div>
        : <p role="alert" className="rounded-xl bg-error/10 text-error px-3 py-2 text-sm font-semibold" data-testid="apk-failed">{t('apk.failed', { error: st.error ?? '' })}</p>)}
      <p className="text-xs text-muted">{t('apk.help')}</p>
      {user?.role === 'admin' && <div className="rounded-xl border border-line bg-white p-3"><div className="mb-2 font-semibold">📤 {t('apk.publish')}</div><PublishApk onSaved={() => void latest.reload(true)} /></div>}
    </div>
  );
}
