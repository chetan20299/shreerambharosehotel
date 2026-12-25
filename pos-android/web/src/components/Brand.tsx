import { useId } from 'react';
import { useI18n } from '../i18n';

/**
 * Hotel logo: a round badge with the name written in a circle — "SHREE RAM BHAROSE" along the top,
 * "HINDU HOTEL" along the bottom (same artwork as branding/generate.mjs → app icons, favicon, splash).
 * `animated`: the lettering ring turns slowly (startup / loaders).
 */
export function LogoMark({ size = 64, animated = false }: { size?: number; animated?: boolean }) {
  const gold = '#E2A62B', cream = '#FBF6EE', saffron = '#B4441B';
  const id = useId().replace(/:/g, '');
  return (
    <svg viewBox="0 0 512 512" width={size} height={size} aria-hidden="true" className={animated ? 'logo-anim' : undefined}>
      <defs>
        <path id={`${id}t`} d="M80 256 A176 176 0 0 1 432 256" />
        <path id={`${id}b`} d="M44 256 A212 212 0 0 0 468 256" />
      </defs>
      <circle cx="256" cy="256" r="250" fill={saffron} />
      <circle cx="256" cy="256" r="236" fill="none" stroke={gold} strokeWidth="6" />
      <circle cx="256" cy="256" r="148" fill="none" stroke={gold} strokeWidth="5" />
      <g className="logo-text" fontFamily="'Rozha One', Georgia, serif" fontWeight="400">
        <text fontSize="47" fill={cream} letterSpacing="3"><textPath href={`#${id}t`} startOffset="50%" textAnchor="middle">SHREE RAM BHAROSE</textPath></text>
        <text fontSize="44" fill={gold} letterSpacing="5"><textPath href={`#${id}b`} startOffset="50%" textAnchor="middle">★ HINDU HOTEL ★</textPath></text>
      </g>
      <circle cx="256" cy="256" r="132" fill={cream} />
      {/* centre ornament (no artwork): a gold lotus-star */}
      <g fill={gold}>
        <path d="M256 160 L272 240 L352 256 L272 272 L256 352 L240 272 L160 256 L240 240 Z" />
        <circle cx="256" cy="256" r="22" fill={saffron} />
        <circle cx="256" cy="256" r="10" fill={cream} />
      </g>
    </svg>
  );
}

export function Wordmark({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  return (
    <div className="flex items-center gap-2 min-w-0">
      <LogoMark size={compact ? 36 : 48} />
      <div className="min-w-0">
        <div className="font-display text-lg leading-tight text-ink">{t('app.name')}</div>
        <div className="text-xs font-bold tracking-wider text-secondary uppercase">{t('app.tagline')}</div>
      </div>
    </div>
  );
}

/**
 * Hotel loading animation: a thali whose katoris fill one by one, rotli on the side, steam rising and the plate
 * gently bobbing — used instead of a plain "Loading…" everywhere (startup, pages, lists, exports, printing).
 */
export function ThaliLoader({ size = 120 }: { size?: number }) {
  return (
    <svg viewBox="0 0 160 120" width={size} height={size * 0.75} aria-hidden="true" className="thali-loader">
      <g className="tl-steam" fill="none" stroke="#C9B8A4" strokeWidth="4" strokeLinecap="round">
        <path d="M64 40 c-6 -8 6 -14 0 -24" /><path d="M80 36 c-6 -8 6 -16 0 -28" /><path d="M96 40 c-6 -8 6 -14 0 -24" />
      </g>
      <g className="tl-plate">
        <ellipse cx="80" cy="84" rx="66" ry="24" fill="#E2A62B" />
        <ellipse cx="80" cy="81" rx="58" ry="19" fill="#F3CB6B" />
        <ellipse cx="80" cy="81" rx="50" ry="15" fill="#FBF6EE" />
        <ellipse className="tl-k tl-k1" cx="54" cy="78" rx="12" ry="6" fill="#B4441B" />
        <ellipse className="tl-k tl-k2" cx="80" cy="73" rx="12" ry="6" fill="#E2A62B" stroke="#C98B12" strokeWidth="2" />
        <ellipse className="tl-k tl-k3" cx="106" cy="78" rx="12" ry="6" fill="#1F5F4A" />
        <ellipse className="tl-k tl-k4" cx="80" cy="88" rx="16" ry="6" fill="#E9D3A6" stroke="#C9A96E" strokeWidth="2" />
      </g>
    </svg>
  );
}

/** Branded loader used for startup, login, dashboard, menu, export and printing states. */
export function Loader({ label, full = false }: { label?: string; full?: boolean }) {
  const body = (
    <div role="status" aria-live="polite" className="flex flex-col items-center gap-2 p-6 text-muted" data-testid="loader">
      {full && <LogoMark size={88} animated />}
      <ThaliLoader size={full ? 140 : 120} />
      {label && <div className="font-semibold text-center text-ink/80">{label.replace(/…$|\.\.\.$/, '')}<span className="loader-dots" aria-hidden /></div>}
    </div>
  );
  // Always in the centre of the screen (phone, tablet, laptop). `full`: startup / blocking work — covers the app.
  return full
    ? <div className="fixed inset-0 z-50 grid place-items-center bg-bg/95">{body}</div>
    : <div className="fixed inset-0 md:left-[var(--sidebar-w,0px)] z-10 grid place-items-center bg-bg/90 pb-[var(--bottom-bar,0px)] pt-16" aria-busy="true">{body}</div>;
}
