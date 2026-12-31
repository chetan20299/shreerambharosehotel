import { useState, type ReactNode } from 'react';
import { nameOf } from '../utils/names';
import { createPortal } from 'react-dom';
import { useI18n } from '../i18n';
import { useApi } from '../hooks';
import { api } from '../services/api';
import { Spinner, useUi } from './ui';
import { ActionOverlay, pause } from './ActionOverlay';
import { PrinterHelp, printerErrorKey } from './PrinterStatus';
import { nativeBridge } from '../printing/native';
import { SlipPreview } from './SlipPreview';
import { connectPrinter, printBluetooth, PrinterError, restorePrinter, usePrinter } from '../printing/printer';
import { printMode, printRawBT } from '../printing/rawbt';
import { PROVISIONAL, printable, receiptLines, type Copy } from '../printing/receipt';
import { markPendingPrinted } from '../services/offlineQueue';
import { billPdf, shareOrDownload } from '../exports';
import { orderShift } from '../utils/shift';
import { billUsed, notePrint, printsLeft } from '../utils/printLimit';
import { hotelNow } from '../../../functions/src/orders';
import { useAuth } from '../auth/AuthContext';
import type { BillPrint, Order, Settings } from '../types';

export const DEFAULT_SETTINGS: Settings = { hotelName: 'Shree Ram Bharose Hindu Hotel', address: '', phone: '', gstin: '', footer: 'Thank you! Please visit again.', paperWidth: 58 };

/**
 * Bill preview (exactly what the printer gets) + Print, Customer copy and Share.
 * "Print" gives the desk copy (staff take payment at the desk). "Customer copy" prints another copy only when the
 * customer asks for one. Every print is counted and numbered on the slip.
 */
