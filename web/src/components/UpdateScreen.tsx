import { useEffect, useState, type ReactNode } from 'react';
import { useI18n } from '../i18n';
import { usePrinter } from '../printing/printer';
import { appVersion, installUpdate, liveVersion, reloadApp, showUpdate, useUpdateScreen } from '../utils/appUpdate';

const Marigold = ({ x, y, r = 9, light }: { x: number; y: number; r?: number; light?: boolean }) => (
  <g transform={`translate(${x} ${y})`}>
    {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => <circle key={a} cx={Math.cos(a * Math.PI / 180) * r * 0.62} cy={Math.sin(a * Math.PI / 180) * r * 0.62} r={r * 0.42} fill={light ? '#F3B63A' : '#E8791C'} />)}
    <circle r={r * 0.5} fill={light ? '#E8791C' : '#F3B63A'} />
  </g>
);

/** A phone fills up with the new version while a thali drops into it; marigolds circle around. `pct` = how full. Done: a tick. */
function UpdateArt({ pct, done }: { pct: number; done?: boolean }) {
  const ring = 2 * Math.PI * 88, y = 164 - 108 * pct / 100;
  return (
    <svg viewBox="0 0 240 240" className="mx-auto h-56 w-56 sm:h-64 sm:w-64" aria-hidden>
      <circle className="up-glow" cx="120" cy="120" r="78" fill={done ? '#CDE9D6' : '#FBE3C0'} />
      <circle cx="120" cy="120" r="88" fill="none" stroke="#EADFCB" strokeWidth="8" />
      <circle cx="120" cy="120" r="88" fill="none" stroke={done ? '#2E7D4F' : '#B4441B'} strokeWidth="8" strokeLinecap="round" strokeDasharray={ring} strokeDashoffset={ring * (1 - (done ? 100 : pct) / 100)} transform="rotate(-90 120 120)" className="up-ring" />
      <g className="up-orbit">{[0, 60, 120, 180, 240, 300].map((a, i) => <Marigold key={a} x={120 + 106 * Math.cos(a * Math.PI / 180)} y={120 + 106 * Math.sin(a * Math.PI / 180)} light={i % 2 === 1} />)}</g>
      <rect x="82" y="50" width="76" height="140" rx="14" fill="#2B1D14" />
      <clipPath id="up-screen"><rect x="88" y="58" width="64" height="120" rx="7" /></clipPath>
      <g clipPath="url(#up-screen)">
        <rect x="88" y="58" width="64" height="120" fill="#FBF6EE" />
        {done ? <rect x="88" y="58" width="64" height="120" fill="#2E7D4F" /> : (
          <>
            <g className="up-level" style={{ transform: `translateY(${y}px)` }}>
              <path className="up-wave" d="M40 8 q12 -10 24 0 t24 0 t24 0 t24 0 t24 0 t24 0 t24 0 V140 H40 Z" fill="#E2A62B" />
              <path className="up-wave up-wave2" d="M40 12 q12 -10 24 0 t24 0 t24 0 t24 0 t24 0 t24 0 t24 0 V140 H40 Z" fill="#B4441B" opacity=".8" />
            </g>
            <g className="up-drop">
              <circle cx="120" cy="112" r="23" fill="#fff" stroke="#8A3214" strokeWidth="2.5" /><circle cx="120" cy="112" r="17" fill="#FBF6EE" stroke="#E2A62B" strokeWidth="2" />
              <circle cx="112" cy="106" r="5.5" fill="#D97706" /><circle cx="127" cy="106" r="5.5" fill="#1F5F4A" /><circle cx="120" cy="119" r="6.5" fill="#E9C994" stroke="#D4AA6A" />
            </g>
          </>)}
        {done && <path className="anim-check" d="M102 120 l13 13 25 -28" fill="none" stroke="#fff" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />}
      </g>
      <rect x="110" y="182" width="20" height="3" rx="1.5" fill="#FBF6EE" opacity=".6" />
    </svg>
  );
}

/** The update screen itself: art, title, a line below, buttons. */
export function UpdateFrame({ pct = 0, done, title, sub, children, testId }: { pct?: number; done?: boolean; title: string; sub?: ReactNode; children?: ReactNode; testId: string }) {
  return (
    <div className="fixed inset-0 z-[80] grid place-items-center overflow-y-auto bg-ink/60 p-4 backdrop-blur-sm anim-fade" role="dialog" aria-modal="true" aria-label={title} data-testid={testId}>
      {done && <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>{Array.from({ length: 18 }, (_, i) => (
        <svg key={i} viewBox="-10 -10 20 20" className="up-petal absolute -top-8 h-6 w-6" style={{ left: `${(i * 37 + 4) % 98}%`, animationDelay: `${(i * 0.37) % 2.6}s`, animationDuration: `${3 + (i % 4) * 0.6}s` }}><Marigold x={0} y={0} light={i % 2 === 0} /></svg>))}</div>}
      <div className="up-card relative w-full max-w-sm rounded-3xl border border-line bg-bg p-5 text-center shadow-2xl">
        <UpdateArt pct={pct} done={done} />
        <h2 className={`mt-2 text-xl font-extrabold ${done ? 'text-success' : ''}`} role="status" aria-live="polite">{title}</h2>
        {sub && <div className="mt-1 text-sm text-muted">{sub}</div>}
        {children && <div className="mt-4 space-y-2">{children}</div>}
      </div>
    </div>
  );
}

/** Update of the website, and on the first start of any new version (also the Android app): what is running now. */
export function UpdateScreen() {
  const { t } = useI18n();
  const kind = useUpdateScreen(), web = kind === 'web';
  const printing = usePrinter().status === 'printing';
  const [pct, setPct] = useState(0), [to, setTo] = useState('');
  useEffect(() => {
    if (!web) return;
    void liveVersion().then((v) => setTo(v?.version ?? ''));
    const id = setInterval(() => setPct((p) => Math.min(94, p + (94 - p) * 0.08)), 100); // (the files are here already: this shows the restart coming)
    return () => clearInterval(id);
  }, [web]);
  useEffect(() => { // never restart in the middle of a print
    if (!web || printing) return;
    const id = setTimeout(installUpdate, 3200), late = setTimeout(reloadApp, 15_000);
    return () => { clearTimeout(id); clearTimeout(late); };
  }, [web, printing]);
  const versions = to && to !== appVersion() ? <b className="text-base text-ink tabular-nums">v{appVersion()} → v{to}</b> : null;
  if (web) return <UpdateFrame testId="update-screen" pct={pct} title={t('upd.title')} sub={<>{versions}<p>{printing ? t('update.waitPrint') : t(pct < 60 ? 'upd.step1' : 'upd.step2')}</p><p className="mt-2 text-xs">{t('upd.keep')}</p></>} />;
  if (kind === 'done') return (
    <UpdateFrame testId="update-done" done title={`🎉 ${t('upd.done', { v: `v${appVersion()}` })}`} sub={t('upd.latest')}>
      <button type="button" className="btn-primary w-full !min-h-12" autoFocus onClick={() => showUpdate(null)} data-testid="update-close">✓ {t('common.close')}</button>
    </UpdateFrame>);
  return null;
}
