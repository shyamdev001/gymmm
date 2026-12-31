import React, { useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { applyCloudinaryTransform } from '../../utils/helpers';

interface AdminPageHeaderProps {
  /** Kept for callers; the header no longer draws an icon box */
  icon?: LucideIcon;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  /** Kept for callers: the header never draws a rule now (cards carry the structure) */
  embedded?: boolean;
  className?: string;
  /** For pages that move focus to their title */
  titleRef?: React.Ref<HTMLHeadingElement>;
}

/**
 * The page title every staff screen uses: one h1 (focusable, so navigation can move focus to
 * it), a plain summary line, and the page's own actions on the right from lg up.
 */
const AdminPageHeader: React.FC<AdminPageHeaderProps> = ({ title, subtitle, actions, className = '', titleRef }) => (
  <header className={`flex flex-col items-start justify-between gap-3 lg:flex-row lg:items-end ${className}`}>
    <div className="min-w-0">
      <h1 ref={titleRef} tabIndex={-1} className="st-page-title">{title}</h1>
      {subtitle && <p className="st-page-sub max-w-2xl">{subtitle}</p>}
    </div>
    {actions && <div className="flex w-full flex-wrap items-center gap-2 lg:w-auto lg:justify-end">{actions}</div>}
  </header>
);

export default AdminPageHeader;

/* ───────────── Small shared parts of the staff screens (styles in src/styles/staff.css) ───────────── */

const initialsOf = (name?: string | null) => {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  return (words.length === 1 ? words[0].slice(0, 2) : `${words[0][0]}${words[words.length - 1][0]}`).toUpperCase();
};
const toneOf = (name?: string | null) => {
  let h = 0;
  for (const ch of String(name || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 6;
};

/** A person: their photo when they have one, else initials on a tint that stays the same for them. */
export const Avatar: React.FC<{ name?: string | null; photo?: string | null; size?: 'sm' | 'md' | 'lg' | 'xl'; className?: string }> = ({ name, photo, size, className = '' }) => {
  const [broken, setBroken] = useState<string | null>(null);
  // Same rule as getPhotoUrl: a real upload or a site path; the built-in default avatar shows initials instead
  const real = photo && !photo.includes('default-avatar') && (photo.startsWith('http') || photo.startsWith('/')) ? photo : null;
  const src = real && broken !== real ? (real.startsWith('http') ? applyCloudinaryTransform(real) : real) : null;
  return (
    <span aria-hidden="true" className={`avatar tone-${toneOf(name)} ${size ? `is-${size}` : ''} ${className}`}>
      {src ? <img src={src} alt="" loading="lazy" onError={() => setBroken(real)} /> : initialsOf(name)}
    </span>
  );
};

export type ChipTone = 'ok' | 'warn' | 'bad' | 'info' | 'mute' | 'brand';
/** A status chip: tint + ink, always with a word. */
export const Chip: React.FC<{ tone: ChipTone; children: React.ReactNode; className?: string; title?: string }> = ({ tone, children, className = '', title }) => (
  <span className={`chip chip-${tone} ${className}`} title={title}>{children}</span>
);

/** A white card with one hairline. */
export const Card: React.FC<React.HTMLAttributes<HTMLElement> & { as?: 'section' | 'div' | 'article' }> = ({ as = 'section', className = '', children, ...rest }) => {
  const Tag = as;
  return <Tag className={`st-card ${className}`} {...rest}>{children}</Tag>;
};

/** Card heading row: title, a quiet note, actions on the right. */
export const CardHead: React.FC<{ id?: string; title: React.ReactNode; note?: React.ReactNode; actions?: React.ReactNode; ruled?: boolean; level?: 2 | 3; titleRef?: React.Ref<HTMLHeadingElement> }> = ({ id, title, note, actions, ruled = false, level = 2, titleRef }) => {
  const H = level === 2 ? 'h2' : 'h3';
  return (
    <div className={`st-card-head ${ruled ? 'is-ruled' : ''}`}>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
        <H id={id} ref={titleRef} tabIndex={titleRef ? -1 : undefined} className="st-card-title outline-none">{title}</H>
        {note && <span className="st-card-note">{note}</span>}
      </div>
      {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
};

/** A key figure: label (with an optional change chip), the big tabular number, one line of context. */
export const KpiCard: React.FC<{
  label: string;
  value: React.ReactNode;
  delta?: { text: string; tone: ChipTone; title?: string } | null;
  note?: React.ReactNode;
  loading?: boolean;
  loadingLabel?: string;
  onClick?: () => void;
  clickLabel?: string;
}> = ({ label, value, delta, note, loading, loadingLabel, onClick, clickLabel }) => {
  const body = (
    <>
      <span className="st-kpi-label">
        <span>{label}</span>
        {delta && !loading && <span className={`chip chip-${delta.tone}`} title={delta.title}>{delta.text}{delta.title && <span className="sr-only">, {delta.title}</span>}</span>}
      </span>
      {loading ? (
        <span role="status" className="mt-2 block">
          <span className="sr-only">{loadingLabel || `Loading ${label.toLowerCase()}`}</span>
          <span aria-hidden="true" className="skeleton block h-8 w-28" />
          <span aria-hidden="true" className="skeleton mt-2 block h-3 w-36" />
        </span>
      ) : (
        <>
          <span className="st-kpi-value block">{value}</span>
          {note && <span className="st-kpi-note block">{note}</span>}
        </>
      )}
    </>
  );
  return onClick ? (
    <button type="button" onClick={onClick} aria-label={clickLabel} className="st-card st-kpi lift press block w-full text-left">{body}</button>
  ) : (
    <div className="st-card st-kpi">{body}</div>
  );
};

/** Empty or finished state inside a card. */
export const EmptyState: React.FC<{ icon?: LucideIcon; title: React.ReactNode; children?: React.ReactNode; action?: React.ReactNode; role?: string }> = ({ icon: Icon, title, children, action, role }) => (
  <div className="empty" role={role}>
    {Icon && <span className="empty-icon" aria-hidden="true"><Icon size={20} /></span>}
    <b>{title}</b>
    {children && <div className="max-w-sm text-[13.5px]">{children}</div>}
    {action && <div className="mt-3 flex flex-wrap justify-center gap-2">{action}</div>}
  </div>
);

/** A load failure in place of the figures it would have shown, with Retry. */
export const Problem: React.FC<{ text: React.ReactNode; onRetry?: () => void; retryLabel?: string; className?: string }> = ({ text, onRetry, retryLabel = 'Retry', className = '' }) => (
  <p className={`st-note is-bad ${className}`}>
    <span>{text}</span>
    {onRetry && <button type="button" onClick={onRetry} className="st-link">{retryLabel}</button>}
  </p>
);

/** Rupees in Indian grouping. */
export const inr = (n: number) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;

/** A change between two periods as a chip, or null when there is nothing to compare with. */
export const changeChip = (now: number, before: number, against = 'last week'): { text: string; tone: ChipTone; title: string } | null => {
  if (!(before > 0)) return null;
  const pct = Math.round(((now - before) / before) * 100);
  if (pct === 0) return { text: '0%', tone: 'mute', title: `the same as ${against}` };
  return { text: `${pct > 0 ? '+' : '−'}${Math.abs(pct)}%`, tone: pct > 0 ? 'ok' : 'bad', title: `${pct > 0 ? 'up' : 'down'} ${Math.abs(pct)}% on ${against}` };
};
