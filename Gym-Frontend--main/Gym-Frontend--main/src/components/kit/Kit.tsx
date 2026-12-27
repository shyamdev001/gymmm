import type { ReactNode } from 'react';

/**
 * Technical Label kit (src/styles/label.css): the few parts every surface is cut from.
 * Reflective strip, woven tab, hangtag and the snapping figure. Purely presentational.
 */

type Tone = 'white' | 'dye' | 'heather';

/** Reflective tape: silver with a glass-bead weave. `live` keeps the light sweeping (a live pass). */
export function Reflective({ live = false, arrive = false, thin = false, wide = false, vertical = false, className = '' }: {
  live?: boolean; arrive?: boolean; thin?: boolean; wide?: boolean; vertical?: boolean; className?: string;
}) {
  const motion = live ? 'reflect-live' : arrive ? 'reflect-in' : '';
  const size = vertical ? 'vertical' : wide ? 'wide' : thin ? 'thin' : '';
  return <span aria-hidden="true" className={`reflective ${size} ${motion} ${className}`} />;
}

/** The little woven label sewn into a seam. Sentence case. */
export function WovenTab({ children, tone = 'white', className = '' }: {
  children: ReactNode; tone?: Tone; className?: string;
}) {
  const t = tone === 'dye' ? 'is-dye' : tone === 'heather' ? 'is-heather' : '';
  return <span className={`woven-tab ${t} ${className}`}>{children}</span>;
}

/**
 * A hangtag: chamfered card, punched eyelet with a metal grommet, and the cord it hangs from.
 * Content sits below the eyelet. `cord` draws the loop up to the rail above the tag.
 */
export function Hangtag({ children, tone = 'white', cord = true, className = '', innerClassName = '' }: {
  children: ReactNode; tone?: Tone; cord?: boolean; className?: string; innerClassName?: string;
}) {
  const t = tone === 'dye' ? 'is-dye' : tone === 'heather' ? 'is-heather' : '';
  return (
    <div className={`relative ${className}`}>
      {cord && (
        <svg aria-hidden="true" viewBox="0 0 40 64" preserveAspectRatio="xMidYMax meet"
          className="hangtag-cord pointer-events-none absolute left-1/2 z-10 -translate-x-1/2" style={{ top: -40, height: 64, width: 40 }}>
          <path d="M20 60 C 12 44, 10 18, 20 0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          <path d="M20 60 C 28 44, 30 18, 20 0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      )}
      <div className={`hangtag ${t} ${innerClassName}`}>{children}</div>
      <span aria-hidden="true" className="hangtag-grommet" />
    </div>
  );
}

/** A figure that, when it changes, steps in from below by one row and settles (off under reduced motion). */
export function SnapFigure({ value, className = '' }: { value: ReactNode; className?: string }) {
  return (
    <span className={`snap-row ${className}`}>
      <span key={String(value)}>{value}</span>
    </span>
  );
}
