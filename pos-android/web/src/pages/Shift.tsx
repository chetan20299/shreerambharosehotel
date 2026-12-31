import { useEffect, useRef, useState, type ReactNode } from 'react';
import { nameOf } from '../utils/names';
import { useSearchParams } from 'react-router';
import { useI18n } from '../i18n';
import { useApi } from '../hooks';
import { Empty, Modal, PageHeader, SkeletonList, Spinner, useUi } from '../components/ui';
import { SlipPreview } from '../components/SlipPreview';
import { PrevShiftFirst, ShiftLockBar, useLocksApi } from '../components/ShiftLock';
import { DateStepper } from '../components/DateStepper';
import { ShiftPick } from '../components/ShiftPick';
import { ExpenseForm, ShiftExpenses } from '../components/ExpenseForm';
import { UserCounts } from '../components/UserCounts';
import { Amount } from '../components/Amount';
import { ShiftPayments } from '../components/ShiftPayments';
import { CashAdjust } from '../components/CashAdjust';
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
import { orderShift, reportName, reportShift, shiftLabel, shiftPos, type Shift } from '../utils/shift';
import { shiftCalc, shiftSetup, type ShiftRow } from '../utils/shiftReport';
import { bizNow, clockStarted, dayOpen, endIn, hotelNow, nextShift, openShift, sameShift, waiterShifts, type ShiftDay } from '../../../functions/src/orders';
import { useAuth } from '../auth/AuthContext';
import { api } from '../services/api';
import { dayClock, inr } from '../utils/format';
import { notePrint, printsLeft, printsUsed } from '../utils/printLimit';
import type { Order, Settings, ShiftReport } from '../types';

/** Date + time printed on the slip (India time). */
const stamp = (at = hotelNow()) => at.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/**
 * Shift closing: the rows the admin chose (halls, extras, online, cash, opening cash, expenses …) and the cash in hand.
 * Preview first (exactly what prints), then print on the Bluetooth printer, send on WhatsApp or save/share as PDF.
 */
