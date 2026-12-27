import React from 'react';

/**
 * A printed status mark (DESIGN.md: marks, not pills). A small engraved glyph plus words;
 * the words always carry the meaning, the glyph and colour only reinforce it.
 *   ok     filled dot      (paid, active)
 *   due    half-filled     (payment due, ending soon)
 *   late   ring with bar   (lapsed, overdue)
 *   paused two bars        (frozen)
 *   quiet  hollow ring     (neutral facts)
 */
export type MarkTone = 'ok' | 'due' | 'late' | 'paused' | 'quiet';

const TONE_CLASS: Record<MarkTone, string> = {
  ok: 'text-emerald-500',
  due: 'text-amber-500',
  late: 'text-slate-900',
  paused: 'text-sky-500',
  quiet: 'text-slate-500',
};

const Glyph: React.FC<{ tone: MarkTone }> = ({ tone }) => (
  <svg viewBox="0 0 10 10" aria-hidden="true" focusable="false" className="h-2.5 w-2.5 shrink-0">
    {tone === 'ok' && <circle cx="5" cy="5" r="3.6" fill="currentColor" />}
    {tone === 'due' && (
      <>
        <circle cx="5" cy="5" r="3.6" fill="none" stroke="currentColor" strokeWidth="1.1" />
        <path d="M5 1.4 A3.6 3.6 0 0 1 5 8.6 Z" fill="currentColor" />
      </>
    )}
    {tone === 'late' && (
      <>
        <circle cx="5" cy="5" r="3.6" fill="none" stroke="currentColor" strokeWidth="1.1" />
        <path d="M2.4 7.6 L7.6 2.4" stroke="currentColor" strokeWidth="1.1" />
      </>
    )}
    {tone === 'paused' && (
      <>
        <rect x="2.3" y="1.8" width="1.8" height="6.4" fill="currentColor" />
        <rect x="5.9" y="1.8" width="1.8" height="6.4" fill="currentColor" />
      </>
    )}
    {tone === 'quiet' && <circle cx="5" cy="5" r="3.6" fill="none" stroke="currentColor" strokeWidth="1.1" />}
  </svg>
);

const StatusMark: React.FC<{ tone: MarkTone; children: React.ReactNode; className?: string }> = ({ tone, children, className = '' }) => (
  <span className={`inline-flex items-center gap-1.5 whitespace-nowrap text-[13px] ${className}`}>
    <span className={TONE_CLASS[tone]}><Glyph tone={tone} /></span>
    <span className={tone === 'late' ? 'text-slate-900' : tone === 'due' ? 'text-amber-500' : 'text-slate-700'}>{children}</span>
  </span>
);

export default StatusMark;
