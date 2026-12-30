import { useState } from 'react';
import { useAuth } from '../auth/AuthContext';
import { useI18n } from '../i18n';
import { useApi } from '../hooks';
import { api } from '../services/api';
import { Field, Modal, Spinner, useUi } from './ui';
import { inr, ampm } from '../utils/format';
import { orderShiftName, orderBy, orderHall } from '../utils/shift';
import { isOrderNo, mergeKeeper, orderNumbers } from '../../../functions/src/orders';
import type { Order } from '../types';

/** Merge other bills into one (orders made separately by mistake). The lowest order number stays. */
export function MergeBills({ order, onClose, onDone }: { order: Order; onClose: () => void; onDone: (o: Order) => void }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const { toast, errorText } = useUi();
  const { data, loading, error } = useApi<{ orders: Order[] }>('/orders', { from: order.date, to: order.date, limit: '100' }); // newest 100 bills (each one read counts)
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [saving, setSaving] = useState(false);
  const nums = orderNumbers(q);
  // Same kind of bill only (hall, table/parcel, guest); printed ones only for the admin.
  const others = (data?.orders ?? []).filter((o) => o.id !== order.id && o.date === order.date && o.status !== 'cancelled' && (o.priceCategory ?? 'nonac') === (order.priceCategory ?? 'nonac')
    && !!o.guest === !!order.guest && !!o.parcel === !!order.parcel && (user?.role === 'admin' || (o.status === 'confirmed' && !(o.printCount ?? 0))));
  const shown = nums.length ? others.filter((o) => nums.some((n) => isOrderNo(o, n))) : others;
  const all = [order, ...others.filter((o) => picked.has(o.id))];
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const save = async () => {
    setSaving(true);
    try {
      const r = await api<Order>(`/orders/${order.id}/merge`, { method: 'POST', noQueue: true, body: { orders: [...picked], tables: [] } });
      toast(t('bill.mergeDone', { n: r.billNo }), 'success'); onDone(r);
    } catch (e) { toast(errorText(e), 'error'); } finally { setSaving(false); }
  };
  return (
    <Modal open onClose={() => !saving && onClose()} title={`🔗 ${t('bill.merge')} · ${t('bill.billNo')} ${order.billNo}`}
      footer={<>
        {picked.size > 0 && <div className="w-full rounded-xl bg-primary-soft px-3 py-2 text-sm font-bold" data-testid="merge-bills-result">
          {t('bill.mergeResult', { n: mergeKeeper(all).billNo, amount: inr(all.reduce((s, o) => s + Math.round(o.total * 100), 0) / 100) })}</div>}
        <button className="btn-ghost" disabled={saving} onClick={onClose}>{t('common.cancel')}</button>
        <button className="btn-primary" disabled={saving || !picked.size} onClick={save} data-testid="merge-bills-save">{saving ? <Spinner /> : '🔗'} {t('tables.mergeShort')}{picked.size ? ` (${picked.size + 1})` : ''}</button></>}>
      <p className="text-sm text-muted mb-3">{t('bill.mergeHelp')}</p>
      <input className="input mb-3 tabular-nums" inputMode="text" autoComplete="off" value={q} placeholder={t('close.searchPh')} aria-label={t('close.searchPh')} onChange={(e) => setQ(e.target.value.toUpperCase().replace(/[^\dS-]+/g, ' ').trimStart())} data-testid="merge-bills-search" />
      {loading && !data ? <div className="py-4 text-center"><Spinner /></div> : error ? <p className="font-semibold text-error">{errorText(error)}</p> : !shown.length ? <p className="text-center text-muted">{t('bill.mergeNone')}</p> : (
        <ul className="divide-y divide-line rounded-xl border border-line bg-white">
          {shown.map((o) => (
            <li key={o.id}><label className="flex min-h-14 cursor-pointer items-center gap-3 px-3 py-1" data-testid={`merge-bill-${o.billNo}`}>
              <input type="checkbox" className="h-6 w-6 shrink-0 accent-primary" checked={picked.has(o.id)} onChange={() => toggle(o.id)} />
              <span className="min-w-0 flex-1"><b>{t('bill.billNo')} {o.billNo}</b>
                <span className="block text-xs text-muted">{[orderShiftName(t, o), ampm(o.time), orderHall(t, o), o.tableLabel && `${t('common.table')} ${o.tableLabel}`, orderBy(t, o), (o.printCount ?? 0) > 0 && '🖨️'].filter(Boolean).join(' · ')}</span></span>
              <b className="shrink-0 tabular-nums">{inr(o.total)}</b></label></li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

/** Split a bill: choose how many of each item move to a new bill (next order number). */
export function SplitBill({ order, onClose, onDone }: { order: Order; onClose: () => void; onDone: (o: Order) => void }) {
  const { t } = useI18n();
  const { toast, errorText } = useUi();
  const [take, setTake] = useState<number[]>(() => order.items.map(() => 0));
  const [name, setName] = useState('');
  const names = order.tableLabel.split('+'), tables = (order.tableIds ?? []).length > 1 ? order.tableIds!.map((id, i) => ({ id, label: names[i] ?? '?' })) : [];
  const [table, setTable] = useState(tables.at(-1)?.id ?? '');
  const [key] = useState(() => crypto.randomUUID()); // same key on a retry → never two new bills
  const [saving, setSaving] = useState(false);
  const total = (q: (i: number) => number) => order.items.reduce((s, x, i) => s + Math.round(x.unitPrice * 100) * q(i), 0) / 100;
  const moved = take.reduce((s, n) => s + n, 0), left = order.items.reduce((s, x) => s + x.quantity, 0) - moved;
  const save = async () => {
    setSaving(true);
    try {
      const r = await api<{ order: Order; created: Order }>(`/orders/${order.id}/split`, { method: 'POST', noQueue: true, body: { idempotencyKey: key, take, tableId: table || undefined, seatName: name.trim() || undefined } });
      toast(t('bill.splitDone', { n: r.created.billNo, amount: inr(r.created.total) }), 'success'); onDone(r.order);
    } catch (e) { toast(errorText(e), 'error'); } finally { setSaving(false); }
  };
  const step = (i: number, d: number) => setTake((a) => a.map((n, k) => (k === i ? Math.max(0, Math.min(order.items[i]!.quantity, n + d)) : n)));
  return (
    <Modal open onClose={() => !saving && onClose()} title={`✂ ${t('bill.split')} · ${t('bill.billNo')} ${order.billNo}`}
      footer={<><button className="btn-ghost" disabled={saving} onClick={onClose}>{t('common.cancel')}</button>
        <button className="btn-primary" disabled={saving || !moved || !left} onClick={save} data-testid="split-save">{saving ? <Spinner /> : '✂'} {t('bill.split')}</button></>}>
      <p className="text-sm text-muted mb-3">{t('bill.splitHelp')}</p>
      <ul className="divide-y divide-line rounded-xl border border-line bg-white" data-testid="split-items">
        {order.items.map((x, i) => (
          <li key={i} className="flex items-center gap-2 px-3 py-2">
            <span className="min-w-0 flex-1 text-sm"><b>{x.name}</b>{x.description ? ` · ${x.description}` : ''}<span className="block text-xs text-muted tabular-nums">{inr(x.unitPrice)} × {x.quantity}</span></span>
            <button type="button" className="btn-ghost !min-h-11 !min-w-11 !px-0 text-xl" disabled={!take[i]} onClick={() => step(i, -1)} aria-label={`${x.name} −`} data-testid={`split-minus-${i}`}>−</button>
            <b className="w-7 text-center tabular-nums" data-testid={`split-qty-${i}`}>{take[i]}</b>
            <button type="button" className="btn-ghost !min-h-11 !min-w-11 !px-0 text-xl" disabled={take[i]! >= x.quantity} onClick={() => step(i, 1)} aria-label={`${x.name} +`} data-testid={`split-plus-${i}`}>+</button>
          </li>
        ))}
      </ul>
      {tables.length > 0 && <div className="mt-3"><span className="label">{t('bill.splitTable')}</span>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('bill.splitTable')}>
          {tables.map((tb) => <button key={tb.id} type="button" role="radio" aria-checked={table === tb.id} onClick={() => setTable(tb.id)} data-testid={`split-table-${tb.label}`}
            className={`chip border !min-h-11 !px-4 font-bold ${table === tb.id ? 'bg-ink text-white border-ink' : 'bg-white border-line'}`}>{tb.label}</button>)}
        </div></div>}
      <div className="mt-3"><Field label={`${t('tables.seatName')} (${t('common.optional')})`}><input className="input" maxLength={30} value={name} onChange={(e) => setName(e.target.value)} /></Field></div>
      <div className="grid grid-cols-2 gap-2 text-sm tabular-nums">
        <div className="rounded-xl bg-bg px-3 py-2">{t('bill.billNo')} {order.billNo}<b className="block text-base">{inr(total((i) => order.items[i]!.quantity - take[i]!))}</b></div>
        <div className="rounded-xl bg-primary-soft px-3 py-2">{t('bill.splitNew')}<b className="block text-base" data-testid="split-new-total">{inr(total((i) => take[i]!))}</b></div>
      </div>
    </Modal>
  );
}
