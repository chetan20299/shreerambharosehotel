import { useState, type FormEvent } from 'react';
import { useI18n } from '../i18n';
import { useApi } from '../hooks';
import { api } from '../services/api';
import { Field, Spinner, useUi } from './ui';
import type { ApkUpdate } from '../utils/apkUpdate';

/** Admin: publish a new Android app by pasting its Google Drive link. Every installed app then shows "New app version". */
export function PublishApk({ onSaved }: { onSaved?: () => void }) {
  const { t } = useI18n();
  const { toast, errorText } = useUi();
  const { data, reload } = useApi<ApkUpdate | null>('/apk-update');
  const [url, setUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setSaving(true);
    try { await api('/apk-update', { method: 'PUT', body: { url: url.trim() } }); toast(t('apk.published'), 'success'); setUrl(''); void reload(true); onSaved?.(); }
    catch (err) { toast(errorText(err), 'error'); } finally { setSaving(false); }
  };
  return (
    <form onSubmit={submit} data-testid="apk-publish">
      <Field label={t('apk.link')}>
        <input className="input" type="url" required autoComplete="off" placeholder="https://drive.google.com/file/d/…" value={url} onChange={(e) => setUrl(e.target.value)} data-testid="apk-url" /></Field>
      <button className="btn-primary w-full" disabled={saving || !url.trim()} data-testid="apk-save">{saving ? <Spinner /> : '📤'} {t('apk.publishBtn')}</button>
      <p className="mt-2 text-xs text-muted">{t('apk.publishHelp')}</p>
      {data && <p className="mt-2 rounded-xl bg-bg px-3 py-2 text-sm [overflow-wrap:anywhere]" data-testid="apk-current"><b>{t('apk.latest')}: {data.versionName}</b><br />
        <a className="text-primary underline" href={data.url} target="_blank" rel="noreferrer">{data.url}</a></p>}
    </form>
  );
}
