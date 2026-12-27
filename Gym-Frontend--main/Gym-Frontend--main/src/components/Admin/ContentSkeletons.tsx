import React from 'react';

// Varied widths so the placeholder reads as a list of names, not a barcode
const NAME_W = ['w-40', 'w-32', 'w-48', 'w-36', 'w-28', 'w-44'];
const LINE_W = ['w-56', 'w-48', 'w-60', 'w-44', 'w-52', 'w-40'];

/**
 * Placeholder for the member register while it loads: the same rows the list will show
 * (photo, name, contact line), so nothing jumps when the real rows arrive.
 */
export const MembersTableSkeleton: React.FC<{ rows?: number }> = ({ rows = 6 }) => (
  <div role="status">
    <span className="sr-only">Loading members…</span>
    <ul aria-hidden="true" className="divide-y divide-slate-200">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="flex items-center gap-3 py-3">
          <span className="skeleton h-10 w-10 shrink-0 rounded-full" />
          <span className="min-w-0 flex-1 space-y-2">
            <span className={`skeleton block h-3.5 max-w-full rounded-[3px] ${NAME_W[i % NAME_W.length]}`} />
            <span className={`skeleton block h-3 max-w-full rounded-[3px] ${LINE_W[i % LINE_W.length]}`} />
          </span>
          <span className="skeleton hidden h-3.5 w-20 rounded-[3px] md:block" />
          <span className="skeleton hidden h-3.5 w-24 rounded-[3px] md:block" />
        </li>
      ))}
    </ul>
  </div>
);