export default function ShiftPage() {
  const { t } = useI18n();
  const { toast, confirm, errorText } = useUi();
  const { user } = useAuth(), role = user?.role, isAdmin = role === 'admin';
  const printer = usePrinter();
  const [sp] = useSearchParams();
  const [first] = useState(() => (sp.get('date') && sp.get('shift') ? { date: sp.get('date')!, shift: Number(sp.get('shift')) } : { date: bizNow().date, shift: bizNow().shift })); // the shift running now, else the next one
  const [date, setDate] = useState(first.date);
  const [shift, setShift] = useState<Shift>(first.shift);
  const { data: got, loading, error, reload } = useApi<ShiftReport>('/shift-report', { date, shift: String(shift) });
  const data = got?.date === date && got.shift === shift ? got : null; // never the report of the shift chosen before
  const settings = useApi<Settings>('/settings', undefined, { cache: true }).data ?? DEFAULT_SETTINGS;
  const [busy, setBusy] = useState('');
  const [done, setDone] = useState('');
  const rawbt = usePrintMode() === 'rawbt';
  const lock = data?.lock;
  // (a shift the admin opened again counts its prints from 0)
  const printId = `report_${date}_${shift}${lock?.reopenedAt ? `_${lock.reopenedAt}` : ''}`, left = printsLeft(settings, 'shift', role, printsUsed(printId, data?.waiterPrints)); // the admin's print limit; null = none
  // A waiter's report closes the shift: nothing is entered any more until the admin opens it again. (Known here at once, also offline.)
  const closed = !!lock?.on || (!isAdmin && printsUsed(printId, data?.waiterPrints) > 0);
  const { data: today, reload: reloadLocks } = useLocksApi(), locks = today?.locks;
  const { data: ready, reload: reloadReady } = useApi<{ prev: ShiftDay | null; open?: ShiftDay[] }>('/shift-ready', { open: '1' });
  useEffect(() => { void reloadLocks(true); void reloadReady(true); }, [lock?.on]); // eslint-disable-line react-hooks/exhaustive-deps -- closed or opened here (no read: it is watched)
  // Opened after this shift was already closed (before its end time): go on with the next one.
  const looked = useRef(!!sp.get('shift'));
  useEffect(() => {
    if (looked.current || !today) return;
    looked.current = true;
    const next = openShift(first, today.locks);
    if (next && next !== first.shift && date === first.date && shift === first.shift) setShift(next);
  }, [today]); // eslint-disable-line react-hooks/exhaustive-deps -- once, when the locks are known
  // A new shift starts when the one before is completed: at its time, or earlier with its first bill.
  const prev = ready?.prev && sameShift(nextShift(ready.prev.date, ready.prev.shift), { date, shift }) ? ready.prev : null;
  const started = isAdmin || clockStarted({ date, shift }) || !!data && data.summary.orderCount + data.summary.cancelledCount > 0;
  // Cash, expenses and payments: only the shift running now or the one that just ended (the admin: also an earlier one of this day).
  // Earlier days show only their report: their entries are already in the day's totals.
  const last = reportShift(), mine = waiterShifts(locks).some((s) => sameShift(s, { date, shift })) || (isAdmin && date === last.date && shiftPos(shift) <= shiftPos(last.shift));
  const open = (!!error || !!data) && (isAdmin || !closed) && mine && started && !prev; // (offline there is no report, cash and expenses can still be entered)
  // A shift of today that has not started: its cash cards are shown, waiters enter the cash when it starts.
  const now = bizNow(), coming = !!data && !closed && !open && date === now.date && shiftPos(shift) >= shiftPos(now.shift);
  /** The report as it is given now: its time is the shift end (an admin's reprint keeps the end). */
  const closing = (at: Date): ShiftReport => ({ ...data!, endAt: (isAdmin && data!.endAt) || endIn([...(data!.endAt ? [{ at: data!.endAt, by: '' }] : []), { at: at.toISOString(), by: '' }], date, shift, data!.nextStart) });
  const slip = (at = hotelNow(), printing = false) => (data ? shiftLines(printing ? closing(at) : data, settings, stamp(at), nameOf(user?.id, user?.displayName)) : []);
  const lines = slip();
  const calc = data && shiftCalc(data, shiftSetup(settings));
  const after = nextShift(date, shift);
  const empty = !data || (data.summary.orderCount === 0 && data.summary.cancelledCount === 0);

  const [printErr, setPrintErr] = useState<unknown>(null); // app: failed print → steps to fix + Retry
  /** Before a waiter gives the report the first time: what is still open, and that it closes the shift. */
  const mayGive = async () => {
    if (left === 0) { toast(t('limit.shiftOver'), 'error'); return false; }
    if (isAdmin || closed || !data) return true;
    const bills = await api<{ orders: Order[] }>('/orders', { query: { from: date, to: date, open: '1' } }).then((r) => r.orders.filter((o) => orderShift(o) === shift).length).catch(() => 0);
    const unpaid = data.summary.unpaidAmount ?? 0;
    return confirm({ title: t('lock.askTitle'), confirmText: `🔒 ${t('common.confirm')}`, message: <div className="space-y-2" data-testid="close-ask">
      {bills > 0 && <p className="rounded-xl bg-error/10 px-3 py-2 font-semibold text-error" data-testid="ask-unprinted">⚠️ {t('lock.unprinted', { n: bills })}</p>}
      {mine && data.nextOpening == null && <p className="rounded-xl bg-warning/15 px-3 py-2 font-semibold" data-testid="ask-closing">⚠️ {t('cash.closing')}: {t('cash.notSet')}</p>}
      {unpaid > 0 && <p className="rounded-xl bg-warning/15 px-3 py-2 font-semibold">⚠️ {t('shift.unpaid', { amount: inr(unpaid) })}</p>}
      <p>{t('lock.askHelp')}</p></div> });
  };
  /** Noted for the admin: when the report was printed or sent, and by whom (sent later if offline). A waiter's report counts and closes the shift. */
  const note = (at: Date, kind?: 'pdf' | 'whatsapp') => {
    if (isAdmin && kind) return;
    if (!isAdmin) notePrint(printId, data?.waiterPrints);
    void api('/shift-report/printed', { method: 'POST', body: { date, shift, at: at.toISOString(), kind } }).then(() => reload(true)).catch(() => undefined);
  };
  const print = async () => {
    if (!(await mayGive())) return;
    setBusy('print'); setPrintErr(null);
    const at = hotelNow();
    try {
      if (printMode() === 'rawbt') printRawBT(slip(at, true)); // RawBT prints it (built-in or chosen printer)
      else {
        if (printer.status !== 'connected' && !(await restorePrinter())) throw new PrinterError('notConnected');
        await printLines(slip(at, true));
      }
      note(at);
      setBusy(''); setDone(t('shift.printed')); await pause(1100); setDone('');
    } catch (e) {
      if (nativeBridge() && e instanceof PrinterError) setPrintErr(e);
      toast(e instanceof PrinterError ? t(printerErrorKey(e)) : errorText(e), 'error');
    } finally { setBusy(''); }
  };
  const [preview, setPreview] = useState<ReportModel | null>(null);
  // PDF = A4 report (same style as Export Reports); the thermal slip on screen is only for the printer.
  const pdf = (at: Date) => reportPdf(shiftReportModel(isAdmin ? data! : closing(at), settings));
  const whatsapp = async () => {
    if (!(await mayGive())) return;
    const at = hotelNow();
    whatsappText('```\n' + linesText(slip(at, !isAdmin)) + '\n```'); note(at, 'whatsapp');
  };
  const share = async () => {
    if (!(await mayGive())) return;
    const at = hotelNow();
    setBusy('share');
    try {
      const r = await shareOrDownload(await pdf(at), reportName(shift), `${HOTEL} - ${shiftLabel(shift)} ${date}`);
      if (r !== 'cancelled') note(at, 'pdf');
      if (r !== 'cancelled') toast(r === 'shared' ? t('bill.shared') : t('bill.downloaded'), 'success');
    } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(''); }
  };
  const save = async () => {
    if (!(await mayGive())) return;
    const at = hotelNow();
    setBusy('save');
    try {
      const name = reportName(shift);
      const r = await saveReport(await pdf(at), name);
      note(at, 'pdf');
      toast(r === 'saved' ? t('reports.savedFolder', { name }) : t('reports.savedDownloads', { name }), 'success');
    } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(''); }
  };

  return (
    <div className="space-y-4">
      <PageHeader title={t('shift.title')} />
      <div className="card p-3 grid gap-3 lg:grid-cols-2 items-start">
        <DateStepper label={t('common.date')} value={date} onChange={setDate} testId="shift-date" />
        <ShiftPick value={shift} onChange={setShift} also={[shift, ...(data?.dayShifts ?? [])]} />
      </div>

      {(ready?.open ?? []).map((s) => <PrevShiftFirst key={`${s.date}-${s.shift}`} prev={s} onGo={sameShift(s, { date, shift }) ? undefined : () => { setDate(s.date); setShift(s.shift); }} />)}
      {data && (closed && !lock?.on ? <p className="rounded-2xl border-2 border-warning bg-warning/15 p-3 font-semibold" role="status" data-testid="shift-locked">🔒 {t('lock.closed')}</p>
        : <ShiftLockBar date={date} shift={shift} lock={lock} canClose={isAdmin && mine} canOpen={isAdmin && dayOpen(date)} onChange={() => void reload(true)} />)}

      {/* Side by side: opening cash (added to the cash in hand) and closing cash = what stays for the next shift (taken off) */}
      {(open || coming) && <div className="grid grid-cols-2 gap-2 sm:gap-3">
        <OpeningCashCard key={`${date}-${shift}`} date={date} shift={shift} keep={!isAdmin} locked={coming && !isAdmin} onSaved={() => void reload(true)} />
        <OpeningCashCard key={`n-${date}-${shift}`} date={after.date} shift={after.shift} closing keep={!isAdmin} locked={coming && !isAdmin} testId="next-cash" onSaved={() => void reload(true)} />
      </div>}

      {coming && !isAdmin && !prev && <p className="text-sm text-muted" data-testid="cash-later">⏰ {t('cash.later')}</p>}

      {/* This shift's expenses (they come off the cash in hand) */}
      {open && <ExpenseForm key={`e-${date}-${shift}`} fixed={{ date, shift }} onSaved={() => void reload(true)} />}
      {open && <ShiftExpenses key={`x-${date}-${shift}-${data?.expensesTotal}`} date={date} shift={shift} onChange={() => void reload(true)} />}

      {/* Closing: which bills were paid online / in cash; the report is below */}
      {open && <ShiftPayments key={`p-${date}-${shift}`} date={date} shift={shift} onSaved={() => void reload(true)} />}

      {loading && !data ? <SkeletonList rows={3} /> : error ? <Empty text={errorText(error)} onRetry={() => reload()} /> : data && (
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] items-start">
          <div className="space-y-3 order-2 md:order-1">
            <div className="grid grid-cols-2 gap-2" data-testid="shift-times-real">
              {([['shift.startAt', data.startAt, '🟢'], ['shift.endAt', data.endAt, '🔴']] as const).map(([k, at, icon]) => <div key={k} className="card p-3"><div className="text-sm text-muted"><span aria-hidden>{icon}</span> {t(k)}</div>
                <div className="font-bold tabular-nums" data-testid={k.replace('.', '-')}>{at ? dayClock(at) : <span className="text-sm font-semibold text-muted">{t(k === 'shift.endAt' ? 'shift.notPrinted' : data.summary.orderCount ? 'shift.startUnknown' : 'shift.noOrderYet')}</span>}</div></div>)}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="card p-3"><div className="text-sm text-muted">{t('dash.thalis')}</div><div className="text-2xl font-bold tabular-nums">{data.summary.thaliCount}</div></div>
              <div className="card p-3"><div className="text-sm text-muted">{t('reports.collection')}</div><div className="font-bold text-primary"><Amount n={data.summary.totalAmount} /></div></div>
              <div className="card p-3"><div className="text-sm text-muted">💵 {t('pay.cash')}</div><div className="font-bold text-success"><Amount n={data.summary.cashAmount ?? 0} /></div></div>
              <div className="card p-3"><div className="text-sm text-muted">📱 {t('pay.online')}</div><div className="font-bold text-secondary"><Amount n={data.summary.onlineAmount ?? 0} /></div></div>
            </div>
            {(data.summary.unpaidAmount ?? 0) > 0 && <p className="rounded-xl bg-warning/15 px-3 py-2 text-sm font-semibold">⚠️ {t('shift.unpaid', { amount: inr(data.summary.unpaidAmount ?? 0) })}</p>}
            {calc && <CashTable calc={calc} summary={data.summary}><CashAdjust disabled={!isAdmin && !open} key={`a-${date}-${shift}`} date={date} shift={shift} counted={calc.counted} adjust={calc.adjust} onSaved={() => void reload(true)} /></CashTable>}
            {isAdmin && !empty && <UserCounts summary={data.summary} />}
            {left !== null && <p className={`rounded-xl px-3 py-2 text-sm font-semibold ${left ? 'bg-secondary-soft' : 'bg-warning/15'}`} role="status" data-testid="shift-print-left">{left ? `🖨️ ${t('limit.left', { n: left })}` : `🔒 ${t('limit.shiftOver')}`}</p>}
            {isAdmin && (
              <div className="card p-3 text-sm" data-testid="shift-prints">
                <div className="font-semibold">🖨️ {t('shift.printLog')}</div>
                {data.prints?.length ? <ul className="mt-1 space-y-0.5 tabular-nums">{[...data.prints].reverse().slice(0, 10).map((p, i) => <li key={i} className="text-muted">{p.kind === 'pdf' ? '📤 PDF · ' : p.kind === 'whatsapp' ? '💬 WhatsApp · ' : ''}<b className="text-ink">{stamp(new Date(p.at))}</b> · {p.by}</li>)}</ul>
                  : <p className="text-muted">{t('shift.notPrinted')}</p>}
              </div>
            )}
            {!rawbt && printer.status !== 'connected' && printer.status !== 'unsupported' && <PrinterStatus variant="card" />}
            <button className="btn-primary w-full !min-h-14 text-lg" disabled={!!busy || empty || left === 0 || (!rawbt && printer.status === 'unsupported')} onClick={print} data-testid="shift-print">
              {busy === 'print' ? <Spinner /> : '🖨️'} {t('shift.print')}</button>
            {printErr !== null && <PrinterHelp error={printErr} onRetry={print} retrying={busy === 'print'} />}
            <div className="grid grid-cols-2 gap-2">
              <button className="btn-secondary !min-h-12" disabled={!!busy || empty} onClick={() => setPreview(shiftReportModel(data, settings))} data-testid="shift-preview">👁️ {t('shift.previewPdf')}</button>
              <button className="btn border !min-h-12 bg-[#25D366] text-white border-[#25D366]" disabled={!!busy || empty || left === 0} onClick={whatsapp} data-testid="shift-whatsapp">💬 WhatsApp</button>
              <button className="btn-ghost bg-white !min-h-12" disabled={!!busy || empty || left === 0} onClick={share} data-testid="shift-share">{busy === 'share' ? <Spinner /> : '📤'} {t('reports.sharePdf')}</button>
              <button className="btn-ghost bg-white !min-h-12" disabled={!!busy || empty || left === 0} onClick={save} data-testid="shift-save">{busy === 'save' ? <Spinner /> : '⬇️'} {t('reports.savePdf')}</button>
            </div>
            <p className="text-xs text-muted">{t('shift.whatsappHelp')}</p>
            {empty && <p className="text-sm text-muted">{t('shift.empty')}</p>}
          </div>
          <div className="order-1 md:order-2"><SlipPreview lines={lines} paperWidth={settings.paperWidth} /></div>
        </div>
      )}
      <Modal open={!!preview} onClose={() => setPreview(null)} title={`👁️ ${t('shift.previewPdf')}`}
        footer={<><button className="btn-ghost" disabled={!!busy || left === 0} onClick={share}>📤 {t('reports.sharePdf')}</button>
          <button className="btn-primary" disabled={!!busy || left === 0} onClick={save} data-testid="shift-preview-save">⬇️ {t('reports.savePdf')}</button></>}>
        {preview && <ReportPreview m={preview} />}
      </Modal>
      <ActionOverlay kind={done ? 'done' : busy === 'print' ? 'printing' : null} label={done || t('anim.printing')} />
    </div>
  );
}

