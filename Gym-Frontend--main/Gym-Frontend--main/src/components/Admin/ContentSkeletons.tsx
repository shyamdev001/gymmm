import React from 'react';

// Varied widths so the placeholder reads as a list of names, not a barcode
const NAME_W = ['w-40', 'w-32', 'w-48', 'w-36', 'w-28', 'w-44'];
const LINE_W = ['w-28', 'w-24', 'w-32', 'w-20', 'w-28', 'w-24'];

/**
 * Placeholder for a list of people while it loads: the same rows the table will show
 * (avatar, name, phone, plan, a status chip, the amount), so nothing jumps when they arrive.
 */
export const MembersTableSkeleton: React.FC<{ rows?: number; label?: string }> = ({ rows = 6, label = 'Loading members…' }) => (
  <div role={label ? 'status' : undefined}>
    {label && <span className="sr-only">{label}</span>}
    <ul aria-hidden="true" className="st-rows">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="flex items-center gap-3 px-4 py-3">
          <span className="skeleton h-8 w-8 shrink-0 rounded-full" />
          <span className="min-w-0 flex-1 space-y-2">
            <span className={`skeleton block h-3.5 max-w-full ${NAME_W[i % NAME_W.length]}`} />
            <span className={`skeleton block h-3 max-w-full ${LINE_W[i % LINE_W.length]}`} />
          </span>
          <span className="skeleton hidden h-3.5 w-20 md:block" />
          <span className="skeleton hidden h-5 w-24 rounded-md md:block" />
          <span className="skeleton hidden h-3.5 w-16 lg:block" />
        </li>
      ))}
    </ul>
  </div>
);

/** While a section's code loads: its title line and a card in the shape most pages have. */
export const SectionSkeleton: React.FC = () => (
  <div role="status" className="space-y-5">
    <span className="sr-only">Loading…</span>
    <div aria-hidden="true" className="space-y-2">
      <span className="skeleton block h-7 w-48" />
      <span className="skeleton block h-4 w-72 max-w-full" />
    </div>
    <div aria-hidden="true" className="st-card overflow-hidden">
      <div className="flex gap-2 border-b border-[rgb(var(--surface-200))] px-4 py-3.5">
        <span className="skeleton h-7 w-20 rounded-full" /><span className="skeleton h-7 w-24 rounded-full" /><span className="skeleton h-7 w-16 rounded-full" />
      </div>
      <MembersTableSkeleton rows={5} label="" />
    </div>
  </div>
);
