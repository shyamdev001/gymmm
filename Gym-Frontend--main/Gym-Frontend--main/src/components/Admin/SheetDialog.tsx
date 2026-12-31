import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useDialogStore } from '../../store/useDialogStore';

/**
 * The admin's standard dialog: a bottom sheet on phones, a centred box from sm up.
 * Handles the parts every dialog needs: focus goes to the first field on open and back
 * to the opener on close, Escape and the backdrop ask to close, Tab stays inside, and
 * keys are left alone while a confirm (useDialogStore) is showing on top.
 */
interface Props {
  title: string;
  subtitle?: React.ReactNode;
  /** Called by Escape, the backdrop and the close button; the caller decides (e.g. confirm discarding) */
  onRequestClose: () => void;
  /** Focused on open; defaults to the first field or button */
  initialFocusRef?: React.RefObject<HTMLElement>;
  children: React.ReactNode;
  /** Pinned below the scrolling body: the dialog's buttons */
  footer?: React.ReactNode;
  /** Room for a table (sm:max-w-3xl instead of sm:max-w-lg) */
  wide?: boolean;
  /** A tap on the dimmed backdrop asks to close (default). Off where a stray tap would lose work. */
  closeOnBackdrop?: boolean;
  /** 'question': a confirm or prompt (DialogHost) shown above any open sheet; it keeps its own keys */
  layer?: 'sheet' | 'question';
  /** Extra ids describing the dialog (the subtitle is included already) */
  describedBy?: string;
}

/** Open sheets, oldest first: only the one on top answers Escape and Tab */
const openSheets: symbol[] = [];

/** Single-line fields where Enter means "done" */
const ENTER_TYPES = new Set(['text', 'email', 'tel', 'number', 'search', 'url', 'password', 'date', 'time', 'datetime-local', 'month']);

const FOCUSABLE = 'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), a[href]';
/** Can the user actually land on it? (hidden file inputs and tabIndex -1 helpers cannot) */
const reachable = (el: HTMLElement) =>
  el.getAttribute('tabindex') !== '-1' && !el.closest('[aria-hidden="true"]') && !el.closest('.hidden') && !el.classList.contains('hidden');
const firstReachable = (root: Element | null | undefined) =>
  root ? [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].find(reachable) : undefined;

const SheetDialog: React.FC<Props> = ({ title, subtitle, onRequestClose, initialFocusRef, children, footer, wide = false, closeOnBackdrop = true, layer = 'sheet', describedBy }) => {
  const uid = useId();
  const boxRef = useRef<HTMLDivElement>(null);
  const backdropDown = useRef(false);
  const closeRef = useRef(onRequestClose);
  closeRef.current = onRequestClose;

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const first = initialFocusRef?.current
      || firstReachable(boxRef.current?.querySelector('[data-body]'))
      || firstReachable(boxRef.current);
    first?.focus();
    return () => { if (opener && document.contains(opener)) opener.focus(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const me = Symbol(title);
    openSheets.push(me);
    const onKey = (e: KeyboardEvent) => {
      const box = boxRef.current;
      // A sheet opened over this one (e.g. Paste text over a plan) owns the keys until it closes
      if (openSheets[openSheets.length - 1] !== me) return;
      // A question on top owns the keys; the sheet underneath waits
      if (!box || (layer === 'sheet' && useDialogStore.getState().active)) return;
      const activeEl = document.activeElement;
      if (activeEl && activeEl !== document.body && !box.contains(activeEl)) return;
      if (e.key === 'Escape') {
        if (e.defaultPrevented) return;
        e.preventDefault();
        closeRef.current();
        return;
      }
      // Enter in a single-line field that isn't in a form presses the sheet's main button
      // (never a red one: a destructive step always takes a deliberate click or Tab + Enter)
      if (e.key === 'Enter' && !e.defaultPrevented && !e.isComposing && !e.shiftKey && activeEl instanceof HTMLInputElement
        && box.contains(activeEl) && !activeEl.form && ENTER_TYPES.has(activeEl.type)) {
        const main = [...box.querySelectorAll<HTMLButtonElement>('[data-footer] [data-primary], [data-footer] .btn-primary')]
          .filter((b) => !b.disabled).pop();
        if (main) { e.preventDefault(); main.click(); }
        return;
      }
      if (e.key !== 'Tab') return;
      // A radio group is one stop: only its checked radio takes part
      const stops = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)]
        .filter(reachable)
        .filter((el) => !(el instanceof HTMLInputElement && el.type === 'radio' && !el.checked));
      if (!stops.length) return;
      const first = stops[0];
      const last = stops[stops.length - 1];
      if (!box.contains(activeEl)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && activeEl === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && activeEl === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      const at = openSheets.indexOf(me);
      if (at >= 0) openSheets.splice(at, 1);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layer]);

  return createPortal(
    <div
      className={`desk-backdrop fixed inset-0 ${layer === 'question' ? 'z-[80]' : 'z-50'} flex items-end justify-center sm:items-center sm:p-4`}
      onPointerDown={(e) => { backdropDown.current = e.target === e.currentTarget; }}
      onClick={(e) => { if (closeOnBackdrop && e.target === e.currentTarget && backdropDown.current) closeRef.current(); }}
    >
      <div ref={boxRef} role={layer === 'question' ? 'alertdialog' : 'dialog'} aria-modal="true" aria-labelledby={`${uid}-title`}
        aria-describedby={[subtitle ? `${uid}-sub` : '', describedBy || ''].filter(Boolean).join(' ') || undefined}
        tabIndex={-1}
        className={`desk-modal desk-sheet flex max-h-[94dvh] w-full flex-col overflow-hidden outline-none ${layer === 'question' ? 'sm:max-w-md' : wide ? 'sm:max-w-3xl' : 'sm:max-w-lg'}`}>
        <span aria-hidden="true" className="desk-grab sm:hidden" />
        <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-4 sm:px-6 sm:pt-5">
          <div className="min-w-0 pt-0.5">
            <h2 id={`${uid}-title`} className="text-[17px] font-semibold leading-snug text-slate-900">{title}</h2>
            {subtitle && <p id={`${uid}-sub`} className="mt-1 text-[14px] leading-relaxed text-slate-500">{subtitle}</p>}
          </div>
          <button type="button" onClick={() => closeRef.current()} aria-label="Close"
            className="-mr-2 -mt-1 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-[10px] text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900">
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div data-body className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5 pt-1 sm:px-6">{children}</div>
        {footer && (
          <div data-footer className="desk-modal-foot px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-4">{footer}</div>
        )}
      </div>
    </div>,
    document.body,
  );
};

export default SheetDialog;
