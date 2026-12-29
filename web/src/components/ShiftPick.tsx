import { useI18n } from '../i18n';
import { shiftHours, shiftIcon, shiftName, useShifts, type Shift } from '../utils/shift';

/** One button per shift with its hours. `also`: removed shifts that still have bills on the shown day. */
export function ShiftPick({ value, onChange, also = [], testId = 'shift' }: { value: Shift; onChange: (s: Shift) => void; also?: Shift[]; testId?: string }) {
  const { t } = useI18n();
  const list = useShifts().map((s) => s.id);
  const all = [...list, ...[...new Set(also)].filter((n) => !list.includes(n)).sort((a, b) => a - b)];
  return (
    <div><span className="label">{t('shift.which')}</span>
      <div className={`grid gap-2 ${all.length === 1 ? '' : all.length % 3 === 0 ? 'grid-cols-3' : 'grid-cols-2'}`} role="radiogroup" aria-label={t('shift.which')}>
        {all.map((n) => (
          <button key={n} type="button" role="radio" aria-checked={value === n} onClick={() => onChange(n)} data-testid={`${testId}-${n}`}
            className={`btn border !min-h-12 min-w-0 flex-col !gap-0 !px-1 ${value === n ? 'bg-ink text-white border-ink' : 'bg-white border-line text-ink'}`}>
            <span className="max-w-full truncate">{shiftIcon(n)} {shiftName(t, n)}</span><span className="text-[11px] font-normal leading-tight opacity-80 sm:text-xs">{shiftHours(n)}</span></button>
        ))}
      </div>
    </div>
  );
}
