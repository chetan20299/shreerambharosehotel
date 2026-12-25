import { useState } from 'react';
import { useI18n } from '../i18n';
import { useApi } from '../hooks';
import { Empty, Modal, PageHeader, SkeletonList, Spinner, useUi } from '../components/ui';
import { SlipPreview } from '../components/SlipPreview';
import { DateStepper } from '../components/DateStepper';
import { ShiftPayments } from '../components/ShiftPayments';
import { OpeningCashCard } from '../components/OpeningCash';
import { PrinterHelp, PrinterStatus, printerErrorKey } from '../components/PrinterStatus';
import { nativeBridge } from '../printing/native';
import { DEFAULT_SETTINGS } from '../components/BillView';
import { ActionOverlay, pause } from '../components/ActionOverlay';
import { printLines, PrinterError, restorePrinter, usePrinter } from '../printing/printer';
import { printMode, printRawBT, usePrintMode } from '../printing/rawbt';
import { linesText, shiftLines } from '../printing/receipt';
import { reportPdf, shareOrDownload, shiftReportModel, whatsappText, HOTEL, type ReportModel } from '../exports';
import { ReportPreview } from '../components/ReportPreview';
import { saveReport } from '../utils/saveFolder';
import { currentShift, reportName, shiftHours, type Shift } from '../utils/shift';
import { inr, istToday } from '../utils/format';
import type { Settings, ShiftReport } from '../types';

/**
 * Shift closing: total thalis, AC + Non-AC, cash + online, guest, discount and cash in counter for one shift.
 * Preview first (exactly what prints), then print on the Bluetooth printer, send on WhatsApp or save/share as PDF.
 */
