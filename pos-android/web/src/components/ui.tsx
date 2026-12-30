import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router';
import { useI18n } from '../i18n';
import { ApiError } from '../services/api';
import { Loader } from './Brand';
import { inPosApp } from '../printing/native';

/** Modal dialog. Android back button closes it (we push a history entry while open). */
export function Modal({ open, onClose, title, children, footer }: {
  open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode;
}) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const id = Math.random().toString(36).slice(2);
    history.pushState({ modal: id }, '');
    const onPop = () => closeRef.current();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeRef.current(); };
    addEventListener('popstate', onPop);
    addEventListener('keydown', onKey);
    return () => {
      removeEventListener('popstate', onPop);
      removeEventListener('keydown', onKey);
      // Remove only OUR history entry, and only if it is still on top: a dialog that re-mounts at once (or another
      // dialog opened over it) must not be closed by this late "Back".
      setTimeout(() => { if (history.state?.modal === id) history.back(); }, 0);
    };
  }, [open]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center bg-ink/40 p-0 sm:p-4 pt-[env(safe-area-inset-top)]" onClick={onClose}>
      <div role="dialog" aria-modal="true" className="card w-full sm:max-w-lg max-h-[92dvh] overflow-y-auto rounded-b-none sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 bg-card border-b border-line px-4 py-3 flex items-start justify-between gap-3">
          <h2 className="text-lg font-bold">{title}</h2>
          <button className="-my-1 -mr-2 grid h-11 w-11 shrink-0 place-items-center rounded-full text-2xl leading-none text-muted hover:bg-bg" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="p-4">{children}</div>
        {/* Phones: footer buttons share the width equally; larger screens: right-aligned natural width. */}
        {footer && <div className="sticky bottom-0 bg-card border-t border-line p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex flex-wrap justify-end gap-2 [&>button]:flex-1 sm:[&>button]:flex-none">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

type ToastKind = 'success' | 'error' | 'info';
interface ConfirmOpts { title: string; message?: ReactNode; confirmText?: string; danger?: boolean; requireText?: string }
interface UiCtx { toast: (msg: string, kind?: ToastKind) => void; confirm: (o: ConfirmOpts) => Promise<boolean>; errorText: (e: unknown) => string }
const Ctx = createContext<UiCtx>(null!);

export function UiProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [toasts, setToasts] = useState<{ id: number; msg: string; kind: ToastKind }[]>([]);
  const [dlg, setDlg] = useState<(ConfirmOpts & { resolve: (v: boolean) => void }) | null>(null);
  const [typed, setTyped] = useState('');

  const toast = useCallback((msg: string, kind: ToastKind = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((x) => [...x, { id, msg, kind }]);
    setTimeout(() => setToasts((x) => x.filter((y) => y.id !== id)), kind === 'error' ? 6000 : 3500);
  }, []);
  const confirm = useCallback((o: ConfirmOpts) => new Promise<boolean>((resolve) => { setTyped(''); setDlg({ ...o, resolve }); }), []);
  // Daily free-plan limit reached: one clear popup (not again while it is open, nor within 2 minutes of closing it).
  const [quotaOpen, setQuotaOpen] = useState(false);
  const quotaClosedAt = useRef(0);
  useEffect(() => {
    const onQuota = () => { if (Date.now() - quotaClosedAt.current > 120_000) setQuotaOpen(true); };
    addEventListener('srbh:quota', onQuota);
    return () => removeEventListener('srbh:quota', onQuota);
  }, []);
  useEffect(() => {
    const onQueued = () => toast(t('net.queued'), 'info');
    addEventListener('srbh:queued', onQueued);
    return () => removeEventListener('srbh:queued', onQueued);
  }, [t]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Server messages for 400/404/409 are specific (English); common statuses are shown translated. */
  const errorText = useCallback((e: unknown) => {
    if (e instanceof ApiError) {
      if (e.status === 0) return t('err.offline');
      if (e.status === 408) return t('err.timeout');
      if (e.status === 401) return t('err.session');
      if (e.status === 403) return t('err.forbidden');
      if (e.status === 423) return t(e.message === 'day' ? 'lock.dayClosed' : e.message === 'late' ? 'lock.onlyNow' : e.message === 'prev' ? 'lock.prev' : e.message === 'set' ? 'lock.cashSet' : 'lock.closed');
      if (e.status === 429) return t('err.tooMany');
      if (e.status === 509) return t('quota.short', { time: quotaResetText() });
      if (e.status >= 500) return `${t('err.server')}${e.requestId ? ` (ref ${e.requestId})` : ''}`;
      return e.message;
    }
    return e instanceof Error ? e.message : t('err.server');
  }, [t]);

  // Resolve only after the modal's history entry has been popped; otherwise a caller that navigates right after
  // `await confirm()` races with the async history.back() and gets sent back to the previous page.
  const close = (v: boolean) => {
    const d = dlg;
    if (!d) return;
    if (history.state?.modal) addEventListener('popstate', () => d.resolve(v), { once: true });
    else d.resolve(v);
    setDlg(null);
  };
  return (
    <Ctx.Provider value={{ toast, confirm, errorText }}>
      {children}
      <Modal open={!!dlg} onClose={() => close(false)} title={dlg?.title}
        footer={<>
          <button className="btn-ghost" onClick={() => close(false)}>{t('common.cancel')}</button>
          <button className={dlg?.danger ? 'btn-danger' : 'btn-primary'} disabled={!!dlg?.requireText && typed !== dlg.requireText} onClick={() => close(true)}>
            {dlg?.confirmText ?? t('common.confirm')}
          </button>
        </>}>
        {dlg?.message && <div className="text-ink">{dlg.message}</div>}
        {dlg?.requireText && (
          <label className="block mt-3"><span className="label">{t('settings.typeDelete')}</span>
            <input className="input" value={typed} onChange={(e) => setTyped(e.target.value)} autoCapitalize="characters" /></label>
        )}
      </Modal>
      <Modal open={quotaOpen} onClose={() => { quotaClosedAt.current = Date.now(); setQuotaOpen(false); }} title={`⛔ ${t('quota.title')}`}
        footer={<button className="btn-primary w-full" onClick={() => { quotaClosedAt.current = Date.now(); setQuotaOpen(false); }}>{t('quota.ok')}</button>}>
        <div className="space-y-3 text-ink" data-testid="quota-popup">
          <p>{t('quota.what')}</p>
          <p className="rounded-xl bg-primary-soft px-3 py-2 font-bold">🕐 {t('quota.reset', { time: quotaResetText() })}</p>
          <div><b>❌ {t('quota.notWorking')}</b><p className="text-sm">{t('quota.notWorkingList')}</p></div>
          <div><b>✅ {t('quota.working')}</b><p className="text-sm">{t('quota.workingList')}</p></div>
          <div><b>📝 {t('quota.todo')}</b><p className="text-sm">{t('quota.todoList')}</p></div>
          <p className="text-xs text-muted">{t('quota.safe')}</p>
        </div>
      </Modal>
      {/* Notifications: small cards just under the header (right side on tablets/laptops). Taps pass through them, so
          they never block the page, the bottom bar or a dialog. */}
      <div className="fixed z-50 inset-x-0 top-[calc(env(safe-area-inset-top)+4.25rem)] md:left-auto md:right-4 md:w-96 flex flex-col items-center md:items-end gap-1.5 px-3 md:px-0 pointer-events-none" aria-live="assertive">
        {toasts.map((x) => (
          <div key={x.id} role="alert" className={`anim-fade pointer-events-none w-full max-w-sm flex items-start gap-2 rounded-xl border-l-4 bg-card px-3 py-2 text-sm font-semibold text-ink shadow-lg ring-1 ring-line ${x.kind === 'success' ? 'border-success' : x.kind === 'error' ? 'border-error' : 'border-ink'}`}>
            <span aria-hidden className="leading-snug">{x.kind === 'success' ? '✅' : x.kind === 'error' ? '⚠️' : 'ℹ️'}</span>
            <span className="min-w-0 leading-snug line-clamp-3">{x.msg}</span>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
export const useUi = () => useContext(Ctx);

/**
 * "← Back": the previous screen of this app, or `fallback` (home) when the app was opened directly on this screen.
 * `onBack` replaces the default (e.g. ask before leaving an unsaved order).
 */
/**
 * Android app: the phone's own Back button does what the on-screen ← Back would do (which is then hidden to save space).
 * The app calls window.srbhBack(): an open popup / menu closes first, then the page's back (e.g. "leave this order?").
 * false = nothing to do here → the app goes back in its history or closes.
 */
const backHandlers: (() => void)[] = [];
if (typeof window !== 'undefined' && inPosApp()) {
  (window as { srbhBack?: () => boolean }).srbhBack = () => {
    const s = history.state as { modal?: string; drawer?: boolean } | null;
    if (s?.modal || s?.drawer) { history.back(); return true; } // Modal / menu drawer close on "Back" (popstate)
    const h = backHandlers.at(-1);
    if (h) { h(); return true; }
    return false;
  };
}

export function BackButton({ fallback = '/', onBack }: { fallback?: string; onBack?: () => void }) {
  const { t } = useI18n();
  const nav = useNavigate();
  const go = () => { if (onBack) return onBack(); if ((history.state?.idx ?? 0) > 0) nav(-1); else nav(fallback, { replace: true }); };
  const goRef = useRef(go);
  goRef.current = go;
  useEffect(() => {
    if (!inPosApp()) return;
    const h = () => goRef.current();
    backHandlers.push(h);
    return () => { backHandlers.splice(backHandlers.indexOf(h), 1); };
  }, []);
  if (inPosApp()) return null; // Android app: the phone's Back button does this
  return (
    <button type="button" className="btn-ghost bg-white !min-h-11 !px-3 shrink-0" onClick={go} aria-label={t('common.back')} data-testid="back">
      <span aria-hidden>←</span><span className="max-[360px]:sr-only">{t('common.back')}</span>
    </button>
  );
}

/** Page title row. Every screen except the home screens shows ← Back (pass `back={false}` on a home screen). */
export function PageHeader({ title, actions, back = true, onBack, fallback }: { title: ReactNode; actions?: ReactNode; back?: boolean; onBack?: () => void; fallback?: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
      <div className="flex items-center gap-2 min-w-0">
        {back && <BackButton onBack={onBack} fallback={fallback} />}
        <h1 className="text-2xl font-bold min-w-0">{title}</h1>
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Stat({ label, value, tone = 'ink', icon, hint, testId }: {
  label: string; value: ReactNode; tone?: 'ink' | 'primary' | 'secondary' | 'accent' | 'success' | 'error'; icon?: string; hint?: string; testId?: string;
}) {
  const color = { ink: 'text-ink', primary: 'text-primary', secondary: 'text-secondary', accent: 'text-primary-dark', success: 'text-success', error: 'text-error' }[tone];
  return (
    <div className="card p-4 min-w-0" data-testid={testId}>
      <div className="flex items-center gap-2 text-sm font-semibold text-muted">
        {icon && <span aria-hidden className="text-lg leading-none">{icon}</span>}<span className="min-w-0">{label}</span>
      </div>
      <div className={`text-2xl font-bold mt-1 tabular-nums ${color}`}>{value}</div>
      {hint && <div className="text-xs text-muted mt-1 leading-snug">{hint}</div>}
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block mb-3">
      <span className="label">{label}</span>
      {children}
      {hint && <span className="block text-xs text-muted mt-1">{hint}</span>}
    </label>
  );
}

/** Empty or failed state. With `onRetry` it is an error box with a "Try again" button (never a dead end). */
export function Empty({ text, onRetry }: { text: string; onRetry?: () => void }) {
  const { t } = useI18n();
  return (
    <div className="card p-8 text-center text-muted" role={onRetry ? 'alert' : undefined} data-testid={onRetry ? 'error-state' : 'empty-state'}>
      {onRetry && <div className="text-3xl mb-2" aria-hidden>⚠️</div>}
      <p>{text}</p>
      {onRetry && <button className="btn-primary mt-4" onClick={onRetry}>↻ {t('common.retry')}</button>}
    </div>
  );
}

/** Inline spinner for buttons ("Saving…"). */
export function Spinner({ className = '' }: { className?: string }) {
  return <span aria-hidden className={`inline-block h-4 w-4 rounded-full border-2 border-current border-r-transparent animate-[spin_.7s_linear_infinite] ${className}`} />;
}

/** While a list / page loads: only the hotel loader, in the centre of the screen (same on every device). */
export function SkeletonList(_: { rows?: number; tall?: boolean }) {
  const { t } = useI18n();
  return <div className="min-h-[40dvh]" data-testid="loader-area"><Loader label={t('loader.loading')} /></div>;
}

/** Same as SkeletonList (kept for the grid-shaped screens). */
export function SkeletonGrid(_: { count?: number; className?: string; h?: string }) {
  const { t } = useI18n();
  return <div className="min-h-[40dvh]" data-testid="loader-area"><Loader label={t('loader.loading')} /></div>;
}

/**
 * When the free Firestore limits come back: midnight US Pacific time (Google's daily reset), shown in IST,
 * e.g. "1:30 PM, 7 Dec". Pacific summer time moves it to 12:30 PM IST; Intl handles that.
 */
export function quotaResetText(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' })
    .formatToParts(now).map((x) => [x.type, Number(x.value)]));
  const left = 86_400 - ((p.hour ?? 0) * 3600 + (p.minute ?? 0) * 60 + (p.second ?? 0)); // seconds to Pacific midnight
  const at = new Date(Math.round((now.getTime() + left * 1000) / 60_000) * 60_000); // drop the leftover milliseconds
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true, day: 'numeric', month: 'short' }).format(at);
}
