import { Fragment, useState } from 'react';
import { Link } from 'react-router';
import { useI18n } from '../i18n';
import { useApi } from '../hooks';
import { api } from '../services/api';
import { Empty, Modal, PageHeader, SkeletonList, Spinner, useUi } from '../components/ui';
import { shiftIcon, shiftName } from '../utils/shift';
import { cashTotal, onlineTotal, type CashBook, type CashRow } from '../utils/cashBook';
import { addMonths, inr, istToday, monthLabel } from '../utils/format';

/** Admin only: cash in hand and online money of every shift, day by day, the total of the month, and the admin's own notes. */
export default function CashBookPage() {
  const { t, lang } = useI18n();
  const { toast, errorText } = useUi();
  const thisMonth = istToday().slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const { data, loading, error, reload } = useApi<CashBook>('/cash-book', { month });
  const [edit, setEdit] = useState<{ row: CashRow; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const locale = `${lang}-IN`;
  const book = data?.month === month ? data : undefined;
  const days = [...new Set(book?.rows.map((r) => r.date))].map((date) => ({ date, rows: book!.rows.filter((r) => r.date === date) }));
  const weekday = (d: string) => new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));
  const dayMonth = (d: string) => new Intl.DateTimeFormat(locale, { day: '2-digit', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));
  const save = async () => {
    setSaving(true);
    try {
      await api('/cash-book/note', { method: 'PUT', noQueue: true, body: { date: edit!.row.date, shift: edit!.row.shift, note: edit!.text } });
      toast(t('common.saved'), 'success'); setEdit(null); void reload(true);
    } catch (e) { toast(errorText(e), 'error'); } finally { setSaving(false); }
  };
  const step = (n: number, label: string) => (
    <button type="button" className="btn-ghost bg-white !min-h-11 !min-w-11 !px-0 text-xl" disabled={n > 0 && month >= thisMonth} onClick={() => setMonth(addMonths(month, n))} aria-label={label} data-testid={n < 0 ? 'cash-prev' : 'cash-next'}>{n < 0 ? '‹' : '›'}</button>
  );
  return (
    <div className="max-w-3xl space-y-3">
      <PageHeader title={t('cashbook.title')} />
      <section className="rounded-2xl bg-secondary p-4 text-white shadow-sm">
        <div className="flex items-center justify-between gap-2 text-ink">{step(-1, t('cashbook.prev'))}
          <b className="min-w-0 text-center text-lg text-white" data-testid="cash-month">{monthLabel(month, locale)}</b>{step(1, t('cashbook.next'))}</div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          {([['cash', '💵', t('cashbook.monthTotal'), book?.total], ['online', '📱', t('cashbook.monthOnline'), book?.onlineTotal]] as const).map(([k, icon, label, n]) => (
            <div key={k} className="min-w-0 rounded-xl bg-white/10 px-3 py-2"><div className="text-sm opacity-90">{icon} {label}</div>
              <div className="text-xl font-bold tabular-nums min-[420px]:text-2xl sm:text-3xl" data-testid={`${k}-top-total`}>{n === undefined ? '…' : inr(n)}</div></div>))}
        </div>
        {month === thisMonth && <div className="mt-1 text-xs opacity-90">{t('history.soFar')}</div>}
      </section>
      <p className="text-sm text-muted">{t('cashbook.help')}</p>
      {loading && !book ? <SkeletonList rows={5} /> : error ? <Empty text={errorText(error)} onRetry={() => reload()} /> : !book?.rows.length ? <Empty text={t(book?.missing ? 'cashbook.missing' : 'cashbook.none')} /> : (
        <section className="card overflow-hidden" data-testid="cash-book">
          <table className="w-full">
            <thead><tr><th className="th">{t('common.date')}</th><th className="th">{t('shift.which')}</th><th className="th text-right">💵 {t('shift.cashInHand')}</th><th className="th text-right">📱 {t('pay.online')}</th></tr></thead>
            <tbody>
              {days.map((d) => (
                <Fragment key={d.date}>
                  {d.rows.map((r, i) => (
                    <tr key={r.shift} data-testid={`cash-line-${r.date}-${r.shift}`}>
                      {i === 0 && <td className="td border-r align-top" rowSpan={d.rows.length + (d.rows.length > 1 ? 1 : 0)}><b className="block whitespace-nowrap tabular-nums">{dayMonth(d.date)}</b><span className="text-xs text-muted">{weekday(d.date)}</span></td>}
                      <td className="td align-top">{/* Ended months keep only the cash, not the whole report */}
                        {month === thisMonth ? <Link to={`/shift?date=${r.date}&shift=${r.shift}`} className="flex min-h-11 items-center gap-1 font-semibold text-primary underline underline-offset-4" data-testid={`cash-open-${r.date}-${r.shift}`}>{shiftIcon(r.shift)} {shiftName(t, r.shift)} ›</Link> : <span className="font-semibold">{shiftIcon(r.shift)} {shiftName(t, r.shift)}</span>}
                        {r.note && <p className="mt-1 whitespace-pre-line rounded-lg bg-accent-soft px-2 py-1 text-sm" data-testid={`cash-note-${r.date}-${r.shift}`}>📝 {r.note}</p>}
                        <button type="button" className="-ml-1 flex min-h-11 items-center px-1 text-xs font-semibold text-primary" onClick={() => setEdit({ row: r, text: r.note ?? '' })} data-testid={`cash-note-edit-${r.date}-${r.shift}`}>{r.note ? `✏️ ${t('cashbook.editNote')}` : `＋ ${t('cashbook.addNote')}`}</button></td>
                      <td className={`td whitespace-nowrap text-right align-top font-bold tabular-nums ${r.cash < 0 ? 'text-error' : ''}`} data-testid="line-cash">{inr(r.cash)}</td>
                      <td className="td whitespace-nowrap text-right align-top font-bold tabular-nums text-secondary" data-testid="line-online">{r.online === undefined ? '—' : inr(r.online)}</td>
                    </tr>
                  ))}
                  {d.rows.length > 1 && <tr className="bg-bg"><td className="td text-sm font-semibold">{t('cashbook.dayTotal')}</td><td className="td whitespace-nowrap text-right font-bold tabular-nums" data-testid={`cash-day-${d.date}`}>{inr(cashTotal(d.rows))}</td>
                    <td className="td whitespace-nowrap text-right font-bold tabular-nums text-secondary" data-testid={`online-day-${d.date}`}>{d.rows.some((r) => r.online === undefined) ? '—' : inr(onlineTotal(d.rows))}</td></tr>}
                </Fragment>
              ))}
            </tbody>
            <tfoot><tr className="bg-primary text-white"><td className="px-3 py-3 font-bold" colSpan={2}>{t('cashbook.month')}<span className="block text-xs font-normal opacity-90">{monthLabel(month, locale)} · {t('cashbook.days', { n: days.length })}</span></td>
              <td className="whitespace-nowrap px-2 py-3 text-right font-bold tabular-nums sm:px-3 sm:text-lg" data-testid="cash-month-total">{inr(book.total)}</td>
              <td className="whitespace-nowrap px-2 py-3 text-right font-bold tabular-nums sm:px-3 sm:text-lg" data-testid="online-month-total">{inr(book.onlineTotal)}</td></tr></tfoot>
          </table>
        </section>
      )}
      <Modal open={!!edit} onClose={() => !saving && setEdit(null)} title={edit ? `📝 ${shiftName(t, edit.row.shift)} · ${edit.row.date.split('-').reverse().join('-')}` : ''}
        footer={<><button className="btn-ghost" disabled={saving} onClick={() => setEdit(null)}>{t('common.cancel')}</button>
          <button className="btn-primary" disabled={saving || edit?.text.trim() === (edit?.row.note ?? '')} onClick={save} data-testid="cash-note-save">{saving ? <Spinner /> : '✓'} {t('common.save')}</button></>}>
        <label className="block"><span className="label">{t('cashbook.note')}</span>
          <textarea className="input min-h-28 py-2" maxLength={200} autoFocus value={edit?.text ?? ''} onChange={(e) => edit && setEdit({ ...edit, text: e.target.value })} data-testid="cash-note-text" /></label>
        <p className="mt-2 text-xs text-muted">{t('cashbook.noteHelp')}</p>
      </Modal>
    </div>
  );
}
