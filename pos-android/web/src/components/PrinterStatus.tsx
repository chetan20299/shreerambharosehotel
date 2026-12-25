import { useEffect, useState } from 'react';
import { useI18n, type Key } from '../i18n';
import { Spinner, useUi } from './ui';
import { autoReconnectAvailable, connectPrinter, disconnectPrinter, hasSavedPrinter, PrinterError, printLines, restorePrinter, usePrinter, type PrinterErrorCode } from '../printing/printer';
import { call, nativeBridge, type BluetoothResult } from '../printing/native';
import { setStationEnabled, useStation } from '../printing/station';
import { printRawBT, RAWBT_STORE, rawbtPossible, setPrintMode, usePrintMode, type PrintMode } from '../printing/rawbt';

export const printerErrorKey = (e: unknown): Key =>
  `printer.err.${e instanceof PrinterError ? e.code : 'unknown'}` as Key;

/** Live printer status pill + connect/disconnect. `variant="card"` shows full controls (bill page, settings). */
export function PrinterStatus({ variant = 'pill' }: { variant?: 'pill' | 'card' }) {
  const { t } = useI18n();
  const { toast } = useUi();
  const p = usePrinter();
  const station = useStation();
  const mode = usePrintMode();
  useEffect(() => { void restorePrinter(); }, []);

  if (mode === 'rawbt') return <RawBTStatus variant={variant} />;
  if (p.status === 'unsupported') {
    return variant === 'card' ? <div className="rounded-xl bg-accent-soft p-3 text-sm font-semibold">{t('bill.btUnsupported')}</div> : null;
  }
  const connect = async () => {
    try { await connectPrinter(); toast(t('printer.connected'), 'success'); }
    catch (e) { if (!(e instanceof PrinterError && e.code === 'cancelled')) toast(t(printerErrorKey(e)), 'error'); }
  };
  const app = !!nativeBridge(); // Android app: the printer chosen in the app (POS built-in or Bluetooth)
  const busy = p.status === 'connecting' || p.status === 'printing';
  const dot = p.status === 'connected' ? 'bg-success' : busy ? 'bg-warning animate-pulse' : 'bg-error';
  const label = app && p.status === 'connected' ? p.name ?? t('printer.connected') : app && p.status === 'disconnected' ? t('printer.choose')
    : p.status === 'connected' ? t('printer.connected') : p.status === 'connecting' ? t('printer.connecting')
    : p.status === 'printing' ? t('printer.printing') : t('printer.notConnected');

  if (variant === 'pill') {
    const stationLabel = station.active ? ` · ${t('station.queue', { n: station.pending })}` : '';
    return (
      <button onClick={p.status === 'disconnected' ? connect : undefined} data-testid="printer-pill" aria-label={label + stationLabel}
        className="chip gap-2 bg-white border border-line text-ink min-h-11 max-w-[14rem]" title={(p.name ?? label) + stationLabel}>
        <span className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${dot}`} aria-hidden />
        <span aria-hidden>🖨️</span>
        {station.active && <span className="rounded-full bg-secondary text-white text-[max(0.7rem,11px)] px-1.5 leading-5" aria-hidden>{station.pending}</span>}
        <span className="hidden lg:inline truncate">{label}</span>
      </button>
    );
  }
  return (
    <div className="rounded-xl border border-line bg-white p-3" data-testid="printer-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold">
          <span className={`inline-block h-3 w-3 rounded-full ${dot}`} aria-hidden />
          <span>{label}{!app && p.status === 'connected' && p.name ? ` · ${p.name}` : ''}</span>
        </div>
        {p.status === 'connected'
          ? <div className="flex gap-2">
              <button className="btn-ghost !min-h-10" onClick={connect}>🔄 {t('printer.change')}</button>
              <button className="btn-ghost !min-h-10" onClick={disconnectPrinter} data-testid="printer-forget">{t(app ? 'printer.forget' : 'printer.disconnect')}</button>
            </div>
          : <button className="btn-secondary !min-h-10" onClick={connect} disabled={busy} data-testid="printer-connect">🔗 {t(app ? 'printer.choose' : 'printer.connect')}</button>}
      </div>
      {p.error && (app || p.status !== 'connected') && <div role="alert" className="mt-2 text-sm text-error font-semibold" data-testid="printer-error">{t(`printer.err.${p.error}` as Key)}</div>}
      {app ? p.status !== 'disconnected' && <AppTestPrint /> : <><AutoReconnect state={p.autoReconnect} />{rawbtPossible() && <ModeSwitch />}</>}
    </div>
  );
}

const testSlip = (what = 'Test print') => [
  { text: 'SHREE RAM BHAROSE', bold: true, tall: true, align: 'center' as const },
  { text: what, align: 'center' as const },
  { text: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }), align: 'center' as const },
  { text: '--------------------------------' },
];

/** Android browser: print through Bluetooth (this page) or through the RawBT app (POS built-in printer, any printer). */
function ModeSwitch() {
  const { t } = useI18n();
  const mode = usePrintMode();
  const station = useStation();
  const choose = (m: PrintMode) => { if (m === 'rawbt' && station.enabled) void setStationEnabled(false); setPrintMode(m); };
  return (
    <div className="mt-3 border-t border-line pt-3" data-testid="print-mode">
      <div className="text-sm font-semibold mb-2">{t('rawbt.modeTitle')}</div>
      <div className="grid grid-cols-2 gap-2">
        {(['bt', 'rawbt'] as const).map((m) => (
          <button key={m} type="button" aria-pressed={mode === m} onClick={() => choose(m)} data-testid={`print-mode-${m}`}
            className={`rounded-xl border-2 px-3 py-2 text-sm font-bold min-h-12 ${mode === m ? 'border-primary bg-primary text-white' : 'border-line bg-white'}`}>
            {m === 'bt' ? `🔵 ${t('rawbt.modeBt')}` : `🖨️ ${t('rawbt.modeRawbt')}`}</button>
        ))}
      </div>
    </div>
  );
}

/** RawBT mode (Android browser only): header pill (always ready) and the card with test print / install / switch back. */
function RawBTStatus({ variant }: { variant: 'pill' | 'card' }) {
  const { t } = useI18n();
  const { toast } = useUi();
  if (variant === 'pill') {
    return (
      <span data-testid="printer-pill" aria-label={t('rawbt.ready')} title={t('rawbt.ready')}
        className="chip gap-2 bg-white border border-line text-ink min-h-11 max-w-[14rem]">
        <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-success" aria-hidden />
        <span aria-hidden>🖨️</span><span className="hidden lg:inline truncate">RawBT</span>
      </span>
    );
  }
  const test = () => { try { printRawBT(testSlip('RawBT test print')); } catch { toast(t('printer.err.unknown'), 'error'); } };
  return (
    <div className="rounded-xl border border-line bg-white p-3 space-y-3" data-testid="printer-card">
      <div className="flex items-center gap-2 font-semibold">
        <span className="inline-block h-3 w-3 rounded-full bg-success" aria-hidden /><span>{t('rawbt.ready')}</span>
      </div>
      <p className="text-sm text-muted">{t('rawbt.help')}</p>
      <div className="grid grid-cols-2 gap-2">
        <button className="btn-secondary !min-h-12" onClick={test} data-testid="rawbt-test">🧪 {t('rawbt.test')}</button>
        <a className="btn-ghost bg-white !min-h-12" href={RAWBT_STORE} target="_blank" rel="noopener" data-testid="rawbt-install">⬇️ {t('rawbt.install')}</a>
      </div>
      <ModeSwitch />
    </div>
  );
}

/** App: test slip through the chosen printer, with the real result (and how to fix a failure). */
function AppTestPrint() {
  const { t } = useI18n();
  const { toast } = useUi();
  const p = usePrinter();
  const [err, setErr] = useState<unknown>(null);
  const test = async () => {
    setErr(null);
    try { await printLines(testSlip()); toast(t('printer.testOk'), 'success'); } catch (e) { setErr(e); }
  };
  return (
    <div className="mt-3 space-y-2">
      <button className="btn-secondary w-full !min-h-12" onClick={test} disabled={p.status !== 'connected'} data-testid="printer-test">
        {p.status === 'printing' ? <Spinner /> : '🧪'} {t('printer.test')}</button>
      {err !== null && <PrinterHelp error={err} onRetry={test} />}
    </div>
  );
}

/** Step text for an error: built-in vs Bluetooth printer matters for connection problems. */
function fixKey(code: PrinterErrorCode, kind: 'builtin' | 'bt' | null): Key {
  if (code === 'notConnected' || code === 'timeout' || code === 'lost') return `printer.fix.${kind ?? 'choose'}` as Key;
  return (['paperOut', 'coverOpen', 'overheat', 'btOff', 'denied', 'busy', 'noPrinter'] as string[]).includes(code) ? `printer.fix.${code}` as Key : 'printer.fix.other';
}

/**
 * App: a failed print explained — what went wrong, numbered steps to fix it, and the buttons that help
 * (Retry runs the same print again; Turn on / Allow Bluetooth; Change printer).
 */
export function PrinterHelp({ error, onRetry, retrying }: { error: unknown; onRetry?: () => void; retrying?: boolean }) {
  const { t } = useI18n();
  const { toast } = useUi();
  const p = usePrinter();
  const [blocked, setBlocked] = useState(false);
  const code: PrinterErrorCode = error instanceof PrinterError ? error.code : 'unknown';
  const key = fixKey(code, p.kind);
  const choose = async () => {
    try { await connectPrinter(); toast(t('printer.connected'), 'success'); }
    catch (e) { if (!(e instanceof PrinterError && e.code === 'cancelled')) toast(t(printerErrorKey(e)), 'error'); }
  };
  const allow = async () => {
    if (blocked) return nativeBridge()?.openAppSettings();
    const r = await call<BluetoothResult>('requestBluetooth').catch(() => ({ ok: false, permanent: false }));
    if (r.ok) toast(t('appSetup.done'), 'success'); else setBlocked(r.permanent);
  };
  const btn = 'btn-ghost bg-white !min-h-11 !px-3 text-sm';
  return (
    <div role="alert" className="rounded-xl border border-error/40 bg-error/10 p-3 text-sm space-y-2 anim-fade" data-testid="printer-help" data-code={code}>
      <div className="font-bold text-error">⚠️ {t(printerErrorKey(error))}</div>
      <ol className="list-decimal pl-5 space-y-1 text-ink">{t(key).split('\n').map((s) => <li key={s}>{s}</li>)}</ol>
      <div className="flex flex-wrap gap-2 pt-1">
        {onRetry && <button className="btn-primary !min-h-11 !px-4 text-sm" onClick={onRetry} disabled={retrying || p.status === 'printing'} data-testid="printer-retry">
          {retrying ? <Spinner /> : '🔁'} {t('common.retry')}</button>}
        {code === 'btOff' && <button className={btn} onClick={choose} data-testid="help-bt-on">🔵 {t('appSetup.turnOn')}</button>}
        {code === 'denied' && <button className={btn} onClick={allow} data-testid="help-bt-allow">{blocked ? t('appSetup.openSettings') : t('appSetup.allow')}</button>}
        {(key === 'printer.fix.bt' || key === 'printer.fix.choose' || code === 'noPrinter') &&
          <button className={btn} onClick={choose} data-testid="help-choose">🔄 {t(p.kind ? 'printer.change' : 'printer.choose')}</button>}
      </div>
    </div>
  );
}

const FLAGS = ['chrome://flags/#enable-web-bluetooth-new-permissions-backend', 'chrome://flags/#enable-experimental-web-platform-features'];

/**
 * Option 1 — stay connected after a refresh. A refresh always drops the Bluetooth link (browser rule); Chrome can
 * reconnect by itself only with the "new permissions backend" flag (one-time per phone). Shows On / Off and, when
 * Off, the steps. Chrome blocks links to chrome:// pages, so the addresses are copied for pasting.
 */
function AutoReconnect({ state }: { state: 'unknown' | 'yes' | 'noApi' | 'notFound' }) {
  const { t } = useI18n();
  const { toast } = useUi();
  const on = autoReconnectAvailable();
  const copy = async (s: string) => { try { await navigator.clipboard.writeText(s); toast(t('users.copied'), 'success'); } catch { /* text stays selectable */ } };
  if (on) {
    return (
      <div className="mt-2 text-sm font-semibold text-success" data-testid="auto-reconnect-on">
        🔁 {t('printer.autoOn')}
        {state === 'notFound' && <span className="block font-normal text-warning">{t('printer.autoReconnectOnce')}</span>}
      </div>
    );
  }
  return (
    <details className="mt-2 rounded-xl bg-accent-soft p-3 text-sm" open={state === 'noApi' && hasSavedPrinter()} data-testid="auto-reconnect-help">
      <summary className="font-semibold cursor-pointer">🔁 {t('printer.autoOff')}</summary>
      <ol className="list-decimal pl-5 mt-2 space-y-2">
        <li>{t('printer.auto1')}
          <span className="mt-1 flex items-center gap-2"><code className="min-w-0 flex-1 break-all select-all bg-white px-1.5 py-1 rounded text-xs">{FLAGS[0]}</code>
            <button type="button" className="btn-ghost !min-h-9 !px-3 bg-white shrink-0" onClick={() => copy(FLAGS[0]!)}>{t('users.copy')}</button></span></li>
        <li>{t('printer.auto2')}</li>
        <li>{t('printer.auto3')}</li>
        <li>{t('printer.auto4')}
          <span className="mt-1 flex items-center gap-2"><code className="min-w-0 flex-1 break-all select-all bg-white px-1.5 py-1 rounded text-xs">{FLAGS[1]}</code>
            <button type="button" className="btn-ghost !min-h-9 !px-3 bg-white shrink-0" onClick={() => copy(FLAGS[1]!)}>{t('users.copy')}</button></span></li>
      </ol>
      <p className="mt-2 text-muted">{t('printer.autoNote')}</p>
    </details>
  );
}
