import { useEffect } from 'react';

/**
 * Lets the open admin section stop the sidebar (or any other route out)
 * from silently throwing away unsaved work.
 *
 * A section with unsaved changes registers a check that asks the user and
 * resolves true to leave. Only one section is open at a time, so one slot.
 */
type Check = () => Promise<boolean> | boolean;

let current: Check | null = null;

/** Register a check; returns the function that removes it. */
export const setLeaveGuard = (check: Check) => {
  current = check;
  return () => {
    if (current === check) current = null;
  };
};

/** Ask the open section whether it's fine to leave. */
export const confirmLeave = async (): Promise<boolean> => {
  if (current) {
    let ok = true;
    try { ok = Boolean(await current()); } catch { ok = true; }
    if (!ok) return false;
  }
  return askAboutUnsaved();
};

/*
 * Pages with several forms (Settings) mark each unsaved form here instead. Leaving then asks
 * once, naming every unsaved part.
 */
const unsaved = new Map<symbol, string>();
type Asker = (message: string) => Promise<boolean>;
let ask: Asker = async (message) => {
  const { uiConfirm } = await import('./useDialogStore');
  return uiConfirm({ title: 'Leave without saving?', message, confirmLabel: 'Leave without saving', tone: 'danger' });
};

/** Replace how the question is asked (tests) */
export const setUnsavedAsker = (fn: Asker) => { ask = fn; };

/** Mark one form as having unsaved changes; returns the function that clears the mark. */
export const markUnsaved = (label: string) => {
  const key = Symbol(label);
  unsaved.set(key, label);
  return () => { unsaved.delete(key); };
};

const joinNames = (names: string[]) =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

const askAboutUnsaved = async (): Promise<boolean> => {
  if (!unsaved.size) return true;
  const names = [...new Set(unsaved.values())];
  try {
    return Boolean(await ask(`Your changes to ${joinNames(names)} haven’t been saved and will be lost.`));
  } catch {
    return true;
  }
};

/** Warn on reload/close and on leaving through the app while `dirty` is true. */
export const useUnsavedChanges = (dirty: boolean, label: string) => {
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    const clear = markUnsaved(label);
    return () => { window.removeEventListener('beforeunload', warn); clear(); };
  }, [dirty, label]);
};
