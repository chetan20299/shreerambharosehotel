import { useAuth } from '../auth/AuthContext';
import { useI18n } from '../i18n';

const DEV = { name: 'Chetan Punani', phone: '+91 8490847492' };

/** "App developed by …". The contact number is shown to the admin only; waiters see just the name. */
export function DevCredit({ compact }: { compact?: boolean }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const admin = user?.role === 'admin';
  return (
    <div className={compact ? 'text-center text-xs text-muted' : 'text-sm'} data-testid="dev-credit">
      <span>{t('dev.by')} <b className="text-ink">{DEV.name}</b></span>
      {admin && (
        <span className={compact ? 'block' : 'block mt-1'}>📞 {t('dev.contact')}:{' '}
          <a href={`tel:${DEV.phone.replace(/\s/g, '')}`} className="font-semibold text-primary underline tabular-nums" data-testid="dev-phone">{DEV.phone}</a></span>
      )}
    </div>
  );
}
