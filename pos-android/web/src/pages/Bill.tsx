import { useEffect, useState } from 'react';
import { nameOf } from '../utils/names';
import { inPosApp } from '../printing/native';
import { useNavigate, useParams } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { useI18n } from '../i18n';
import { useApi } from '../hooks';
import { api } from '../services/api';
import { Loader } from '../components/Brand';
import { BillView } from '../components/BillView';
import { MergeBills, SplitBill } from '../components/BillTools';
import { BackButton, Field, Modal, Spinner, useUi } from '../components/ui';
import { parseQty } from './OrderEntry';
import { clock, inr, ampm } from '../utils/format';
import { useLocks } from '../components/ShiftLock';
import { dayOpen, isLocked } from '../../../functions/src/orders';
import { dmy, orderBy, orderShift, orderShiftName, soldOn } from '../utils/shift';
import type { Order, Payment } from '../types';
import { freedUnprinted } from '../types';

const money = (v: string) => /^\d+(\.\d{1,2})?$/.test(v.trim()) && Number(v) <= 100_000;
const paise = (n: number) => Math.round(n * 100);
export const subtotalOf = (o: Order) => o.subtotal ?? o.items.reduce((s, i) => s + paise(i.amount), 0) / 100;

export function BillPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const { t } = useI18n();
  const { errorText } = useUi();
  const nav = useNavigate();
  const { data: order, loading, error, setData, reload } = useApi<Order>(`/orders/${id}`);
  const locks = useLocks(user?.role === 'admin' ? null : order?.date ?? null);
  const [editing, setEditing] = useState(false);
  const [discountOnly, setDiscountOnly] = useState(false);
  const [tool, setTool] = useState<'merge' | 'split' | null>(null);

  // Merged into a lower order number: open that bill — after the dialog closed (its own "history.back()" comes first).
  const [movedTo, setMovedTo] = useState('');
  useEffect(() => {
    if (!movedTo) return;
    const id = setTimeout(() => { setMovedTo(''); nav(`/orders/${movedTo}`, { replace: true }); }, 60);
    return () => clearTimeout(id);
  }, [movedTo]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading && !order) return <Loader label={t('loader.loading')} />;
  if (error || !order) return <div className="card p-6 text-center"><p className="mb-3">{error ? errorText(error) : t('bill.notFound')}</p>{!inPosApp() && <button className="btn-ghost" onClick={() => nav(-1)}>{t('common.back')}</button>}</div>; // app: phone Back

  const isAdmin = user?.role === 'admin';
  const cancelled = order.status === 'cancelled';
  // Waiters may change items/rates/discount only until the bill is printed; the admin can always correct a bill.
  // Nor in a closed shift (its report was given).
  const locked = !isAdmin && (isLocked(locks, orderShift(order)) || !dayOpen(order.date));
  const canEdit = !cancelled && !locked && (isAdmin || !(order.printCount ?? 0));
  const where = [order.priceCategory ? (order.parcel ? t(`parcel.${order.priceCategory}Price`) : t(`hall.${order.priceCategory}`)) : '', order.tableLabel ? `${(order.tableIds?.length ?? 0) > 1 ? '🔗 ' : ''}${t('common.table')} ${order.tableLabel}` : order.parcel ? `🥡 ${t('parcel.title')}` : '',
    order.persons ? `👥 ${t('tables.persons', { n: order.persons })}` : '', order.seatName ?? ''].filter(Boolean).join(' · ');

  return (
    <div>
      <div className="mb-4">
        <h1 className="text-2xl font-bold flex flex-wrap items-center gap-2">
          <BackButton fallback="/orders" />
          {t('bill.billNo')} {order.billNo}
          {(order.printCount ?? 0) > 0 && <span className="chip bg-[#1F5F4A] text-white font-bold text-sm whitespace-nowrap shadow-sm" data-testid="print-count">✓ 🖨️ {t('bill.printed', { n: order.printCount ?? 0 })}</span>}
          {isAdmin && order.offline && <span className="chip bg-bg border border-line text-sm" data-testid="offline-chip">📴 {t('orders.offline')}</span>}
          {order.guest && <span className="chip bg-accent-soft text-primary-dark text-sm">🎁 {t('bill.guest')}</span>}
        </h1>
        <div className="text-sm text-muted">{[where, orderShiftName(t, order), `${dmy(soldOn(order))} ${ampm(order.time)}`].filter(Boolean).join(' · ')}</div>
        {order.waiterName && <div className="mt-0.5 font-semibold" data-testid="order-by">👤 {orderBy(t, order)}</div>}
      </div>
      {/* Phones: three big tiles (large icon above the label, full width); tablets/laptops: normal buttons */}
      <div className="grid grid-cols-3 gap-2.5 mb-4 max-sm:[&>button]:flex-col max-sm:[&>button]:!gap-1 max-sm:[&>button]:!min-h-[4.75rem] max-sm:[&>button]:!px-1 max-sm:[&>button]:rounded-2xl max-sm:[&>button]:text-sm max-sm:[&>button]:font-bold max-sm:[&>button]:leading-tight max-sm:[&>button>span]:text-2xl max-sm:[&>button>span]:leading-none">
        <button className="btn-ghost bg-white" disabled={cancelled || locked} data-testid="bill-add-item"
          onClick={() => nav(`/new?add=${order.id}&bill=${encodeURIComponent(order.billNo)}&hall=${order.priceCategory ?? 'nonac'}${order.tableLabel ? `&tl=${encodeURIComponent(order.tableLabel)}` : ''}`)}><span aria-hidden>＋</span> {t('bill.addItem')}</button>
        <button className="btn-ghost bg-white" disabled={!canEdit} onClick={() => setEditing(true)} data-testid="bill-edit"
          title={canEdit ? undefined : t(locked ? 'lock.closed' : 'bill.editLocked')}><span aria-hidden>✏️</span> {t('bill.edit')}</button>
        <button className="btn-ghost bg-white" onClick={() => nav('/new')} data-testid="bill-cancel-print"><span aria-hidden>✕</span> {t('bill.cancelPrint')}</button>
      </div>
      {/* Orders made separately by mistake → one bill; one bill for two groups → two bills */}
      {!cancelled && <div className="-mt-1.5 mb-4 grid grid-cols-2 gap-2.5">
        <button className="btn-ghost bg-white" disabled={!canEdit} onClick={() => setTool('merge')} data-testid="bill-merge"><span aria-hidden>🔗</span> {t('bill.merge')}</button>
        <button className="btn-ghost bg-white" disabled={!canEdit || order.items.reduce((n, i) => n + i.quantity, 0) < 2} onClick={() => setTool('split')} data-testid="bill-split"><span aria-hidden>✂</span> {t('bill.split')}</button>
      </div>}
      {tool === 'merge' && <MergeBills order={order} onClose={() => setTool(null)} onDone={(o) => { setTool(null); if (o.id === order.id) setData(o); else setMovedTo(o.id); }} />}
      {tool === 'split' && <SplitBill order={order} onClose={() => setTool(null)} onDone={(o) => { setTool(null); setData(o); }} />}
      {freedUnprinted(order) && <div className="mb-3 rounded-xl border-2 border-error bg-error/10 px-3 py-2 text-sm font-semibold text-error" data-testid="freed-banner">
        ⚠️ {t('bill.freedInfo', { name: order.freedByName ?? '', time: order.freedAt ? new Date(order.freedAt).toLocaleString('en-IN', { day: '2-digit', month: '2-digit', hour: 'numeric', minute: '2-digit', hour12: true }) : '' })}</div>}
      {locked ? <p className="mb-3 rounded-xl border border-warning bg-warning/15 px-3 py-2 text-sm font-semibold" role="status" data-testid="bill-locked">🔒 {t('lock.closed')}</p>
        : !canEdit && !cancelled && <p className="text-xs text-muted -mt-2 mb-3">🔒 {t('bill.editLocked')}</p>}
      {!cancelled && <SettlePanel locked={locked} order={order} onChange={setData} onDiscount={() => (canEdit ? setEditing(true) : setDiscountOnly(true))} />}
      <BillView viewOnly={locked} order={order} onPrinted={(p) => setData({ ...order, ...p })} onReload={() => void reload(true)} />
      {isAdmin && !!order.prints?.length && <PrintHistory order={order} />}
      {editing && <EditBill order={order} onClose={() => setEditing(false)} onSaved={(o) => { setData(o); setEditing(false); }} />}
      {/* Printed bill (waiter): items are locked, the discount can still be corrected */}
      {discountOnly && <EditBill discountOnly order={order} onClose={() => setDiscountOnly(false)} onSaved={(o) => { setData(o); setDiscountOnly(false); }} />}
    </div>
  );
}

