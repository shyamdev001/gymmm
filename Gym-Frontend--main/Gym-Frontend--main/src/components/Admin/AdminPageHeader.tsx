import React from 'react';
import type { LucideIcon } from 'lucide-react';

interface AdminPageHeaderProps {
  /** Kept for callers; the header no longer draws an icon box */
  icon?: LucideIcon;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  /** Inside a page that draws its own frame: no bottom rule */
  embedded?: boolean;
  className?: string;
}

/**
 * The page title every admin screen uses: one h1 (focusable, so navigation can move focus to
 * it), a plain summary line, and the page's actions on the right from lg up.
 */
const AdminPageHeader: React.FC<AdminPageHeaderProps> = ({ title, subtitle, actions, embedded = false, className = '' }) => (
  <header className={`flex flex-col items-start justify-between gap-4 lg:flex-row lg:items-end ${embedded ? '' : 'border-b border-foil/50 pb-5'} ${className}`}>
    <div className="min-w-0 space-y-1">
      <h1 tabIndex={-1} className="text-[22px] font-semibold text-slate-900 outline-none">{title}</h1>
      {subtitle && <p className="max-w-2xl text-[13.5px] text-slate-500">{subtitle}</p>}
    </div>
    {actions && <div className="flex w-full flex-wrap items-center gap-2.5 lg:w-auto lg:justify-end">{actions}</div>}
  </header>
);

export default AdminPageHeader;
