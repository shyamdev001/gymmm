import React from 'react';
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

const LINK = 'inline-flex min-h-11 items-center font-semibold text-foil underline decoration-1 underline-offset-4 hover:text-slate-900';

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

const SettingsPage: React.FC<Props> = ({ state, onRetry, sections }) => (
  <div className="animate-tabFade space-y-8">
    <AdminPageHeader title="Settings" subtitle="Plan prices, gym details, offers, and checks on your records." />

    {state === 'loading' && (
      <div role="status" className="space-y-4">
        <span className="sr-only">Loading settings…</span>
        <div className="skeleton h-6 w-48" aria-hidden="true" />
        <div className="skeleton h-40 w-full" aria-hidden="true" />
        <div className="skeleton h-40 w-full" aria-hidden="true" />
      </div>
    )}

    {state === 'error' && (
      <div role="alert" className="space-y-3 border-l-2 border-oxblood pl-4">
        <p className="text-[14px] text-slate-800">Couldn’t load settings. Check your connection, then try again.</p>
        <button type="button" className="btn-outline min-h-11 px-4"
          onClick={() => { onRetry(); document.querySelector<HTMLElement>('h1')?.focus(); }}>Try again</button>
      </div>
    )}

    {state === 'ready' && (
      <>
        {sections.length > 1 && (
          <nav aria-label="On this page" className="-mt-4">
            <ul className="flex flex-wrap gap-x-6">
              {sections.map((s) => (
                <li key={s.id}>
                  <a href={`#settings-${s.id}`} className={LINK}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                      e.preventDefault(); jumpTo(s.id);
                    }}>
                    {s.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        )}
        <div className="space-y-10">
          {sections.map((s) => (
            <div key={s.id} id={`settings-${s.id}`} className="scroll-mt-[4.5rem] lg:scroll-mt-4">{s.node}</div>
          ))}
        </div>
      </>
    )}
  </div>
);

export default SettingsPage;
