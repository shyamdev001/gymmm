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
}

export default function Pager({ page, pageCount, total, pageSize, setPage }: PagerProps) {
  if (pageCount <= 1) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="flex items-center justify-between py-3 text-[13px] text-slate-500">
      <span>
        {from}–{to} of {total}
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setPage(page - 1)}
          disabled={page <= 1}
          aria-label="Previous page"
          className="inline-flex h-11 w-11 items-center justify-center border border-slate-300 text-slate-700 hover:text-slate-900 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <span className="font-mono text-slate-700">
          {page} / {pageCount}
        </span>
        <button
          type="button"
          onClick={() => setPage(page + 1)}
          disabled={page >= pageCount}
          aria-label="Next page"
          className="inline-flex h-11 w-11 items-center justify-center border border-slate-300 text-slate-700 hover:text-slate-900 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