const KIND = { desk: ['🖨️', 'bill.deskCopy'], customer: ['🧾', 'bill.customerCopy'], share: ['📤', 'bill.share'] } as const;
/** Admin: every print and share of a bill: when, who, what. */
export function PrintHistory({ order }: { order: Pick<Order, 'date' | 'prints'> }) {
  const { t } = useI18n();
  return (
    <section className="card mt-4 p-3 text-sm" data-testid="print-history">
      <h2 className="font-bold">🖨️ {t('bill.history')}</h2>
      <ul className="mt-1 space-y-0.5 tabular-nums">{[...order.prints ?? []].sort((a, b) => b.at.localeCompare(a.at)).map((p, i) => <li key={i}>{KIND[p.kind][0]} {t(KIND[p.kind][1])} · <b>{clock(p.at, order.date)}</b> · {nameOf(p.by)}</li>)}</ul>
    </section>
  );
}

/** Payment (cash / online), guest bill and discount — before or after printing. */
function SettlePanel({ order, onChange, onDiscount, locked }: { /** Closed shift: only the admin. */ locked: boolean; order: Order; onChange: (o: Order) => void; onDiscount: () => void }) {
  const { t } = useI18n();
  const { toast, confirm, errorText } = useUi();
  const [busy, setBusy] = useState(locked ? 'locked' : '');
  useEffect(() => setBusy(locked ? 'locked' : ''), [locked]);
  const sub = subtotalOf(order);
  const [guestForm, setGuestForm] = useState<string | null>(null); // guest name / remark dialog
  const settle = async (body: { payment?: Payment | null; guest?: boolean; guestName?: string }, k: string) => {
    setBusy(k);
    try {
      const r = await api<Order & { queued?: boolean }>(`/orders/${order.id}/settle`, { method: 'POST', body });
      if (r.queued) { // offline: show the choice now, it syncs later
        const guest = body.guest ?? !!order.guest;
        onChange({ ...order, guest, guestName: guest ? body.guestName ?? order.guestName : '', payment: guest ? null : body.payment === undefined ? order.payment : body.payment, total: guest ? 0 : (paise(sub) - paise(order.discount ?? 0)) / 100 });
      } else onChange({ ...order, ...r });
    } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(''); }
  };
  // Guest ON → dialog with an optional guest name / remark; guest OFF → confirm.
  const toggleGuest = async () => {
    if (!order.guest) { setGuestForm(order.guestName ?? ''); return; }
    if (await confirm({ title: t('bill.guestOffConfirm'), confirmText: t('common.confirm') })) void settle({ guest: false }, 'guest');
  };
  const saveGuest = () => { const name = (guestForm ?? '').trim().slice(0, 60); setGuestForm(null); void settle({ guest: true, guestName: name }, 'guest'); };
  return (
    <section className="card p-3 mb-4 space-y-3" data-testid="settle-panel">
      <div>
        <div className="label">{t('pay.title')}</div>
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('pay.title')}>
          {(['cash', 'online'] as const).map((p) => (
            <button key={p} type="button" role="radio" aria-checked={order.payment === p} disabled={!!busy || !!order.guest} data-testid={`pay-${p}`}
              onClick={() => settle({ payment: order.payment === p ? null : p }, p)}
              className={`btn border !min-h-12 text-base ${order.payment === p ? (p === 'cash' ? 'bg-success text-white border-success' : 'bg-secondary text-white border-secondary') : 'bg-white border-line text-ink'}`}>
              {busy === p ? <Spinner /> : p === 'cash' ? '💵' : '📱'} {t(`pay.${p}`)}{order.payment === p ? ' ✓' : ''}</button>
          ))}
        </div>
        {!order.payment && !order.guest && order.total > 0 && <p className="text-xs text-muted mt-1">{t('pay.notYet')}</p>}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={toggleGuest} disabled={!!busy} aria-pressed={!!order.guest} data-testid="guest-toggle"
          className={`btn border !min-h-12 ${order.guest ? 'bg-accent text-ink border-accent' : 'bg-white border-line text-ink'}`}>
          {busy === 'guest' ? <Spinner /> : '🎁'} {order.guest ? t('bill.guestOn') : t('bill.guest')}</button>
        <button type="button" onClick={onDiscount} disabled={!!busy || !!order.guest} data-testid="discount-button"
          className="btn border !min-h-12 bg-white border-line text-ink">🏷️ {order.discount ? `${t('bill.discount')} ${inr(order.discount)}` : t('bill.addDiscount')}</button>
      </div>
      {order.guest && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-accent-soft px-3 py-2 text-sm" data-testid="guest-name">
          <span className="min-w-0 break-words"><b>🎁 {t('bill.guestName')}:</b> {order.guestName || <span className="text-muted">{t('bill.guestNoName')}</span>}</span>
          <span className="flex shrink-0 gap-1.5">
            <button type="button" className="btn-ghost !min-h-10 !px-3 bg-white" disabled={!!busy} onClick={() => setGuestForm(order.guestName ?? '')}>✏️ {t('common.edit')}</button>
            {/* Tapped guest bill by mistake → undo here (back to a normal, payable bill) */}
            <button type="button" className="btn-ghost !min-h-10 !px-3 bg-white text-error" disabled={!!busy} onClick={toggleGuest} data-testid="guest-remove">✕ {t('bill.guestRemove')}</button>
          </span>
        </div>
      )}
      <Modal open={guestForm !== null} onClose={() => setGuestForm(null)} title={`🎁 ${t('bill.guestConfirm')}`}
        footer={<><button className="btn-ghost" onClick={() => setGuestForm(null)}>{t('common.cancel')}</button>
          <button className="btn-primary" onClick={saveGuest} data-testid="guest-save">🎁 {order.guest ? t('common.save') : t('bill.guest')}</button></>}>
        <p className="text-sm text-muted mb-3">{t('bill.guestHelp')}</p>
        <Field label={`${t('bill.guestName')} (${t('common.optional')})`}>
          <input className="input text-lg" maxLength={60} autoFocus value={guestForm ?? ''} placeholder={t('bill.guestNamePh')}
            onChange={(e) => setGuestForm(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') saveGuest(); }} data-testid="guest-name-input" />
        </Field>
      </Modal>
      <dl className="text-sm grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 border-t border-line pt-2 tabular-nums">
        {(order.discount ?? 0) > 0 || order.guest ? <><dt className="text-muted">{t('bill.subtotal')}</dt><dd className="text-right">{inr(sub)}</dd></> : null}
        {(order.discount ?? 0) > 0 && !order.guest && <><dt className="text-muted">{t('bill.discount')}</dt><dd className="text-right text-error">− {inr(order.discount ?? 0)}</dd></>}
        {order.guest && <><dt className="text-muted">{t('bill.guest')}</dt><dd className="text-right text-error">− {inr(sub)}</dd></>}
        <dt className="font-bold text-base">{t('bill.payable')}</dt><dd className="text-right font-bold text-base" data-testid="bill-payable">{inr(order.total)}</dd>
      </dl>
    </section>
  );
}

