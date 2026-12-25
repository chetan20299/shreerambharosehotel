import { useRef } from 'react';
import { useI18n } from '../i18n';
import { addDays, istToday } from '../utils/format';

const LOCALE = { en: 'en-IN', gu: 'gu-IN', hi: 'hi-IN' } as const;

/**
 * Date selector that looks the same on every device: ◀ previous day · the date written out (tap → calendar) ·
 * next day ▶ (not past `max`) · "Today". The native date input stays hidden and only provides the calendar.
 */
export function DateStepper({ value, onChange, max = istToday(), label, testId }: { value: string; onChange: (d: string) => void; max?: string; label: string; testId?: string }) {
  const { t, lang } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const shown = new Date(`${value}T00:00:00Z`).toLocaleDateString(LOCALE[lang], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const open = () => { const el = input.current; if (!el) return; try { el.showPicker(); } catch { el.focus(); el.click(); } };
  const atMax = value >= max;
  return (
    <div>
      <span className="label">{label}</span>
      <div className="flex items-stretch gap-1.5" data-testid={testId}>
        <button type="button" className="btn-ghost bg-white !min-h-12 !px-3 shrink-0" onClick={() => onChange(addDays(value, -1))} aria-label={t('date.prev')}>◀</button>
        <button type="button" className="relative flex-1 min-w-0 rounded-xl border border-line bg-white px-3 min-h-12 font-bold text-base flex items-center justify-center gap-2 hover:border-primary"
          onClick={open} aria-label={`${label}: ${shown}`}>
          <span aria-hidden>📅</span><span className="leading-tight text-center">{shown}</span>
          <input ref={input} type="date" tabIndex={-1} aria-hidden className="absolute inset-0 opacity-0 pointer-events-none" max={max} value={value}
            onChange={(e) => { if (e.target.value) onChange(e.target.value > max ? max : e.target.value); }} />
        </button>
        <button type="button" className="btn-ghost bg-white !min-h-12 !px-3 shrink-0" disabled={atMax} onClick={() => onChange(addDays(value, 1))} aria-label={t('date.next')}>▶</button>
      </div>
      {value !== max && <button type="button" className="mt-1.5 text-sm font-semibold text-primary min-h-9" onClick={() => onChange(max)}>↺ {t('reports.today')}</button>}
    </div>
  );
}