export default function ShiftPage() {
  const { t } = useI18n();
  const { toast, errorText } = useUi();
  const printer = usePrinter();
  const [date, setDate] = useState(istToday());
  const [shift, setShift] = useState<Shift>(currentShift());
  const { data, loading, error, reload } = useApi<ShiftReport>('/shift-report', { date, shift: String(shift) });
  const settings = useApi<Settings>('/settings', undefined, { cache: true }).data ?? DEFAULT_SETTINGS;
  const [busy, setBusy] = useState('');
  const [done, setDone] = useState('');
  const rawbt = usePrintMode() === 'rawbt';
  const printedAt = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const lines = data ? shiftLines(data, settings, printedAt) : [];
  const empty = !data || (data.summary.orderCount === 0 && data.summary.cancelledCount === 0);

  const [printErr, setPrintErr] = useState<unknown>(null); // app: failed print → steps to fix + Retry
  const print = async () => {
    setBusy('print'); setPrintErr(null);
    try {
      if (printMode() === 'rawbt') printRawBT(lines); // RawBT prints it (built-in or chosen printer)
      else {
        if (printer.status !== 'connected' && !(await restorePrinter())) throw new PrinterError('notConnected');
        await printLines(lines);
      }
      setBusy(''); setDone(t('shift.printed')); await pause(1100); setDone('');
    } catch (e) {
      if (nativeBridge() && e instanceof PrinterError) setPrintErr(e);
      toast(e instanceof PrinterError ? t(printerErrorKey(e)) : errorText(e), 'error');
    } finally { setBusy(''); }
  };
  const [preview, setPreview] = useState<ReportModel | null>(null);
  // PDF = A4 report (same style as Export Reports); the thermal slip on screen is only for the printer.
  const pdf = () => reportPdf(preview ?? shiftReportModel(data!));
  const share = async () => {
    setBusy('share');
    try {
      const r = await shareOrDownload(await pdf(), reportName(shift), `${HOTEL} - Shift ${shift} ${date}`);
      if (r !== 'cancelled') toast(r === 'shared' ? t('bill.shared') : t('bill.downloaded'), 'success');
    } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(''); }
  };
  const save = async () => {
    setBusy('save');
    try {
      const name = reportName(shift);
      const r = await saveReport(await pdf(), name);
      toast(r === 'saved' ? t('reports.savedFolder', { name }) : t('reports.savedDownloads', { name }), 'success');
    } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(''); }
  };

  return (
    <div className="space-y-4">
      <PageHeader title={t('shift.title')} />
      <div className="card p-3 grid gap-3 lg:grid-cols-2 items-start">
        <DateStepper label={t('common.date')} value={date} onChange={setDate} testId="shift-date" />
        <div><span className="label">{t('shift.which')}</span>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('shift.which')}>
            {([1, 2] as const).map((n) => (
              <button key={n} type="button" role="radio" aria-checked={shift === n} onClick={() => setShift(n)} data-testid={`shift-${n}`}
                className={`btn border !min-h-12 flex-col !gap-0 ${shift === n ? 'bg-ink text-white border-ink' : 'bg-white border-line text-ink'}`}>
                <span>{n === 1 ? '☀️' : '🌙'} {t('shift.name', { n })}</span><span className="text-xs font-normal opacity-80">{shiftHours(n)}</span></button>
            ))}
          </div>
        </div>
      </div>

      {/* Opening cash of this shift (kept at the counter for change) — counted in Cash in counter below */}
      <OpeningCashCard key={`${date}-${shift}`} date={date} shift={shift} onSaved={() => void reload(true)} />

      {/* Closing step 1: mark the Online bills (rest = Cash); step 2: the report below */}
      <ShiftPayments date={date} shift={shift} onSaved={() => void reload(true)} />

      {loading && !data ? <SkeletonList rows={3} /> : error ? <Empty text={errorText(error)} onRetry={() => reload()} /> : data && (
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] items-start">
          <div className="space-y-3 order-2 md:order-1">
            <div className="grid grid-cols-2 gap-2">
              <div className="card p-3"><div className="text-sm text-muted">{t('dash.thalis')}</div><div className="text-2xl font-bold tabular-nums">{data.summary.thaliCount}</div></div>
              <div className="card p-3"><div className="text-sm text-muted">{t('reports.collection')}</div><div className="text-2xl font-bold tabular-nums text-primary">{inr(data.summary.totalAmount)}</div></div>
              <div className="card p-3"><div className="text-sm text-muted">💵 {t('pay.cash')}</div><div className="text-xl font-bold tabular-nums text-success">{inr(data.summary.cashAmount ?? 0)}</div></div>
              <div className="card p-3"><div className="text-sm text-muted">📱 {t('pay.online')}</div><div className="text-xl font-bold tabular-nums text-secondary">{inr(data.summary.onlineAmount ?? 0)}</div></div>
            </div>
            {(data.summary.unpaidAmount ?? 0) > 0 && <p className="rounded-xl bg-warning/15 px-3 py-2 text-sm font-semibold">⚠️ {t('shift.unpaid', { amount: inr(data.summary.unpaidAmount ?? 0) })}</p>}
            {data.expensesTotal == null && <p className="text-xs text-muted">{t('shift.noExpenses')}</p>}
            {!rawbt && printer.status !== 'connected' && printer.status !== 'unsupported' && <PrinterStatus variant="card" />}
            <button className="btn-primary w-full !min-h-14 text-lg" disabled={!!busy || empty || (!rawbt && printer.status === 'unsupported')} onClick={print} data-testid="shift-print">
              {busy === 'print' ? <Spinner /> : '🖨️'} {t('shift.print')}</button>
            {printErr !== null && <PrinterHelp error={printErr} onRetry={print} retrying={busy === 'print'} />}
            <div className="grid grid-cols-2 gap-2">
              <button className="btn-secondary !min-h-12" disabled={!!busy || empty} onClick={() => setPreview(shiftReportModel(data))} data-testid="shift-preview">👁️ {t('shift.previewPdf')}</button>
              <button className="btn border !min-h-12 bg-[#25D366] text-white border-[#25D366]" disabled={!!busy || empty} onClick={() => whatsappText('```\n' + linesText(lines) + '\n```')} data-testid="shift-whatsapp">💬 WhatsApp</button>
              <button className="btn-ghost bg-white !min-h-12" disabled={!!busy || empty} onClick={share}>{busy === 'share' ? <Spinner /> : '📤'} {t('reports.sharePdf')}</button>
              <button className="btn-ghost bg-white !min-h-12" disabled={!!busy || empty} onClick={save} data-testid="shift-save">{busy === 'save' ? <Spinner /> : '⬇️'} {t('reports.savePdf')}</button>
            </div>
            <p className="text-xs text-muted">{t('shift.whatsappHelp')}</p>
            {empty && <p className="text-sm text-muted">{t('shift.empty')}</p>}
          </div>
          <div className="order-1 md:order-2"><SlipPreview lines={lines} paperWidth={settings.paperWidth} /></div>
        </div>
      )}
      <Modal open={!!preview} onClose={() => setPreview(null)} title={`👁️ ${t('shift.previewPdf')}`}
        footer={<><button className="btn-ghost" disabled={!!busy} onClick={share}>📤 {t('reports.sharePdf')}</button>
          <button className="btn-primary" disabled={!!busy} onClick={save} data-testid="shift-preview-save">⬇️ {t('reports.savePdf')}</button></>}>
        {preview && <ReportPreview m={preview} />}
      </Modal>
      <ActionOverlay kind={done ? 'done' : busy === 'print' ? 'printing' : null} label={done || t('anim.printing')} />
    </div>
  );
}
