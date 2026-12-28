import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useAuth } from '../auth/AuthContext';
import { useI18n } from '../i18n';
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
import { reportName, shiftHours } from '../utils/shift';
import { checkShiftTimes, DEFAULT_SHIFT_TIMES, setShiftTimes, type ShiftTimes } from '../../../functions/src/orders';
import { addDays, addMonths, inr, istToday } from '../utils/format';
import { SlipPreview } from '../components/SlipPreview';
import { DevCredit } from '../components/DevCredit';
import { DEFAULT_PRINT_FONT, printFont, receiptLines } from '../printing/receipt';
import type { Order, PrintFont, PrintSize, Settings } from '../types';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="card p-4"><h2 className="text-lg font-bold mb-3">{title}</h2>{children}</section>;
}

export function SettingsPage() {
  const { user } = useAuth();
  const { t } = useI18n();
  const isAdmin = user?.role === 'admin';
  const app = !!nativeBridge(); // inside the Android app
  return (
    <div className="space-y-4 max-w-3xl">
      <PageHeader title={isAdmin ? t('nav.settings') : t('nav.account')} />
      <Section title={t('lang.label')}><LanguagePicker /></Section>
      {app && <Section title={`⚙️ ${t('appSetup.title')}`}><AppSetup /></Section>}
      <Section title={t(app ? 'printer.titleApp' : 'printer.title')}><PrinterStatus variant="card" /><p className="text-sm text-muted mt-2">{t(app ? 'printer.tipsApp' : 'printer.tips')}</p></Section>
      <Section title={t('station.title')}><PrintStationCard /></Section>
      <ReportFolder />
      <Section title={t('update.title')}>{app ? <ApkUpdateCard /> : <AppUpdateCard />}</Section>
      <ChangePassword />
      {isAdmin && <><HotelSettings /><ShiftTimesCard /><Section title={`🧾 ${t('srow.title')}`}><ShiftReportSetup /></Section><BillFont /><Retention /><DataManagement /><Logs /></>}
      <Section title={t('dev.about')}><DevCredit /></Section>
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
    <Section title={t('folder.title')}>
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
    <Section title={t('settings.password')}>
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
    const { printFont: _f, shiftTimes: _t, shiftReport: _r, ...hotel } = s; // other sections save their own parts
    try { await api('/settings', { method: 'PUT', body: hotel }); toast(t('common.saved'), 'success'); } catch (e) { toast(errorText(e), 'error'); }
  };
  const text = (k: keyof Settings, label: string, max: number) => (
    <Field label={label}><input className="input" maxLength={max} value={String(s[k])} onChange={(e) => setS({ ...s, [k]: e.target.value })} /></Field>
  );
  return (
    <Section title={t('settings.hotel')}>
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

/** Admin: start / end of Shift 1 and Shift 2. Shift 2 may end after midnight (still counted in that day). */
function ShiftTimesCard() {
  const { t } = useI18n();
  const { toast, errorText } = useUi();
  const { data, reload } = useApi<Settings>('/settings', undefined, { cache: true });
  const [v, setV] = useState<ShiftTimes>(DEFAULT_SHIFT_TIMES);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (data) setV(checkShiftTimes(data.shiftTimes) ?? DEFAULT_SHIFT_TIMES); }, [data]);
  const ok = checkShiftTimes(v);
  const set = (s: 's1' | 's2', i: 0 | 1, x: string) => setV({ ...v, [s]: (i ? [v[s][0], x] : [x, v[s][1]]) as [string, string] });
  const save = async () => {
    setSaving(true);
    try { await api('/settings', { method: 'PUT', body: { shiftTimes: v } }); setShiftTimes(v); toast(t('common.saved'), 'success'); void reload(true); }
    catch (e) { toast(errorText(e), 'error'); } finally { setSaving(false); }
  };
  return (
    <Section title={`⏰ ${t('shift.times')}`}>
      <p className="text-sm text-muted mb-3">{t('shift.timesHelp')}</p>
      <div className="grid gap-3 sm:grid-cols-2" data-testid="shift-times">
        {(['s1', 's2'] as const).map((s, n) => (
          <div key={s} className="rounded-xl border border-line bg-white p-3">
            <div className="font-bold mb-2">{n ? '🌙' : '☀️'} {t('shift.name', { n: n + 1 })}</div>
            <div className="grid grid-cols-2 gap-2">
              <Field label={t('shift.start')}><input type="time" className="input" value={v[s][0]} onChange={(e) => set(s, 0, e.target.value)} data-testid={`${s}-start`} /></Field>
              <Field label={s === 's2' && v.s2[1] <= v.s2[0] ? `${t('shift.end')} (${t('shift.nextDay')})` : t('shift.end')}>
                <input type="time" className="input" value={v[s][1]} onChange={(e) => set(s, 1, e.target.value)} data-testid={`${s}-end`} /></Field>
            </div>
            {ok && <div className="text-xs text-muted tabular-nums">{shiftHours((n + 1) as 1 | 2, ok)}</div>}
          </div>
        ))}
      </div>
      {!ok && <p className="text-sm text-error mt-2" data-testid="shift-times-error">{t('shift.timesBad')}</p>}
      <button className="btn-primary w-full mt-3" disabled={!ok || saving} onClick={save} data-testid="shift-times-save">{t('shift.timesSave')}</button>
    </Section>
  );
}

/** Sample bill for the print-size preview (never saved). */
const SAMPLE: Order = {
  id: 'sample', billNo: '125', date: istToday(), time: '13:05:00', waiterId: '', waiterName: '', tableId: '', tableLabel: 'T4',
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
    <Section title={`🖨️ ${t('font.title')}`}>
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
          <SlipPreview lines={receiptLines(SAMPLE, s, 'desk', 1)} paperWidth={s.paperWidth} />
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
    <Section title={t('settings.retention')}>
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
    <Section title={t('settings.data')}>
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
    <Section title={t('settings.backups')}>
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