type EditLine = { key: string; menuItemId: string; name: string; description: string; qty: string; rate: string };

/** Edit a bill before printing: quantity, rate, remove lines, discount (₹ or %). `discountOnly`: printed bill → only the discount. Needs the internet. */
function EditBill({ order, onClose, onSaved, discountOnly = false }: { order: Order; onClose: () => void; onSaved: (o: Order) => void; discountOnly?: boolean }) {
  const { t } = useI18n();
  const { toast, errorText } = useUi();
  const [lines, setLines] = useState<EditLine[]>(() => order.items.map((i, k) => ({ key: String(k), menuItemId: i.menuItemId, name: i.name, description: i.description, qty: String(i.quantity), rate: String(i.unitPrice) })));
  const [discount, setDiscount] = useState(order.discount ? String(order.discount) : '');
  const [saving, setSaving] = useState(false);
  const valid = (l: EditLine) => parseQty(l.qty) >= 1 && money(l.rate) && Number(l.rate) > 0;
  const subP = lines.reduce((s, l) => s + (valid(l) ? paise(Number(l.rate)) * parseQty(l.qty) : 0), 0);
  const discP = discount ? paise(Number(discount)) : 0;
  const ok = lines.length > 0 && lines.every(valid) && (!discount || money(discount)) && discP <= subP;
  const set = (key: string, p: Partial<EditLine>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));
  const pct = (n: number) => setDiscount(String(Math.round(subP * n / 100) / 100));
  const save = async () => {
    setSaving(true);
    try {
      const r = discountOnly
        ? await api<Order>(`/orders/${order.id}/settle`, { method: 'POST', noQueue: true, body: { discount: discount ? Number(discount) : 0 } })
        : await api<Order>(`/orders/${order.id}`, { method: 'PUT', noQueue: true, body: {
        items: lines.map((l) => ({ menuItemId: l.menuItemId, quantity: parseQty(l.qty), unitPrice: Number(l.rate), description: l.description || undefined })),
        discount: discount ? Number(discount) : 0,
      } });
      toast(t('common.saved'), 'success'); onSaved({ ...order, ...r });
    } catch (e) { toast(errorText(e), 'error'); } finally { setSaving(false); }
  };
  return (
    <Modal open onClose={() => !saving && onClose()} title={discountOnly ? `🏷️ ${t('bill.discount')} · ${t('bill.billNo')} ${order.billNo}` : `✏️ ${t('bill.edit')} · ${t('bill.billNo')} ${order.billNo}`}
      footer={<><button className="btn-ghost" disabled={saving} onClick={onClose}>{t('common.cancel')}</button>
        <button className="btn-primary" disabled={!ok || saving} onClick={save} data-testid="edit-save">{saving ? <Spinner /> : '💾'} {t('common.save')}</button></>}>
      <div className="space-y-2" data-testid="edit-bill">
        {!discountOnly && lines.map((l) => (
          <div key={l.key} className={`rounded-xl border p-2 ${valid(l) ? 'border-line' : 'border-error'}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="font-semibold min-w-0">{l.name}{l.description ? <span className="text-muted font-normal"> · {l.description}</span> : null}</div>
              <button className="text-error font-semibold grid place-items-center h-10 w-10 -mr-1 shrink-0 rounded-full hover:bg-error/10" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} aria-label={`${t('order.remove')} ${l.name}`}>🗑️</button>
            </div>
            <div className="grid grid-cols-[5rem_1fr_auto] items-end gap-2 mt-1">
              <label><span className="text-xs text-muted">{t('common.qty')}</span>
                <input className="input text-center font-bold tabular-nums" inputMode="numeric" pattern="[0-9]*" maxLength={3} value={l.qty}
                  onFocus={(e) => e.target.select()} onChange={(e) => set(l.key, { qty: e.target.value.replace(/\D/g, '').slice(0, 3) })} data-testid={`edit-qty-${l.key}`} /></label>
              <label><span className="text-xs text-muted">{t('common.rate')} (₹)</span>
                <input className="input text-right tabular-nums" inputMode="decimal" pattern="[0-9]*[.]?[0-9]*" value={l.rate}
                  onFocus={(e) => e.target.select()} onChange={(e) => set(l.key, { rate: e.target.value.replace(/[^\d.]/g, '') })} data-testid={`edit-rate-${l.key}`} /></label>
              <div className="pb-3 font-bold tabular-nums text-right min-w-[4.5rem]">{valid(l) ? inr(paise(Number(l.rate)) * parseQty(l.qty) / 100) : '—'}</div>
            </div>
          </div>
        ))}
        {!lines.length && <p className="text-error font-semibold">{t('printer.err.empty')}</p>}
        <div className="rounded-xl border border-line p-2">
          <div className="flex items-center justify-between gap-2"><span className="label !mb-0">🏷️ {t('bill.discount')} (₹)</span>
            <span className="flex gap-1">{[5, 10, 20].map((n) => <button key={n} type="button" className="chip border border-line bg-white !min-h-10 !px-3.5" onClick={() => pct(n)}>{n}%</button>)}</span></div>
          <input className={`input mt-1 text-right font-bold tabular-nums ${discount && (!money(discount) || discP > subP) ? '!border-error' : ''}`} inputMode="decimal" pattern="[0-9]*[.]?[0-9]*" placeholder="0"
            value={discount} onChange={(e) => setDiscount(e.target.value.replace(/[^\d.]/g, ''))} data-testid="edit-discount" />
          {discP > subP && <p className="text-xs text-error mt-1">{t('bill.discountTooBig')}</p>}
        </div>
        <dl className="grid grid-cols-[1fr_auto] gap-x-3 text-sm tabular-nums">
          <dt className="text-muted">{t('bill.subtotal')}</dt><dd className="text-right">{inr(subP / 100)}</dd>
          {discP > 0 && <><dt className="text-muted">{t('bill.discount')}</dt><dd className="text-right text-error">− {inr(discP / 100)}</dd></>}
          <dt className="font-bold text-base">{t('bill.payable')}</dt><dd className="text-right font-bold text-base">{inr(order.guest ? 0 : Math.max(0, subP - discP) / 100)}</dd>
        </dl>
        <p className="text-xs text-muted">{discountOnly ? t('bill.discountOnlyHelp') : t('bill.editHelp')}</p>
      </div>
    </Modal>
  );
}
