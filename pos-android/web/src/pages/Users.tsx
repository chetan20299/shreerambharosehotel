import { useState } from 'react';
import { useAuth } from '../auth/AuthContext';
import { useI18n } from '../i18n';
import { useApi } from '../hooks';
import { api } from '../services/api';
import { Empty, Field, Modal, PageHeader, SkeletonList, useUi } from '../components/ui';
import type { Role, User } from '../types';

type Form = { id?: string; username: string; displayName: string; password: string; role: Role };

export default function UsersPage() {
  const { user: me } = useAuth();
  const { t } = useI18n();
  const { toast, confirm, errorText } = useUi();
  const { data, loading, error, reload } = useApi<User[]>('/users');
  const [form, setForm] = useState<Form | null>(null);

  const valid = form && form.displayName.trim() && (form.id || /^[a-z0-9._-]{3,32}$/.test(form.username)) && (form.id ? !form.password || form.password.length >= 8 : form.password.length >= 8);
  const save = async () => {
    if (!form) return;
    try {
      if (form.id) await api(`/users/${form.id}`, { method: 'PATCH', body: { displayName: form.displayName, role: form.role, ...(form.password ? { password: form.password } : {}) } });
      else { await api('/users', { method: 'POST', body: form }); toast(t('users.created'), 'success'); }
      if (form.id && form.password) toast(t('settings.passwordChanged'), 'success');
      setForm(null); void reload(true);
    } catch (e) { toast(errorText(e), 'error'); }
  };
  const setActive = async (u: User) => {
    if (u.active && !(await confirm({ title: t('users.disable'), message: t('users.disableConfirm', { name: u.displayName }), danger: true, confirmText: t('users.disable') }))) return;
    try { await api(`/users/${u.id}`, { method: 'PATCH', body: { active: !u.active } }); void reload(true); } catch (e) { toast(errorText(e), 'error'); }
  };
  const setMulti = async (u: User) => { try { await api(`/users/${u.id}`, { method: 'PATCH', body: { multi: !u.multi } }); void reload(true); } catch (e) { toast(errorText(e), 'error'); } };
  const remove = async (u: User) => {
    if (!(await confirm({ title: t('users.delete'), message: t('users.deleteConfirm', { name: `${u.displayName} (${u.username})` }), danger: true, confirmText: t('users.delete') }))) return;
    try { await api(`/users/${u.id}`, { method: 'DELETE' }); toast(t('users.deleted'), 'success'); void reload(true); } catch (e) { toast(errorText(e), 'error'); }
  };
  return (
    <div>
      <PageHeader title={t('users.title')} actions={<button className="btn-primary" onClick={() => setForm({ username: '', displayName: '', password: '', role: 'waiter' })} data-testid="add-user">+ {t('users.add')}</button>} />
      {loading && !data ? <SkeletonList rows={3} /> : error ? <Empty text={errorText(error)} onRetry={() => reload()} /> : (
        <div className="grid gap-2">
          {data?.map((u) => (
            <div key={u.id} className={`card p-3 flex flex-wrap items-center gap-2 ${u.active ? '' : 'opacity-60'}`}>
              <div className="flex-1 min-w-[12rem]">
                <div className="font-bold">{u.displayName} {u.id === me?.id && <span className="chip bg-accent-soft text-xs">{t('users.you')}</span>}</div>
                <div className="text-sm text-muted">{u.role === 'admin' ? t('users.admin') : t('users.waiter')} · {t('users.lastLogin')}: {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString('en-IN') : t('users.never')}</div>
                {u.deviceName && <div className="text-sm text-muted" data-testid={`phone-${u.username}`}>📱 {t('users.phone')}: <b className="text-ink">{u.deviceName}</b>{u.deviceAt ? ` · ${new Date(u.deviceAt).toLocaleString('en-IN')}` : ''}</div>}
                <dl className="mt-1 grid grid-cols-[auto_1fr] items-baseline gap-x-2 text-sm" data-testid={`password-${u.username}`}>
                  <dt>👤 {t('login.username')}:</dt><dd className="select-all font-mono text-base font-bold [overflow-wrap:anywhere]">{u.username}</dd>
                  <dt>🔑 {t('login.password')}:</dt><dd className={u.password ? 'select-all font-mono text-base font-bold [overflow-wrap:anywhere]' : 'text-muted'}>{u.password || t('users.noPassword')}</dd>
                </dl>
              </div>
              <button className="btn-ghost !min-h-10" onClick={() => setForm({ id: u.id, username: u.username, displayName: u.displayName, password: '', role: u.role })}>{t('users.editPassword')}</button>
              {u.id !== me?.id && <button className={`btn-ghost !min-h-10 ${u.active ? 'text-error' : 'text-success'}`} onClick={() => setActive(u)}>{u.active ? t('users.disable') : t('users.enable')}</button>}
              {u.id !== me?.id && <button className="btn-ghost !min-h-10 text-error" onClick={() => remove(u)} data-testid={`delete-user-${u.username}`}>🗑 {t('users.delete')}</button>}
              {u.role !== 'admin' && <label className="flex min-h-11 w-full cursor-pointer items-center gap-3 border-t border-line pt-2">
                <span className="min-w-0 flex-1 text-sm"><b className="block">{t('users.multi')}</b><span className="text-muted">{t('users.multiHelp')}</span></span>
                <input type="checkbox" role="switch" className="switch" checked={!!u.multi} onChange={() => void setMulti(u)} data-testid={`multi-${u.username}`} /></label>}
            </div>
          ))}
        </div>
      )}

      <Modal open={!!form} onClose={() => setForm(null)} title={form?.id ? t('users.edit') : t('users.add')}
        footer={<><button className="btn-ghost" onClick={() => setForm(null)}>{t('common.cancel')}</button><button className="btn-primary" disabled={!valid} onClick={save} data-testid="user-save">{t('common.save')}</button></>}>
        {form && <>
          <Field label={t('login.username')}><input className="input" name="new-username" disabled={!!form.id} autoCapitalize="none" value={form.username}
            onChange={(e) => setForm({ ...form, username: e.target.value.toLowerCase().replace(/\s/g, '') })} placeholder="ramesh" /></Field>
          <Field label={t('common.name')}><input className="input" name="display-name" maxLength={60} value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} /></Field>
          <Field label={form.id ? t('users.newPassword') : t('login.password')} hint="8+">
            <input className="input" name="new-password" type="text" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></Field>
          <Field label={t('users.role')}>
            <select className="input" value={form.role} disabled={form.id === me?.id} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
              <option value="waiter">{t('users.waiter')}</option><option value="admin">{t('users.admin')}</option>
            </select>
          </Field>
        </>}
      </Modal>

    </div>
  );
}
