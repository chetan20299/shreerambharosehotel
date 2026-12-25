import { useEffect, useState } from 'react';
import { useI18n } from '../i18n';

/** Shows `size` rows at a time; goes back to page 1 when the list itself changes (new filter / search). */
export function usePaged<T>(items: T[], size = 20, resetKey = '') {
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(items.length / size));
  useEffect(() => setPage(1), [resetKey]);
  const cur = Math.min(page, pages);
  return { page: cur, pages, rows: items.slice((cur - 1) * size, cur * size), setPage, from: items.length ? (cur - 1) * size + 1 : 0, to: Math.min(cur * size, items.length), total: items.length };
}

/** ◀ 21–40 of 95 · Page 2 / 5 ▶ — hidden when everything fits on one page. */
export function Pager({ p, testId = 'pager' }: { p: ReturnType<typeof usePaged>; testId?: string }) {
  const { t } = useI18n();
  if (p.pages <= 1) return null;
  const go = (n: number) => { p.setPage(n); };
  return (
    <nav className="flex items-center justify-between gap-2 mt-3" aria-label={t('pager.label')} data-testid={testId}>
      <button type="button" className="btn-ghost bg-white !min-h-11 !px-3" disabled={p.page <= 1} onClick={() => go(p.page - 1)} aria-label={t('pager.prev')}>◀ <span className="max-[380px]:sr-only">{t('pager.prev')}</span></button>
      <span className="text-sm text-muted text-center tabular-nums">
        <b className="text-ink">{p.from}–{p.to}</b> / {p.total}<span className="block text-xs">{t('pager.page', { n: p.page, total: p.pages })}</span>
      </span>
      <button type="button" className="btn-ghost bg-white !min-h-11 !px-3" disabled={p.page >= p.pages} onClick={() => go(p.page + 1)} aria-label={t('pager.next')}><span className="max-[380px]:sr-only">{t('pager.next')}</span> ▶</button>
    </nav>
  );
}
