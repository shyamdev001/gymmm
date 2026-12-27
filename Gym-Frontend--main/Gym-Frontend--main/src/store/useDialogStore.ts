import { create } from 'zustand';

export type DialogTone = 'brand' | 'danger' | 'success';
export type DialogIconKind = 'confirm' | 'danger' | 'password' | 'amount' | 'link' | 'question';

export interface ConfirmDialogOptions {
  title: string;
  subtitle?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: DialogTone;
  icon?: DialogIconKind;
}

export interface PromptDialogOptions {
  title: string;
  subtitle?: string;
  message?: string;
  label?: string;
  placeholder?: string;
  defaultValue?: string;
  inputType?: 'text' | 'password' | 'number' | 'url';
  readOnly?: boolean;
  hint?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: DialogTone;
  icon?: DialogIconKind;
  autoComplete?: string;
  validate?: (value: string) => string | null;
}

type ActiveDialog =
  | {
      kind: 'confirm';
      options: ConfirmDialogOptions;
      resolve: (value: boolean) => void;
    }
  | {
      kind: 'prompt';
      options: PromptDialogOptions;
      resolve: (value: string | null) => void;
    };

interface DialogStore {
  active: ActiveDialog | null;
  queue: ActiveDialog[];
  enqueue: (dialog: ActiveDialog) => void;
  closeWith: (result: boolean | string | null) => void;
}

export const useDialogStore = create<DialogStore>((set, get) => ({
  active: null,
  queue: [],
  enqueue: (dialog) => {
    const { active, queue } = get();
    if (!active) {
      set({ active: dialog });
    } else {
      set({ queue: [...queue, dialog] });
    }
  },
  closeWith: (result) => {
    const { active, queue } = get();
    if (!active) return;

    const [next, ...rest] = queue;
    set({ active: next ?? null, queue: rest });

    if (active.kind === 'confirm') {
      active.resolve(Boolean(result));
    } else {
      active.resolve(typeof result === 'string' ? result : null);
    }
  },
}));

/** Open a themed UI confirmation dialog and resolve with true (confirmed) or false (cancelled). */
export function uiConfirm(options: ConfirmDialogOptions): Promise<boolean> {
  return new Promise((resolve) => {
    useDialogStore.getState().enqueue({ kind: 'confirm', options, resolve });
  });
}

/** Open a themed UI input prompt dialog and resolve with the submitted string or null on cancel. */
export function uiPrompt(options: PromptDialogOptions): Promise<string | null> {
  return new Promise((resolve) => {
    useDialogStore.getState().enqueue({ kind: 'prompt', options, resolve });
  });
}
