import React, { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import AdminPageHeader from './AdminPageHeader';

/**
 * The Settings page frame: title, a short index of its sections, and the loading / failed
 * states. The sections themselves (plan prices, gym details, offers…) are passed in.
 */
export interface SettingsSectionEntry {
  id: string;
  label: string;
  node: React.ReactNode;
}

interface Props {
  state: 'loading' | 'error' | 'ready';
  onRetry: () => void;
  sections: SettingsSectionEntry[];
}

/** Scroll a section into view and put keyboard focus on its heading */
const jumpTo = (id: string) => {
  const box = document.getElementById(`settings-${id}`);
  if (!box) return;
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  box.scrollIntoView?.({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  const heading = box.querySelector<HTMLElement>('h2, h3');
  if (heading) {
    if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
    heading.classList.add('!outline-none');
    heading.focus({ preventScroll: true });
  }
};

/** Which section is on screen, for the list on the left (the first one until the page scrolls) */
const useCurrentSection = (ids: string[], on: boolean) => {
  const [current, setCurrent] = useState(ids[0] || '');
  const key = ids.join('|');
  useEffect(() => {
    if (!on || typeof IntersectionObserver === 'undefined') return;
    const seen = new Map<string, boolean>();
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => seen.set(e.target.id.replace(/^settings-/, ''), e.isIntersecting));
      const first = ids.find((id) => seen.get(id));
      if (first) setCurrent(first);
    }, { rootMargin: '-15% 0px -60% 0px' });
    ids.forEach((id) => { const el = document.getElementById(`settings-${id}`); if (el) io.observe(el); });
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, on]);
  return [current, setCurrent] as const;
};

const SettingsPage: React.FC<Props> = ({ state, onRetry, sections }) => {
  const [current, setCurrent] = useCurrentSection(sections.map((s) => s.id), state === 'ready');
  return (
    <div className="enter space-y-6">
      <AdminPageHeader title="Settings" subtitle="Plan prices, gym details, offers, and checks on your records." />

      {state === 'loading' && (
        <div role="status" className="grid grid-cols-1 gap-6 lg:grid-cols-[200px_minmax(0,1fr)]">
          <span className="sr-only">Loading settings…</span>
          <div className="hidden space-y-2 lg:block" aria-hidden="true">
            {[0, 1, 2, 3, 4].map((i) => <div key={i} className="skeleton h-8 w-full" />)}
          </div>
          <div className="space-y-4" aria-hidden="true">
            <div className="skeleton h-5 w-48" />
            <div className="skeleton h-44 w-full rounded-[12px]" />
            <div className="skeleton h-44 w-full rounded-[12px]" />
          </div>
        </div>
      )}

      {state === 'error' && (
        <div role="alert" className="desk-card empty">
          <span className="empty-icon" aria-hidden="true"><AlertTriangle size={20} /></span>
          <b>Couldn’t load settings. Check your connection, then try again.</b>
          <button type="button" className="btn-outline press mt-3 min-h-11 px-4"
            onClick={() => { onRetry(); document.querySelector<HTMLElement>('h1')?.focus(); }}>Try again</button>
        </div>
      )}

      {state === 'ready' && (
        <div className={sections.length > 1 ? 'grid grid-cols-1 items-start gap-6 lg:grid-cols-[200px_minmax(0,1fr)]' : ''}>
          {sections.length > 1 && (
            <nav aria-label="On this page" className="desk-settings-nav min-w-0">
              <ul>
                {sections.map((s) => (
                  <li key={s.id}>
                    <a href={`#settings-${s.id}`} aria-current={current === s.id ? 'true' : undefined}
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                        e.preventDefault(); setCurrent(s.id); jumpTo(s.id);
                      }}>
                      {s.label}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          )}
          <div className="min-w-0 space-y-10">
            {sections.map((s) => (
              <div key={s.id} id={`settings-${s.id}`} className="scroll-mt-[4.5rem] lg:scroll-mt-4">{s.node}</div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default SettingsPage;

/**
 * The sticky "Unsaved changes" bar for a settings card: shows only while something is changed,
 * with what changed, Discard and Save. A polite live line reads out the state either way.
 */
export const SaveBar: React.FC<{
  dirty: boolean;
  /** What changed, e.g. "2 prices changed" */
  summary?: React.ReactNode;
  /** An extra warning shown next to the summary */
  note?: React.ReactNode;
  onDiscard?: () => void;
  onSave: () => void;
  saving: boolean;
  saveLabel?: string;
  savingLabel?: string;
  /** Read out when nothing is changed */
  savedLabel?: string;
  disabled?: boolean;
  /** Save is a submit button for this form id instead of a click handler */
  form?: string;
}> = ({ dirty, summary, note, onDiscard, onSave, saving, saveLabel = 'Save', savingLabel = 'Saving…', savedLabel = 'All changes saved', disabled, form }) => (
  <>
    {!dirty && <p className="sr-only" aria-live="polite">{savedLabel}</p>}
    {dirty && (
      <div className="desk-savebar" role="region" aria-label="Unsaved changes">
        <span className="desk-savebar-dot" aria-hidden="true" />
        <p className="mr-auto min-w-0 text-[13.5px] leading-snug text-slate-700" aria-live="polite">
          <b className="font-semibold text-slate-900">Unsaved changes</b>
          {summary ? <span className="text-slate-500"> · {summary}</span> : null}
          {note ? <span className="block text-amber-700 sm:inline"> {note}</span> : null}
        </p>
        {onDiscard && (
          <button type="button" onClick={onDiscard} disabled={saving} className="btn-outline !min-h-10 shrink-0 px-3.5 text-[14px] disabled:opacity-50">Discard</button>
        )}
        <button type={form ? 'submit' : 'button'} form={form} onClick={form ? undefined : onSave} disabled={saving || disabled}
          aria-busy={saving || undefined}
          className="btn-primary inline-flex !min-h-10 shrink-0 items-center gap-2 px-4 text-[14px] disabled:opacity-60">
          {saving && <span className="btn-spinner" aria-hidden="true" />}
          {saving ? savingLabel : saveLabel}
        </button>
      </div>
    )}
  </>
);
