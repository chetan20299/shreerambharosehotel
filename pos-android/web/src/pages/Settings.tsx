import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useAuth } from '../auth/AuthContext';
import { LANGS, useI18n } from '../i18n';
import { useApi } from '../hooks';
import { api } from '../services/api';
import { LanguagePicker } from '../components/LanguagePicker';
import { PrinterStatus } from '../components/PrinterStatus';
import { PrintStationCard } from '../components/PrintStation';
import { AppUpdateCard } from '../components/AppUpdate';
import { AppSetup, ApkUpdateCard } from '../components/AndroidApp';
import { nativeBridge } from '../printing/native';
import { DEFAULT_SETTINGS } from '../components/BillView';
import { ShiftReportSetup } from '../components/ShiftReportSetup';
import { Field, PageHeader, useUi } from '../components/ui';
import { download, toJson, reportFileName } from '../exports';
import { folderName, folderSupported, forgetFolder, pickFolder } from '../utils/saveFolder';
import { reportName, shiftName, useShifts } from '../utils/shift';
import { Link, Navigate, useParams } from 'react-router';
import { Icon, type IconName } from '../components/Icon';
import { PrintLimitSetup } from '../components/PrintLimitSetup';
import { printLimits } from '../utils/printLimit';
import { appVersion } from '../utils/appUpdate';
import { usePrinter } from '../printing/printer';
import { ShiftSetup } from '../components/ShiftSetup';
import { addDays, addMonths, inr, istToday } from '../utils/format';
import { SlipPreview } from '../components/SlipPreview';
import { DevCredit } from '../components/DevCredit';
import { DEFAULT_PRINT_FONT, printFont, receiptLines } from '../printing/receipt';
import type { Order, PrintFont, PrintSize, Settings } from '../types';

/** One settings page: its content in a card (the title is in the page header). */
const Section = ({ children }: { children: ReactNode }) => <section className="card p-4">{children}</section>;

type Row = { id: string; icon: IconName; tone: string; title: string; sub: string; /** Opens this page of the app … */ to?: string; /** … or its own settings page. */ body?: ReactNode; admin?: boolean };

