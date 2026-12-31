import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

/**
 * Client-side pagination for long admin tables: only `pageSize` rows are rendered at a time.
 * Jumps back to page 1 when `resetKey` changes (e.g. a filter or the selected month).
 */
export function usePagination<T>(items: T[], pageSize = 25, resetKey?: unknown) {
  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));

  useEffect(() => { setPage(1); }, [resetKey]);
  // Keep the page valid when rows are removed
  useEffect(() => { if (page > pageCount) setPage(pageCount); }, [page, pageCount]);

  const pageItems = useMemo(
    () => items.slice((page - 1) * pageSize, page * pageSize),
    [items, page, pageSize]
  );
  return { page, setPage, pageCount, pageItems, total: items.length, pageSize };
}

interface PagerProps {
  page: number;
  pageCount: number;
  total: number;
  pageSize: number;
  setPage: (p: number) => void;
  /** What the rows are, for the count ("12 payments") */
  noun?: string;
}

/** The page numbers to show: first, last, and the neighbours of the current page. */
export const pageWindow = (page: number, pageCount: number): Array<number | 'gap'> => {
  const keep = Array.from({ length: pageCount }, (_, i) => i + 1).filter((p) => p === 1 || p === pageCount || Math.abs(p - page) <= 1);
  return keep.flatMap((p, i) => (i > 0 && p - keep[i - 1] > 1 ? ['gap' as const, p] : [p]));
};

/** "1–25 of 80" and page buttons, under a table. Hidden when everything fits on one page. */
export default function Pager({ page, pageCount, total, pageSize, setPage, noun }: PagerProps) {
  if (pageCount <= 1) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <nav aria-label="Pages" className="st-pager border-t border-[rgb(var(--surface-200))]">
      <span className="st-num">
        <span className="font-semibold text-[rgb(var(--ink))]">{from}–{to}</span> of {total.toLocaleString('en-IN')}{noun ? ` ${noun}` : ''}
      </span>
      <div className="flex items-center gap-1">
        <button type="button" onClick={() => setPage(page - 1)} disabled={page <= 1} aria-label="Previous page" className="st-page-btn">
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        {pageWindow(page, pageCount).map((p, i) => (p === 'gap'
          ? <span key={`gap-${i}`} aria-hidden="true" className="px-1">…</span>
          : (
            <button key={p} type="button" onClick={() => setPage(p)} aria-label={`Page ${p}`} aria-current={p === page ? 'page' : undefined} className="st-page-btn">
              {p}
            </button>
          )))}
        <button type="button" onClick={() => setPage(page + 1)} disabled={page >= pageCount} aria-label="Next page" className="st-page-btn">
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>
    </nav>
  );
}