export function BillView({ order, onPrinted, onReload, viewOnly = false }: { order: Order; /** Completed shift (waiter): no print, no share. */ viewOnly?: boolean; /** What a print or share changed on the bill. */ onPrinted?: (patch: Partial<Order>) => void; /** Reads the bill again (the admin may have allowed one more print). */ onReload?: () => void }) {
  const { t } = useI18n();
  const { toast, confirm, errorText } = useUi();
  const printer = usePrinter();
  const { data } = useApi<Settings>('/settings', undefined, { cache: true });
  const s = data ?? DEFAULT_SETTINGS;
  const [busy, setBusy] = useState<string | null>(null);
  const [printedMsg, setPrintedMsg] = useState('');
  // Result of the last print attempt, shown above the buttons and as a stamp on the bill preview.
  const [result, setResult] = useState<{ kind: 'printed' | 'station' | 'failed'; at: string; text: string; error?: unknown; copy?: Copy } | null>(null);
  const [needConnect, setNeedConnect] = useState<Copy | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState('');
  const nowHHMM = () => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(hotelNow());
  const { user } = useAuth(), isAdmin = user?.role === 'admin', me = user?.id ?? '', myName = nameOf(user?.id, user?.displayName);
  const provisional = order.billNo === PROVISIONAL;
  const left = printsLeft(s, 'bill', user?.role, billUsed(order)); // the admin's print limit; null = none
  const canPrint = printable(order) && order.status !== 'cancelled' && left !== 0;
  const waiterStuck = isAdmin && !provisional && order.status !== 'cancelled' && printsLeft(s, 'bill', 'waiter', billUsed(order)) === 0;
  const lines = receiptLines(order, s, 'desk', myName);
  const fileName = `Shree_Ram_Bharose_Hotel_Order_${order.billNo}_${order.date}_Shift_${orderShift(order)}.pdf`;

  const entry = (kind: BillPrint['kind']): BillPrint => ({ at: hotelNow().toISOString(), by: me, kind });
  const count = () => notePrint(order.id, (order.printCount ?? 0) + (order.shareCount ?? 0));
  const markPrinted = async (copy: Copy) => {
    const p = entry(copy);
    count();
    if (provisional) { markPendingPrinted(order.id); return; } // marked on the server once the order syncs
    try { await api(`/orders/${order.id}/printed`, { method: 'POST', body: { tableId: order.tableId ?? '', copy, at: p.at } }); onPrinted?.({ status: 'billed', printCount: (order.printCount ?? 0) + 1, prints: [...(order.prints ?? []), p] }); } catch { /* offline: print still happened */ }
  };
  /** Prints on this phone's connected printer, with the printing -> done animation and a clear result. */
  const doPrint = async (copy: Copy) => {
    setBusy(copy);
    try {
      await printBluetooth(order, s, copy, myName);
      await markPrinted(copy);
      setBusy(null); setPrintedMsg(t('anim.printDone')); await pause(1100); setPrintedMsg('');
      setResult({ kind: 'printed', at: nowHHMM(), text: `${t(copy === 'customer' ? 'bill.customerCopy' : 'bill.deskCopy')} · ${t('bill.resultPrinted', { printer: printer.name ?? t('printer.title') })}` });
    } catch (e) {
      if (e instanceof PrinterError && e.code === 'cancelled') return;
      const msg = e instanceof PrinterError ? t(printerErrorKey(e)) : errorText(e);
      setResult({ kind: 'failed', at: nowHHMM(), text: msg, error: e, copy });
      toast(msg, 'error');
    } finally { setBusy(null); }
  };
  /**
   * (1) this phone's printer, reconnecting silently to the remembered one; (2) otherwise the shared print station if
   * one is online; (3) no Bluetooth in this browser -> system print; (4) otherwise "Connect your printer" first, then print.
   */
  const print = async (copy: Copy) => {
    if (left === 0) { toast(t('limit.billOver'), 'error'); return; }
    if (!canPrint) { toast(t('printer.err.empty'), 'error'); return; }
    // Browser with RawBT chosen (never inside the Android app): same slip, then ask whether it came out.
    if (printMode() === 'rawbt') {
      try { printRawBT(receiptLines(order, s, copy, me)); } catch (e) { toast(errorText(e), 'error'); return; }
      await pause(1200); // RawBT opens over the page and returns
      if (!isAdmin || await confirm({ title: t('bill.printed', { n: (order.printCount ?? 0) + 1 }) + ' ?', message: t('rawbt.didPrint'), confirmText: '✓' })) {
        await markPrinted(copy);
        setResult({ kind: 'printed', at: nowHHMM(), text: `${t(copy === 'customer' ? 'bill.customerCopy' : 'bill.deskCopy')} · ${t('rawbt.resultPrinted')}` });
      }
      return;
    }
    setBusy('check');
    try {
      const own = printer.status === 'connected' || await restorePrinter();
      if (own) { setBusy(null); return void doPrint(copy); }
      if (!provisional) {
        const st = await api<{ station: { online: boolean } | null }>('/print-station', { silent: true }).catch(() => null);
        if (st?.station?.online) {
          setBusy(copy);
          await api('/print-jobs', { method: 'POST', body: { orderId: order.id, copy } });
          setBusy(null); setPrintedMsg(t('anim.sentToStation')); await pause(1100); setPrintedMsg('');
          setResult({ kind: 'station', at: nowHHMM(), text: t('bill.resultStation') });
          return;
        }
      }
      if (printer.status === 'unsupported') {
        setBusy(null);
        // Waiters print only through the app's printer or the print station, where every print is counted.
        if (!isAdmin) { setResult({ kind: 'failed', at: nowHHMM(), text: t('bill.useApp') }); toast(t('bill.useApp'), 'error'); return; }
        window.print();
        if (!provisional && (await confirm({ title: t('bill.printed', { n: (order.printCount ?? 0) + 1 }) + ' ?', confirmText: '✓' }))) {
          await markPrinted(copy);
          setResult({ kind: 'printed', at: nowHHMM(), text: t('bill.resultSystem') });
        }
        return;
      }
      setConnectError(''); setNeedConnect(copy); // not connected -> explain first, connect, then print
    } catch (e) { toast(errorText(e), 'error'); } finally { setBusy((x) => (x === 'check' ? null : x)); }
  };
  /** Tap on "Connect & print" in the dialog (a real tap is required by the browser to open the printer list). */
  const connectThenPrint = async () => {
    const copy = needConnect ?? 'desk';
    setConnecting(true); setConnectError('');
    try {
      await connectPrinter();
      setNeedConnect(null);
      toast(t('printer.connected'), 'success');
      await doPrint(copy);
    } catch (e) {
      if (!(e instanceof PrinterError && e.code === 'cancelled')) setConnectError(e instanceof PrinterError ? t(printerErrorKey(e)) : errorText(e));
    } finally { setConnecting(false); }
  };
  const share = async () => {
    if (left === 0) { toast(t('limit.billOver'), 'error'); return; }
    setBusy('share');
    try {
      const r = await shareOrDownload(await billPdf(order, s, myName), fileName, `${s.hotelName} - Order No ${order.billNo}`);
      if (r !== 'cancelled') { // counted like a print, and in the bill's history
        const p = entry('share');
        if (!isAdmin) count();
        void api(`/orders/${order.id}/shared`, { method: 'POST', body: { at: p.at } }).then(() => onPrinted?.({ prints: [...(order.prints ?? []), p], ...(isAdmin ? {} : { shareCount: (order.shareCount ?? 0) + 1 }) })).catch(() => undefined);
      }
      if (r !== 'cancelled') toast(r === 'shared' ? t('bill.shared') : t('bill.downloaded'), 'success');
    } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(null); }
  };
  const allow = async () => {
    try { const r = await api<Order>(`/orders/${order.id}/allow-print`, { method: 'POST' }); onPrinted?.({ printExtra: r.printExtra }); toast(t('limit.allowed'), 'success'); } catch (e) { toast(errorText(e), 'error'); }
  };
  const printing = busy === 'desk' || busy === 'customer';

  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] items-start">
      <div className="space-y-3 order-2 md:order-1">
        {provisional && <div className="rounded-xl bg-warning/15 border border-warning px-3 py-2 font-bold">⚠️ {t('bill.provisional')}</div>}
        {order.status === 'cancelled' && <div className="rounded-xl bg-error/10 text-error px-3 py-2 font-bold">{t('bill.cancelled')}: {order.cancelReason}</div>}
        {!printable(order) && <div className="rounded-xl bg-error/10 text-error px-3 py-2 font-bold" data-testid="bill-empty">{t('printer.err.empty')}</div>}
        {result?.kind === 'failed' && nativeBridge() ? <PrinterHelp error={result.error} onRetry={() => print(result.copy ?? 'desk')} retrying={!!busy} />
        : result && (
          <div role="status" data-testid="print-result" className={`rounded-xl border px-3 py-2 flex items-start gap-2 anim-fade ${
            result.kind === 'failed' ? 'bg-error/10 border-error/40 text-error' : 'bg-success/10 border-success/40 text-success'}`}>
            <span aria-hidden className="text-xl leading-none">{result.kind === 'failed' ? '⚠️' : result.kind === 'station' ? '📨' : '✅'}</span>
            <div className="min-w-0 font-semibold">{result.text}<div className="text-xs font-normal opacity-80">{result.at}</div></div>
          </div>
        )}
        {!viewOnly && <>
        <button className="btn-primary w-full !min-h-14 text-lg" onClick={() => print('desk')} disabled={!!busy || !canPrint} data-testid="print-bt">
          {busy === 'desk' || busy === 'check' ? <Spinner /> : '🖨️'} {(order.printCount ?? 0) > 0 || result?.kind === 'printed' ? t('bill.printAgain') : t('bill.print')}</button>
        <div className="grid grid-cols-2 gap-2">
          <button className="btn-secondary !min-h-12" onClick={() => print('customer')} disabled={!!busy || !canPrint} data-testid="print-customer">
            {busy === 'customer' ? <Spinner /> : '🧾'} {t('bill.customerCopy')}</button>
          <button className="btn-ghost bg-white !min-h-12" onClick={share} disabled={!!busy || left === 0} data-testid="share-bill">
            {busy === 'share' ? <Spinner /> : '📤'} {t('bill.share')}</button>
        </div>
        {left !== null && <p className={`rounded-xl px-3 py-2 text-sm font-semibold ${left ? 'bg-secondary-soft' : 'bg-warning/15'}`} role="status" data-testid="print-left">{left ? `🖨️ ${t('limit.left', { n: left })}` : `🔒 ${t('limit.billOver')}`}</p>}
        {left === 0 && onReload && <button className="btn-ghost w-full bg-white !min-h-11" onClick={onReload} data-testid="print-check">🔄 {t('limit.check')}</button>}
        {waiterStuck && <button className="btn-ghost w-full bg-white !min-h-11" onClick={allow} data-testid="allow-print">➕ {t('limit.allow')}</button>}
        <p className="text-xs text-muted">{t('bill.copyHelp')}</p>
        </>}
      </div>

      {needConnect && <HeaderNotice>
        <div role="status" className="bg-[#FFF4E5] border-t border-warning px-3 sm:px-4 py-2 flex items-center gap-2 sm:gap-3 anim-fade" data-testid="connect-printer-dialog">
          <span className="relative shrink-0 text-xl leading-none" aria-hidden>🖨️<span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-error ring-2 ring-[#FFF4E5]" /></span>
          <div className="min-w-0 flex-1 leading-snug">
            <div className="text-sm font-bold">{t('printer.notConnected')}</div>
            <div className="hidden sm:block text-xs text-muted">{t('printer.noticeHint')}</div>
            {connectError && <div role="alert" className="text-xs text-error font-semibold">{connectError}</div>}
          </div>
          <button className="btn-primary !min-h-10 !px-3 text-sm shrink-0" disabled={connecting} onClick={connectThenPrint} data-testid="connect-then-print">
            {connecting ? <Spinner /> : '🔗'} <span className="max-[359px]:sr-only">{connecting ? t('printer.connecting') : t('printer.connectAndPrint')}</span></button>
          <button className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-xl text-muted hover:bg-white" disabled={connecting} onClick={() => setNeedConnect(null)} aria-label={t('common.close')} data-testid="connect-dismiss">×</button>
        </div>
      </HeaderNotice>}
      <ActionOverlay kind={printedMsg ? 'done' : printing ? 'printing' : null} label={printedMsg || t('anim.printing')} />
      {/* Receipt preview — this element is also what Android print outputs. */}
      <div className="order-1 md:order-2">
        <SlipPreview id="print-area" lines={lines} paperWidth={s.paperWidth} highlight={result?.kind === 'printed'}>
          {(result?.kind === 'printed' || (order.printCount ?? 0) > 0) && (
            <div className="mb-2 flex justify-center" data-testid="printed-stamp">
              <span className="print-stamp rounded-lg bg-[#1F5F4A] text-white font-black text-sm tracking-widest px-3 py-1 shadow">
                ✓ {t('bill.stampPrinted')}{(order.printCount ?? 0) > 1 ? ` ×${order.printCount}` : ''}</span></div>
          )}
        </SlipPreview>
      </div>
    </div>
  );
}

/** Shows `children` in the app header's notice slot (below the top bar, never covering the page); inline if there is no header. */
function HeaderNotice({ children }: { children: ReactNode }) {
  const slot = document.getElementById('header-notice');
  return slot ? createPortal(children, slot) : <>{children}</>;
}