/** Settings: a list in groups; every line opens its own page (/settings/<id>). Lines marked `admin` exist only for the admin. */
export function SettingsPage() {
  const { section } = useParams();
  const { user } = useAuth();
  const { t, lang } = useI18n();
  const shiftList = useShifts();
  const printer = usePrinter();
  const s = useApi<Settings>('/settings', undefined, { cache: true }).data;
  const isAdmin = user?.role === 'admin';
  const app = !!nativeBridge(); // inside the Android app
  const limits = printLimits(s ?? undefined), limitText = (k: 'bill' | 'shift') => (limits[k].on ? String(limits[k].max) : '∞');
  const groups: { title: string; rows: Row[] }[] = [
    { title: t('set.hotel'), rows: [
      { id: 'hotel', icon: 'hotel', tone: 'bg-primary', title: t('settings.hotel'), sub: s?.hotelName ?? '', admin: true, body: <HotelSettings /> },
      { id: 'shifts', icon: 'clock', tone: 'bg-[#B7791F]', title: t('shift.times'), sub: shiftList.map((x) => shiftName(t, x.id)).join(', '), admin: true, body: <Section><ShiftSetup /></Section> },
      { id: 'limits', icon: 'limit', tone: 'bg-secondary', title: t('limit.title'), sub: `${t('limit.bill')}: ${limitText('bill')} · ${t('limit.shift')}: ${limitText('shift')}`, admin: true, body: <Section><PrintLimitSetup /></Section> },
    ] },
    { title: t('set.print'), rows: [
      ...(app ? [{ id: 'setup', icon: 'phone' as const, tone: 'bg-secondary', title: t('appSetup.title'), sub: t('set.setupSub'), body: <Section><AppSetup /></Section> }] : []),
      { id: 'printer', icon: 'printer', tone: 'bg-[#3B6EA5]', title: t(app ? 'printer.titleApp' : 'printer.title'), sub: printer.status === 'connected' || printer.status === 'printing' ? printer.name ?? t('printer.connected') : t('printer.notConnected'), body: <Section><PrinterStatus variant="card" /><p className="text-sm text-muted mt-2">{t(app ? 'printer.tipsApp' : 'printer.tips')}</p></Section> },
      { id: 'station', icon: 'station', tone: 'bg-[#5B5EA6]', title: t('station.title'), sub: t('set.stationSub'), body: <Section><PrintStationCard /></Section> },
      { id: 'text', icon: 'text', tone: 'bg-[#8C4A6B]', title: t('font.title'), sub: t('set.fontSub'), admin: true, body: <BillFont /> },
      { id: 'report', icon: 'rows', tone: 'bg-[#2F7F86]', title: t('srow.title'), sub: t('set.rowsSub'), admin: true, body: <Section><ShiftReportSetup /></Section> },
    ] },
    { title: t('settings.manage'), rows: [
      { id: 'cash', to: '/cash', icon: 'cash', tone: 'bg-success', title: t('cashbook.title'), sub: t('set.cashSub'), admin: true },
      { id: 'checks', to: '/checks', icon: 'limit', tone: 'bg-error', title: t('checks.title'), sub: t('checks.sub'), admin: true },
      { id: 'deleted', to: '/deleted', icon: 'trash', tone: 'bg-[#8C4A6B]', title: t('deleted.title'), sub: t('deleted.sub'), admin: true },
      { id: 'expenses', to: '/expenses', icon: 'expense', tone: 'bg-[#B7791F]', title: t('exp.title'), sub: t('set.expSub'), admin: true },
      { id: 'menu', to: '/menu', icon: 'menu', tone: 'bg-primary', title: t('nav.menu'), sub: t('set.menuSub'), admin: true },
      { id: 'users', to: '/users', icon: 'users', tone: 'bg-[#3B6EA5]', title: t('nav.users'), sub: t('set.usersSub'), admin: true },
      { id: 'history', to: '/history', icon: 'history', tone: 'bg-[#5B5EA6]', title: t('nav.history'), sub: t('set.historySub'), admin: true },
    ] },
    { title: t('set.personal'), rows: [
      { id: 'language', icon: 'globe', tone: 'bg-secondary', title: t('lang.label'), sub: LANGS.find((l) => l.code === lang)?.native ?? '', body: <Section><LanguagePicker /></Section> },
      { id: 'password', icon: 'lock', tone: 'bg-ink', title: t('settings.password'), sub: `@${user?.username ?? ''}`, body: <ChangePassword /> },
      { id: 'folder', icon: 'folder', tone: 'bg-[#B7791F]', title: t('folder.title'), sub: t('set.folderSub'), body: <ReportFolder /> },
    ] },
    { title: t('set.app'), rows: [
      { id: 'update', icon: 'update', tone: 'bg-success', title: t('update.title'), sub: `v${appVersion()}`, body: <Section>{app ? <ApkUpdateCard /> : <AppUpdateCard />}</Section> },
      { id: 'closing', icon: 'archive', tone: 'bg-[#2F7F86]', title: t('set.closing'), sub: t('set.closingSub'), admin: true, body: <Retention /> },
      { id: 'backups', icon: 'backup', tone: 'bg-[#5B5EA6]', title: t('settings.backups'), sub: t('set.backupSub'), admin: true, body: <Logs /> },
      { id: 'data', icon: 'trash', tone: 'bg-error', title: t('settings.data'), sub: t('set.dataSub'), admin: true, body: <DataManagement /> },
      { id: 'about', icon: 'info', tone: 'bg-muted', title: t('dev.about'), sub: t('app.name'), body: <Section><DevCredit /></Section> },
    ] },
  ].map((g) => ({ ...g, rows: (g.rows as Row[]).filter((r) => isAdmin || !r.admin) })).filter((g) => g.rows.length);

  const open = section && groups.flatMap((g) => g.rows).find((r) => r.id === section && r.body);
  if (section && !open) return <Navigate to="/settings" replace />;
  if (open) return <div className="max-w-3xl" data-testid={`settings-page-${open.id}`}><PageHeader title={open.title} fallback="/settings" />{open.body}</div>;
  return (
    <div className="max-w-5xl">
      <PageHeader title={isAdmin ? t('nav.settings') : t('nav.account')} />
      <div className="items-start gap-x-5 lg:columns-2" data-testid="settings-list">
        {groups.map((g) => (
          <section key={g.title} className="mb-5 break-inside-avoid">
            <h2 className="mb-1.5 px-2 text-sm font-bold text-secondary">{g.title}</h2>
            <ul className="card divide-y divide-line overflow-hidden">
              {g.rows.map((r) => (
                <li key={r.id}>
                  <Link to={r.to ?? `/settings/${r.id}`} className="flex min-h-16 items-center gap-3 px-3 py-2.5 transition hover:bg-primary-soft/50 active:bg-primary-soft" data-testid={`set-${r.id}`}>
                    <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl text-white shadow-sm ${r.tone}`}><Icon name={r.icon} className="h-6 w-6" /></span>
                    <span className="min-w-0 flex-1 leading-snug"><b className="block">{r.title}</b>{r.sub && <span className="block truncate text-sm text-muted">{r.sub}</span>}</span>
                    <Icon name="expand" className="h-5 w-5 shrink-0 text-muted/70" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

/** Where saved reports go: one fixed folder (if the browser allows choosing one), else Downloads. */
function ReportFolder() {
  const { t } = useI18n();
  const { toast, errorText } = useUi();
  const [name, setName] = useState<string | null>(null);
  useEffect(() => { void folderName().then(setName); }, []);
  const choose = async () => {
    try { setName(await pickFolder()); toast(t('common.saved'), 'success'); }
    catch (e) { if ((e as DOMException).name !== 'AbortError') toast(errorText(e), 'error'); }
  };
  return (
    <Section>
      <p className="text-sm text-muted mb-3">{t('folder.help', { name: reportName() })}</p>
      {nativeBridge() ? <p className="rounded-xl bg-accent-soft p-3 text-sm font-semibold" data-testid="report-folder-app">📁 {t('folder.app')}</p> : folderSupported() ? (
        <div className="flex flex-wrap items-center gap-2" data-testid="report-folder">
          <span className="font-semibold flex-1 min-w-0 truncate">📁 {name ?? t('folder.none')}</span>
          <button className="btn-secondary !min-h-10" onClick={choose}>{name ? t('folder.change') : t('folder.choose')}</button>
          {name && <button className="btn-ghost !min-h-10" onClick={async () => { await forgetFolder(); setName(null); }}>{t('folder.reset')}</button>}
        </div>
      ) : <p className="rounded-xl bg-accent-soft p-3 text-sm font-semibold">{t('folder.unsupported')}</p>}
    </Section>
  );
}

function ChangePassword() {
  const { t } = useI18n();
  const { toast, errorText } = useUi();
  const { updateCsrf } = useAuth();
  const [f, setF] = useState({ current: '', next: '', again: '' });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (f.next !== f.again) return toast(t('settings.mismatch'), 'error');
    try {
      const r = await api<{ csrfToken: string }>('/auth/change-password', { method: 'POST', body: { currentPassword: f.current, newPassword: f.next } });
      updateCsrf(r.csrfToken); setF({ current: '', next: '', again: '' }); toast(t('settings.passwordChanged'), 'success');
    } catch (err) { toast(errorText(err), 'error'); }
  };
  return (
    <Section>
      <form onSubmit={submit} className="grid gap-x-3 sm:grid-cols-3">
        <Field label={t('settings.current')}><input className="input" type="password" autoComplete="current-password" value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} /></Field>
        <Field label={t('settings.new')} hint="8+"><input className="input" type="password" autoComplete="new-password" value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} /></Field>
        <Field label={t('settings.confirmNew')}><input className="input" type="password" autoComplete="new-password" value={f.again} onChange={(e) => setF({ ...f, again: e.target.value })} /></Field>
        <p className="mb-3 text-xs text-muted sm:col-span-3">ℹ️ {t('users.adminSees')}</p>
        <button className="btn-primary sm:col-span-3" disabled={!f.current || f.next.length < 8}>{t('common.save')}</button>
      </form>
    </Section>
  );
}

function HotelSettings() {
  const { t } = useI18n();
  const { toast, errorText } = useUi();
  const { data } = useApi<Settings>('/settings', undefined, { cache: true });
  const [s, setS] = useState<Settings>(DEFAULT_SETTINGS);
  useEffect(() => { if (data) setS(data); }, [data]);
  const save = async () => {
    const { printFont: _f, shifts: _t, shiftReport: _r, printLimit: _p, ...hotel } = s; // other sections save their own parts
    try { await api('/settings', { method: 'PUT', body: hotel }); toast(t('common.saved'), 'success'); } catch (e) { toast(errorText(e), 'error'); }
  };
  const text = (k: keyof Settings, label: string, max: number) => (
    <Field label={label}><input className="input" maxLength={max} value={String(s[k])} onChange={(e) => setS({ ...s, [k]: e.target.value })} /></Field>
  );
  return (
    <Section>
      <div className="grid gap-x-3 sm:grid-cols-2">
        {text('hotelName', t('settings.hotelName'), 60)}{text('phone', t('settings.phone'), 40)}
        {text('address', t('settings.address'), 160)}{text('gstin', t('settings.gstin'), 20)}
        {text('footer', t('settings.footer'), 120)}
        <Field label={t('settings.paper')}>
          <select className="input" value={s.paperWidth} onChange={(e) => setS({ ...s, paperWidth: Number(e.target.value) as 58 | 80 })}>
            <option value={58}>58 mm</option><option value={80}>80 mm</option>
          </select>
        </Field>
      </div>
      <button className="btn-primary w-full" disabled={!s.hotelName.trim()} onClick={save}>{t('common.save')}</button>
    </Section>
  );
}

/** Sample bill for the print-size preview (never saved). */
const SAMPLE: Order = {
  id: 'sample', billNo: 'S1-25', date: istToday(), time: '13:05:00', waiterId: '', waiterName: '', tableId: '', tableLabel: 'T4',
  status: 'confirmed', createdAt: '', priceCategory: 'ac', total: 340, payment: 'cash',
  items: [
    { menuItemId: 'a', name: 'Gujarati Thali - Full', type: 'fixed', isThali: true, quantity: 2, unitPrice: 150, amount: 300, description: '' },
    { menuItemId: 'b', name: 'Water Bottle (1L)', type: 'fixed', isThali: false, quantity: 2, unitPrice: 20, amount: 40, description: '' },
  ],
};
const SIZE_KEYS = ['name', 'order', 'items', 'total', 'payment'] as const;

/** Admin: printed text size for each part of the bill (− / +), with a live preview of the slip. */
function BillFont() {
  const { t } = useI18n();
  const { toast, errorText } = useUi();
  const { data, reload } = useApi<Settings>('/settings', undefined, { cache: true });
  const [f, setF] = useState<PrintFont>(DEFAULT_PRINT_FONT);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (data) setF(printFont(data)); }, [data]);
  const s = { ...DEFAULT_SETTINGS, ...data, printFont: f };
  const step = (k: keyof PrintFont, d: number) => setF({ ...f, [k]: Math.min(3, Math.max(1, f[k] + d)) as PrintSize });
  const save = async () => {
    setSaving(true);
    try { await api('/settings', { method: 'PUT', body: { printFont: f } }); toast(t('common.saved'), 'success'); void reload(true); }
    catch (e) { toast(errorText(e), 'error'); } finally { setSaving(false); }
  };
  return (
    <Section>
      <p className="text-sm text-muted mb-3">{t('font.help')}</p>
      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto] items-start">
        <div className="space-y-2" data-testid="bill-font">
          {SIZE_KEYS.map((k) => (
            <div key={k} className="flex items-center gap-2 rounded-xl border border-line bg-white px-3 py-2">
              <div className="flex-1 min-w-0">
                <div className="font-semibold">{t(`font.${k}`)}</div>
                <div className="text-xs text-muted">{t(`font.l${f[k]}`)}</div>
              </div>
              <button type="button" className="btn-ghost !min-h-11 !min-w-11 !px-0 text-xl" disabled={f[k] <= 1} onClick={() => step(k, -1)} aria-label={`${t(`font.${k}`)} −`} data-testid={`font-${k}-minus`}>−</button>
              <span className="w-6 text-center font-bold tabular-nums" data-testid={`font-${k}-value`}>{f[k]}</span>
              <button type="button" className="btn-ghost !min-h-11 !min-w-11 !px-0 text-xl" disabled={f[k] >= 3} onClick={() => step(k, 1)} aria-label={`${t(`font.${k}`)} +`} data-testid={`font-${k}-plus`}>+</button>
            </div>
          ))}
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button type="button" className="btn-ghost bg-white" onClick={() => setF(DEFAULT_PRINT_FONT)}>↺ {t('font.reset')}</button>
            <button type="button" className="btn-primary" disabled={saving} onClick={save} data-testid="font-save">💾 {t('common.save')}</button>
          </div>
        </div>
        <div>
          <div className="label text-center">👁️ {t('font.preview')}</div>
          <SlipPreview lines={receiptLines(SAMPLE, s, 'desk', 'ramesh', 1)} paperWidth={s.paperWidth} />
        </div>
      </div>
    </Section>
  );
}

function Retention() {
  const { t } = useI18n();
  const { toast, errorText } = useUi();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const r = await api<{ daysClosed?: number }>('/maintenance/rollup', { method: 'POST' });
      toast(t('settings.retentionDone', { n: r.daysClosed ?? 0 }), 'success');
    } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); }
  };
  return (
    <Section>
      <p className="text-sm text-muted mb-3">{t('settings.retentionHelp')}</p>
      <button className="btn-secondary" onClick={run} disabled={busy} data-testid="run-rollup">{busy ? t('loader.loading') : `▶ ${t('settings.runNow')}`}</button>
    </Section>
  );
}

function DataManagement() {
  const { t } = useI18n();
  const { toast, confirm, errorText } = useUi();
  const [date, setDate] = useState(addDays(istToday(), -1));
  const [monthSel, setMonthSel] = useState<'1' | '2' | '3' | 'custom'>('1');
  const [customMonth, setCustomMonth] = useState(addMonths(istToday().slice(0, 7), -1));
  /** Last N full months (not the current one), or one chosen month → { from, to } dates. */
  const monthRange = () => {
    const cur = istToday().slice(0, 7);
    const first = monthSel === 'custom' ? customMonth : addMonths(cur, -Number(monthSel));
    const last = monthSel === 'custom' ? customMonth : addMonths(cur, -1);
    return { from: `${first}-01`, to: addDays(`${addMonths(last, 1)}-01`, -1) };
  };
  const [busy, setBusy] = useState(false);

  const run = async (body: { mode: 'range' | 'olderThan'; from?: string; to?: string; days?: number }, backupRange: { from: string; to: string }) => {
    setBusy(true);
    try {
      const dry = await api<{ count: number; total: number; more: boolean }>('/orders/delete', { method: 'POST', body: { ...body, dryRun: true } });
      if (!dry.count) { toast(t('orders.none'), 'info'); return; }
      const backup = async () => {
        const r = await api<{ orders: Order[] }>('/orders', { query: { from: backupRange.from, to: backupRange.to } });
        download(new Blob([toJson(r.orders, backupRange.from, backupRange.to)], { type: 'application/json' }), reportFileName('Backup', backupRange.from, backupRange.to, 'json'));
      };
      const ok = await confirm({
        title: body.mode === 'range' ? (body.to && body.to !== body.from ? t('settings.deleteMonths') : t('settings.deleteDate')) : t('settings.deleteOlder'), danger: true, confirmText: t('common.delete'),
        message: <div className="space-y-3"><p className="font-semibold">{t('settings.affected', { n: dry.count, amount: inr(dry.total) })}</p>
          <button type="button" className="btn-ghost w-full" onClick={backup}>⬇️ {t('settings.backupFirst')}</button></div>,
      });
      if (!ok) return;
      const r = await api<{ count: number; backupPath: string }>('/orders/delete', { method: 'POST', body: { ...body, dryRun: false, confirm: 'DELETE' } });
      toast(t('settings.deleted', { n: r.count, path: r.backupPath }), 'success');
    } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); }
  };

  return (
    <Section>
      <div className="rounded-xl border border-line p-3 mb-3" data-testid="delete-by-month">
        <div className="font-semibold mb-2">{t('settings.deleteMonths')}</div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-2">
          {(['1', '2', '3', 'custom'] as const).map((k) => (
            <button key={k} type="button" aria-pressed={monthSel === k} onClick={() => setMonthSel(k)}
              className={`chip border justify-center !min-h-11 ${monthSel === k ? 'bg-ink text-white border-ink' : 'bg-white border-line'}`}>
              {k === 'custom' ? t('settings.customMonth') : t('settings.lastMonths', { n: k })}</button>
          ))}
        </div>
        {monthSel === 'custom' && <input type="month" className="input mb-2" max={addMonths(istToday().slice(0, 7), -1)} value={customMonth} onChange={(e) => setCustomMonth(e.target.value)} aria-label={t('settings.customMonth')} />}
        <p className="text-xs text-muted mb-2">{monthRange().from} → {monthRange().to}</p>
        <button className="btn-danger w-full" disabled={busy || (monthSel === 'custom' && !customMonth)}
          onClick={() => { const r = monthRange(); void run({ mode: 'range', ...r }, r); }} data-testid="delete-months-check">{t('settings.check')}</button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-line p-3">
          <div className="font-semibold mb-2">{t('settings.deleteDate')}</div>
          <input type="date" className="input mb-2" max={istToday()} value={date} onChange={(e) => setDate(e.target.value)} />
          <button className="btn-danger w-full" disabled={busy || !date} onClick={() => run({ mode: 'range', from: date }, { from: date, to: date })}>{t('settings.check')}</button>
        </div>
        <div className="rounded-xl border border-line p-3 flex flex-col">
          <div className="font-semibold mb-2">{t('settings.deleteOlder')}</div>
          <button className="btn-danger w-full mt-auto" disabled={busy} onClick={() => run({ mode: 'olderThan', days: 30 }, { from: addDays(istToday(), -400), to: addDays(istToday(), -31) })}>{t('settings.check')}</button>
        </div>
      </div>
    </Section>
  );
}

/** Server backups: JSON copies saved automatically before any deletion and before each monthly roll-up. */
function Logs() {
  const { t } = useI18n();
  const backups = useApi<{ name: string; size: number; created: string }[]>('/backups');
  const fetchBackup = async (name: string) => {
    const blob = await api<Blob>(`/backups/${encodeURIComponent(name)}`);
    download(blob instanceof Blob ? blob : new Blob([JSON.stringify(blob, null, 2)], { type: 'application/json' }), name);
  };
  const when = (s?: string) => (s ? new Date(s).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '');
  return (
    <Section>
      <div className="max-h-96 overflow-y-auto text-sm" lang="en">
        {backups.data?.length ? backups.data.map((b) => (
          <div key={b.name} className="flex items-center justify-between gap-2 border-t border-line py-2">
            <span className="min-w-0 break-all">{b.name}<span className="block text-muted">{when(b.created)} · {(b.size / 1024).toFixed(1)} KB</span></span>
            <button className="btn-ghost !min-h-10" onClick={() => fetchBackup(b.name)} aria-label="Download">⬇️</button>
          </div>)) : <p className="text-muted">{t('common.noData')}</p>}
      </div>
    </Section>
  );
}
