import { useState } from 'react';
import { useI18n } from '../i18n';
import { useApi } from '../hooks';
import { api } from '../services/api';
import { Empty, Field, Modal, PageHeader, SkeletonList, useUi } from '../components/ui';
import { inr } from '../utils/format';
import { inHall, priceFor, type MenuCategory, type MenuData, type MenuItem } from '../types';

/** priceText = Non-AC hall price, acText = AC hall price; each hall can also hide the item. */
type ItemForm = Omit<MenuItem, 'id' | 'price' | 'acPrice'> & { id?: string; priceText: string; acText: string };
const money = (s: string) => /^\d+(\.\d{1,2})?$/.test(s) && Number(s) > 0 && Number(s) <= 100000;

export default function MenuPage() {
  const { t } = useI18n();
  const { toast, confirm, errorText } = useUi();
  const { data, loading, error, reload } = useApi<MenuData>('/menu');
  const [form, setForm] = useState<ItemForm | null>(null);
  const [catForm, setCatForm] = useState<Partial<MenuCategory> | null>(null);
  const [filter, setFilter] = useState('');
  const cats = data?.categories ?? [];

  const hallsOk = (f: ItemForm) => !(f.hideAc && f.hideNonac) && (f.type === 'custom' || ((f.hideNonac || money(f.priceText)) && (f.hideAc || money(f.acText))));
  const valid = !!form?.name.trim() && !!form.categoryId && hallsOk(form);
  const save = async () => {
    if (!form) return;
    const { id, priceText, acText, ...rest } = form;
    const custom = rest.type === 'custom';
    // price = Non-AC price (or the AC price when the item is AC-only); acPrice = AC price.
    const nonac = Number(priceText), ac = Number(acText);
    const payload = { ...rest, hideAc: !!rest.hideAc, hideNonac: !!rest.hideNonac, sort: Number(rest.sort) || 0,
      price: custom ? 0 : rest.hideNonac ? ac : nonac, acPrice: custom || rest.hideAc ? null : ac };
    try {
      await api(id ? `/menu/${id}` : '/menu', { method: id ? 'PATCH' : 'POST', body: payload });
      toast(t('common.saved'), 'success'); setForm(null); void reload(true);
    } catch (e) { toast(errorText(e), 'error'); }
  };
  const patchItem = async (m: MenuItem, body: Partial<MenuItem>) => {
    try { await api(`/menu/${m.id}`, { method: 'PATCH', body }); void reload(true); } catch (e) { toast(errorText(e), 'error'); }
  };
  const removeItem = async (m: MenuItem) => {
    if (!(await confirm({ title: t('menu.deleteConfirm', { name: m.name }), danger: true, confirmText: t('common.delete') }))) return;
    try { await api(`/menu/${m.id}`, { method: 'DELETE' }); void reload(true); } catch (e) { toast(errorText(e), 'error'); }
  };
  const saveCat = async () => {
    const c = catForm!;
    try {
      await api(c.id ? `/menu/categories/${c.id}` : '/menu/categories', { method: c.id ? 'PATCH' : 'POST', body: { name: c.name, sort: Number(c.sort ?? 100), active: c.active ?? true } });
      setCatForm(null); void reload(true);
    } catch (e) { toast(errorText(e), 'error'); }
  };
  const toggleCat = async (c: MenuCategory) => {
    try { await api(`/menu/categories/${c.id}`, { method: 'PATCH', body: { active: !c.active } }); void reload(true); } catch (e) { toast(errorText(e), 'error'); }
  };
  const deleteCat = async () => {
    const c = catForm!;
    if (!(await confirm({ title: t('menu.deleteCategoryConfirm', { name: c.name ?? '' }), danger: true, confirmText: t('common.delete') }))) return;
    try { await api(`/menu/categories/${c.id}`, { method: 'DELETE' }); setCatForm(null); void reload(true); } catch (e) { toast(errorText(e), 'error'); }
  };

  const items = (data?.items ?? []).filter((m) => !filter || m.categoryId === filter);
  const newItem = (): ItemForm => ({ name: '', priceText: '', acText: '', hideAc: false, hideNonac: false, type: 'fixed', isThali: false, active: true, description: '', sort: 100, categoryId: filter || cats[0]?.id || '' });
  const hallPrice = (m: MenuItem, h: 'ac' | 'nonac') => (!inHall(m, h) ? t('menu.hiddenHere') : m.type === 'custom' ? t('menu.custom') : inr(priceFor(m, h)));

  return (
    <div>
      <PageHeader title={t('menu.title')} actions={<button className="btn-primary" disabled={!cats.length} onClick={() => setForm(newItem())}>+ {t('menu.add')}</button>} />
      <p className="text-sm text-muted mb-3">ℹ️ {t('menu.priceNote')}</p>
      {loading && !data ? <SkeletonList rows={6} /> : error ? <Empty text={errorText(error)} onRetry={() => reload()} /> : (
        <>
          <section className="card p-3 mb-4">
            <div className="flex items-center justify-between gap-2 mb-2">
              <h2 className="font-bold">{t('menu.categories')}</h2>
              <button className="btn-ghost !min-h-10" onClick={() => setCatForm({ name: '', sort: (cats.at(-1)?.sort ?? 0) + 10, active: true })} data-testid="add-category">+ {t('menu.addCategory')}</button>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {cats.map((c) => (
                <div key={c.id} className={`rounded-xl border p-2 flex items-center gap-2 ${c.active ? 'border-line' : 'border-dashed border-muted/40 bg-bg'}`}>
                  <button className="flex-1 min-w-0 text-left" onClick={() => setFilter(filter === c.id ? '' : c.id)}>
                    <div className={`font-semibold ${filter === c.id ? 'text-primary' : ''}`}>{c.name} <span className="text-muted text-sm">({(data?.items ?? []).filter((m) => m.categoryId === c.id).length})</span></div>
                    <div className={`text-xs ${c.active ? 'text-success' : 'text-muted'}`}>{c.active ? `👁️ ${t('menu.categoryVisible')}` : `🚫 ${t('menu.categoryHidden')}`}</div>
                  </button>
                  <button role="switch" aria-checked={c.active} aria-label={c.name} onClick={() => toggleCat(c)} data-testid={`toggle-cat-${c.id}`}
                    className={`relative h-10 w-[4.25rem] shrink-0 rounded-full transition ${c.active ? 'bg-success' : 'bg-line'}`}>
                    <span className={`absolute top-1 h-8 w-8 rounded-full bg-white shadow transition-all ${c.active ? 'left-[2.25rem]' : 'left-1'}`} />
                  </button>
                  <button className="btn-ghost !min-h-10 !px-3" onClick={() => setCatForm(c)} aria-label={t('menu.editCategory')}>✏️</button>
                </div>
              ))}
            </div>
          </section>

          {!items.length ? <Empty text={t('menu.noItems')} /> : (
            <div className="grid gap-2">
              {items.map((m) => {
                const cat = cats.find((c) => c.id === m.categoryId);
                return (
                  <div key={m.id} className={`card p-3 flex flex-wrap items-center gap-3 ${m.active && cat?.active ? '' : 'opacity-60'}`}>
                    <div className="flex-1 min-w-[12rem]">
                      <div className="font-bold">{m.name} {m.isThali && <span aria-hidden>🍽️</span>}</div>
                      <div className="text-sm text-muted">
                        {cat?.name ?? '—'} · ❄️ {t('hall.ac')}: <b className={inHall(m, 'ac') ? 'text-ink' : ''}>{hallPrice(m, 'ac')}</b> · 🌀 {t('hall.nonac')}: <b className={inHall(m, 'nonac') ? 'text-ink' : ''}>{hallPrice(m, 'nonac')}</b>
                      </div>
                    </div>
                    <button className={`chip !min-h-10 ${m.active ? 'bg-success/15 text-success' : 'bg-line text-muted'}`} onClick={() => patchItem(m, { active: !m.active })}>{m.active ? t('common.active') : t('common.inactive')}</button>
                    <button className="btn-ghost !min-h-10" data-testid={`edit-${m.id}`}
                      onClick={() => setForm({ ...m, priceText: m.type === 'custom' || m.hideNonac ? '' : String(m.price), acText: m.type === 'custom' || m.hideAc ? '' : String(priceFor(m, 'ac')) })}>{t('common.edit')}</button>
                    <button className="btn-ghost !min-h-10 text-error" onClick={() => removeItem(m)}>{t('common.delete')}</button>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      <Modal open={!!form} onClose={() => setForm(null)} title={form?.id ? t('menu.edit') : t('menu.add')}
        footer={<><button className="btn-ghost" onClick={() => setForm(null)}>{t('common.cancel')}</button><button className="btn-primary" disabled={!valid} onClick={save} data-testid="menu-save">{t('common.save')}</button></>}>
        {form && <>
          <Field label={t('common.name')} hint={t('menu.nameEnglish')}><input className="input" maxLength={60} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-x-3">
            <Field label={t('menu.category')}>
              <select className="input" value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
                {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label={t('menu.type')}>
              <select className="input" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as MenuItem['type'] })}>
                <option value="fixed">{t('menu.fixed')}</option><option value="custom">{t('menu.custom')}</option>
              </select>
            </Field>
          </div>
          {/* Each hall: shown or hidden + its own price */}
          <span className="label">{t('menu.perHall')}</span>
          <div className="grid gap-2 sm:grid-cols-2 mb-3" data-testid="menu-halls">
            {(['ac', 'nonac'] as const).map((h) => {
              const hidden = h === 'ac' ? !!form.hideAc : !!form.hideNonac;
              const text = h === 'ac' ? form.acText : form.priceText;
              const setText = (v: string) => setForm(h === 'ac' ? { ...form, acText: v } : { ...form, priceText: v });
              return (
                <div key={h} className={`rounded-xl border p-3 ${hidden ? 'border-dashed border-line bg-bg' : 'border-line bg-white'}`}>
                  <label className="flex items-center justify-between gap-2 font-semibold min-h-10">
                    <span>{h === 'ac' ? '❄️' : '🌀'} {t(`hall.${h}`)}</span>
                    <span className="flex items-center gap-2 text-sm font-normal">{hidden ? t('menu.hiddenHere') : t('menu.shownHere')}
                      <input type="checkbox" className="h-5 w-5 accent-primary" checked={!hidden} data-testid={`menu-show-${h}`}
                        onChange={(e) => setForm(h === 'ac' ? { ...form, hideAc: !e.target.checked } : { ...form, hideNonac: !e.target.checked })} /></span>
                  </label>
                  {form.type === 'fixed' && !hidden && (
                    <div className="relative mt-1">
                      <span aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 text-muted">₹</span>
                      <input className={`input pl-7 font-bold tabular-nums ${text && !money(text) ? '!border-error' : ''}`} inputMode="decimal" pattern="[0-9]*[.]?[0-9]*" placeholder="0"
                        aria-label={`${t(`hall.${h}`)} ${t('common.price')}`} value={text} data-testid={h === 'ac' ? 'menu-price-ac' : 'menu-price'}
                        onChange={(e) => setText(e.target.value.replace(/[^\d.]/g, ''))} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {form.hideAc && form.hideNonac && <p className="text-sm text-error -mt-2 mb-3">{t('menu.oneHall')}</p>}
          <Field label={`${t('common.description')} (${t('common.optional')})`}><input className="input" maxLength={200} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
          <Field label={t('menu.sort')}><input className="input" type="number" inputMode="numeric" pattern="[0-9]*" value={form.sort} onChange={(e) => setForm({ ...form, sort: Number(e.target.value) })} /></Field>
          <label className="flex items-center gap-3 min-h-12"><input type="checkbox" className="h-5 w-5 accent-primary" checked={form.isThali} onChange={(e) => setForm({ ...form, isThali: e.target.checked })} />{t('menu.isThali')}</label>
          <label className="flex items-center gap-3 min-h-12"><input type="checkbox" className="h-5 w-5 accent-primary" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />{t('common.active')}</label>
        </>}
      </Modal>

      <Modal open={!!catForm} onClose={() => setCatForm(null)} title={catForm?.id ? t('menu.editCategory') : t('menu.addCategory')}
        footer={<>{catForm?.id && <button className="btn-danger mr-auto" onClick={deleteCat}>{t('common.delete')}</button>}
          <button className="btn-ghost" onClick={() => setCatForm(null)}>{t('common.cancel')}</button>
          <button className="btn-primary" disabled={!catForm?.name?.trim()} onClick={saveCat} data-testid="category-save">{t('common.save')}</button></>}>
        {catForm && <>
          <Field label={t('common.name')} hint={t('menu.nameEnglish')}><input className="input" maxLength={40} value={catForm.name ?? ''} placeholder="Punjabi" onChange={(e) => setCatForm({ ...catForm, name: e.target.value })} /></Field>
          <Field label={t('menu.sort')}><input className="input" type="number" inputMode="numeric" pattern="[0-9]*" value={catForm.sort ?? 100} onChange={(e) => setCatForm({ ...catForm, sort: Number(e.target.value) })} /></Field>
          <label className="flex items-center gap-3 min-h-12"><input type="checkbox" className="h-5 w-5 accent-primary" checked={catForm.active ?? true} onChange={(e) => setCatForm({ ...catForm, active: e.target.checked })} />{t('menu.categoryVisible')}</label>
        </>}
      </Modal>
    </div>
  );
}