/** The same rows and sums as on the slip, in the chosen language. */
function CashTable({ calc, summary, children }: { calc: ReturnType<typeof shiftCalc>; summary: ShiftReport['summary']; /** The round-off button. */ children?: ReactNode }) {
  const { t } = useI18n();
  const row = (x: ShiftRow) => (
    <div key={x.key} className="flex items-baseline justify-between gap-3 py-1.5" data-testid={`cash-row-${x.key}`}>
      <span className="min-w-0"><b aria-hidden className={`mr-1.5 inline-block w-3 text-center ${x.op === '-' ? 'text-error' : 'text-success'}`}>{x.op === '-' ? '−' : x.op}</b>{t(`srow.${x.key}`)}{x.thalis !== undefined && <span className="text-muted"> · 🍽️ {x.thalis}</span>}{x.bills !== undefined && <span className="text-muted"> · 🧾 {x.bills}</span>}</span>
      <b className="shrink-0 tabular-nums">{x.notSet ? <span className="font-semibold text-warning">{t('cash.notSet')}</span> : inr(x.amount)}</b>
    </div>
  );
  return (
    <section className="card p-4 text-sm sm:text-base" data-testid="cash-table">
      <h2 className="mb-1 font-bold">🗄️ {t('shift.cashTitle')}</h2>
      {[[t('dash.orders'), summary.orderCount], [t('shift.totalThalis'), summary.thaliCount]].map(([l, v]) => (
        <div key={l} className="flex justify-between gap-3 py-1 font-bold"><span>{l}</span><span className="tabular-nums">{v}</span></div>))}
      {calc.groups.slice(0, 5).map((g, i) => (g.length > 0 || i === 3) && <div key={i} className={i === 4 ? '' : 'border-t-2 border-dashed border-ink/30'}>{g.map(row)}
        {i === 3 && <div className="flex justify-between gap-3 border-y border-ink/30 py-1.5 font-bold"><span>{t('shift.sum')}</span><span className="tabular-nums" data-testid="cash-sum">{inr(calc.sum)}</span></div>}</div>)}
      {calc.adjust !== 0 && <div className="border-t-2 border-dashed border-ink/30">
        <div className="flex justify-between gap-3 py-1.5"><span className="ml-[1.125rem]">{t('adjust.before')}</span><b className="shrink-0 tabular-nums" data-testid="cash-counted">{inr(calc.counted)}</b></div>
        <div className="flex justify-between gap-3 py-1.5" data-testid="cash-row-adjust"><span><b aria-hidden className={`mr-1.5 inline-block w-3 text-center ${calc.adjust < 0 ? 'text-error' : 'text-success'}`}>{calc.adjust < 0 ? '−' : '+'}</b>{t('adjust.title')}</span><b className="shrink-0 tabular-nums">{inr(Math.abs(calc.adjust))}</b></div>
      </div>}
      <div className="mt-1 flex justify-between gap-3 rounded-xl bg-primary px-3 py-2 text-lg font-bold text-white"><span>{t('shift.cashInHand')}</span><span className="tabular-nums" data-testid="cash-final">{inr(calc.final)}</span></div>
      {children}
      {calc.groups[5]!.length > 0 && <div className="mt-2 rounded-xl bg-bg px-3 py-1" data-testid="cash-info"><div className="pt-1 text-xs font-semibold text-muted">{t('shift.notInCash')}</div>{calc.groups[5]!.map(row)}</div>}
      {calc.splitMissing && <p className="mt-1 text-xs font-semibold text-warning" role="status" data-testid="split-missing">⚠️ {t('shift.splitMissing')}</p>}
    </section>
  );
}
