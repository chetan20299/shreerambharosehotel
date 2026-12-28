import { useI18n } from '../i18n';
import { shiftHours, type Shift } from '../utils/shift';

/** Shift 1 / Shift 2 buttons with their hours. */
export function ShiftPick({ value, onChange, testId = 'shift' }: { value: Shift; onChange: (s: Shift) => void; testId?: string }) {
  const { t } = useI18n();
  return (
    <div><span className="label">{t('shift.which')}</span>
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('shift.which')}>
        {([1, 2] as const).map((n) => (
          <button key={n} type="button" role="radio" aria-checked={value === n} onClick={() => onChange(n)} data-testid={`${testId}-${n}`}
            className={`btn border !min-h-12 flex-col !gap-0 ${value === n ? 'bg-ink text-white border-ink' : 'bg-white border-line text-ink'}`}>
            <span>{n === 1 ? '☀️' : '🌙'} {t('shift.name', { n })}</span><span className="text-xs font-normal opacity-80">{shiftHours(n)}</span></button>
        ))}
      </div>
    </div>
  );
}
