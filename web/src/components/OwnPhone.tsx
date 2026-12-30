import { useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import { idleTooLong, ownPhone, setOwnPhone, touched } from '../utils/device';

/** Admin on someone else's phone: asked once after the login; there the app logs out when it is not used for 10 minutes. */
export function OwnPhone({ onIdle }: { onIdle: () => void }) {
  const { t } = useI18n();
  const [own, setOwn] = useState(ownPhone);
  useEffect(() => {
    if (own !== '0') return;
    const look = () => { if (idleTooLong()) { try { localStorage.setItem('srbh.loggedOut', 'idle'); } catch { /* ignore */ } onIdle(); } };
    look(); // opened again after a long time
    let last = 0;
    const used = () => { if (Date.now() - last > 5000) { last = Date.now(); if (idleTooLong()) look(); else touched(); } };
    const id = setInterval(look, 15_000);
    addEventListener('pointerdown', used); addEventListener('keydown', used); document.addEventListener('visibilitychange', look);
    return () => { clearInterval(id); removeEventListener('pointerdown', used); removeEventListener('keydown', used); document.removeEventListener('visibilitychange', look); };
  }, [own]); // eslint-disable-line react-hooks/exhaustive-deps
  if (own !== null) return null;
  const say = (mine: boolean) => { setOwnPhone(mine); setOwn(mine ? '1' : '0'); };
  return (
    <div className="mb-4 rounded-2xl border-2 border-secondary bg-secondary-soft p-4" role="alertdialog" aria-label={t('own.title')} data-testid="own-phone">
      <b className="block text-lg">📱 {t('own.title')}</b>
      <p className="text-sm">{t('own.help')}</p>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:max-w-sm">
        <button type="button" className="btn-ghost bg-white !min-h-12" onClick={() => say(false)} data-testid="own-no">{t('own.no')}</button>
        <button type="button" className="btn-primary !min-h-12" onClick={() => say(true)} data-testid="own-yes">{t('own.yes')}</button>
      </div>
    </div>
  );
}
