import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { useI18n, type Key } from '../i18n';
import { useApi } from '../hooks';
import { api } from '../services/api';
import { Field, Modal, Spinner, useUi } from './ui';
import { printerErrorKey } from './PrinterStatus';
import { connectPrinter, PrinterError, usePrinter } from '../printing/printer';
import { call, nativeBridge, nativeInfo, nativeUpdateStatus, type BluetoothResult, type NativeInfo, type UpdateStatus } from '../printing/native';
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
/** After login: opens App setup by itself when something needed is missing. */
export function AppSetupPrompt() {
  const { t } = useI18n();
  const { missing } = useSetupRows();
  const [open, setOpen] = useState(false);
  useEffect(() => { if (!wasShown() && missing.length) { try { sessionStorage.setItem(SHOWN, '1'); } catch { /* ignore */ } setOpen(true); } }, [missing.length]);
  if (!nativeBridge()) return null;
  return (
    <Modal open={open} onClose={() => setOpen(false)} title={`⚙️ ${t('appSetup.title')}`}
      footer={<button className="btn-ghost" onClick={() => setOpen(false)} data-testid="setup-later">{missing.length ? t('appSetup.later') : t('common.close')}</button>}>
      <p className="text-sm text-muted mb-3">{t('appSetup.help')}</p>
      <AppSetup />
    </Modal>
  );
}

/** Published app version (all staff read it; checked every 30 min). */
export function useApkUpdate() {
  const app = !!nativeBridge();
  const latest = useApi<ApkUpdate | null>(app ? '/apk-update' : null, undefined, { cache: true, poll: 30 * 60_000 });
  const info = app ? nativeInfo() : null;
  return { latest, info, newer: isNewer(latest.data, info?.versionCode) };
}
export const startApkUpdate = (url: string) => nativeBridge()?.downloadUpdate(directDownload(url));

/** Header banner in the app: a newer version was published. */
export function ApkUpdateBanner() {
  const { t } = useI18n();
  const nav = useNavigate();
  const { latest, newer } = useApkUpdate();
  if (!newer || !latest.data) return null;
  const go = () => { startApkUpdate(latest.data!.url); nav('/settings'); };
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
  const pct = Math.round(Math.max(0, Math.min(100, st?.progress ?? 0)));
  const l = latest.data;
  return (
    <div className="space-y-3" data-testid="apk-update">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        <dt className="text-muted">{t('update.installed')}</dt><dd className="font-bold tabular-nums" data-testid="apk-installed">{info ? `v${info.versionName} (${info.versionCode})` : '—'}</dd>
        <dt className="text-muted">{t('apk.latest')}</dt><dd className="font-bold tabular-nums" data-testid="apk-latest">{l ? `v${l.versionName} (${l.versionCode})` : latest.loading ? '…' : t('apk.none')}</dd>
      </dl>
      {l?.notes && <p className="text-sm rounded-xl bg-bg px-3 py-2">{l.notes}</p>}
      {busy ? (
        <div role="status" data-testid="apk-progress">
          <div className="text-sm font-semibold mb-1"><Spinner /> {st!.state === 'installing' ? t('apk.installing') : `${t('apk.downloading')} ${pct}%`}</div>
          <div className="h-3 rounded-full bg-line overflow-hidden"><div className="h-full bg-primary transition-all" style={{ width: `${st!.state === 'installing' ? 100 : pct}%` }} /></div>
        </div>
      ) : newer && l ? (
        <button className="btn-primary w-full !min-h-12" onClick={() => { startApkUpdate(l.url); setSt(nativeUpdateStatus()); }} data-testid="apk-update-now">⬇️ {t('app.updateNow')} · v{l.versionName}</button>
      ) : l && <p className="rounded-xl bg-success/15 text-success px-3 py-2 text-sm font-semibold">✓ {t('update.latest')}</p>}
      {st?.state === 'failed' && (st.error === 'allowInstall'
        ? <div role="alert" className="rounded-xl bg-warning/15 p-3 text-sm space-y-2"><div className="font-semibold">{t('appSetup.installHint')}</div>
            <button className="btn-secondary w-full" onClick={() => nativeBridge()?.openInstallSettings()} data-testid="apk-allow">{t('appSetup.allow')}</button></div>
        : <p role="alert" className="rounded-xl bg-error/10 text-error px-3 py-2 text-sm font-semibold" data-testid="apk-failed">{t('apk.failed', { error: st.error ?? '' })}</p>)}
      <p className="text-xs text-muted">{t('apk.help')}</p>
      {user?.role === 'admin' && <PublishApk current={l} onSaved={() => void latest.reload(true)} />}
    </div>
  );
}

/** Admin: publish a new APK (Google Drive link). Every phone then sees "New app version" and can update. */
function PublishApk({ current, onSaved }: { current: ApkUpdate | null; onSaved: () => void }) {
  const { t } = useI18n();
  const { toast, errorText } = useUi();
  const [f, setF] = useState({ versionCode: '', versionName: '', url: '', notes: '' });
  const [saving, setSaving] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setSaving(true);
    try {
      await api('/apk-update', { method: 'PUT', body: { ...f, versionCode: Number(f.versionCode) } });
      toast(t('common.saved'), 'success'); setF({ versionCode: '', versionName: '', url: '', notes: '' }); onSaved();
    } catch (err) { toast(errorText(err), 'error'); } finally { setSaving(false); }
  };
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <details className="rounded-xl border border-line bg-white p-3" data-testid="apk-publish">
      <summary className="font-semibold cursor-pointer">📤 {t('apk.publish')}</summary>
      <form onSubmit={submit} className="mt-3 grid gap-x-3 sm:grid-cols-2">
        <Field label={t('apk.code')} hint={current ? `> ${current.versionCode}` : undefined}>
          <input className="input" type="number" inputMode="numeric" min={1} max={1000000} step={1} required value={f.versionCode} onChange={set('versionCode')} data-testid="apk-code" /></Field>
        <Field label={t('apk.name')}><input className="input" maxLength={20} required placeholder="1.2.0" value={f.versionName} onChange={set('versionName')} data-testid="apk-name" /></Field>
        <div className="sm:col-span-2"><Field label={t('apk.link')}>
          <input className="input" type="url" required placeholder="https://drive.google.com/file/d/…" value={f.url} onChange={set('url')} data-testid="apk-url" /></Field></div>
        <div className="sm:col-span-2"><Field label={t('apk.notes')}><input className="input" maxLength={200} value={f.notes} onChange={set('notes')} data-testid="apk-notes" /></Field></div>
        <p className="sm:col-span-2 text-xs text-muted mb-3">{t('apk.publishHelp')}</p>
        <button className="btn-primary sm:col-span-2" disabled={saving} data-testid="apk-save">{saving ? <Spinner /> : '💾'} {t('apk.publishBtn')}</button>
      </form>
    </details>
  );
}
