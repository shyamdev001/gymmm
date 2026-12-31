import React, { useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, Eye, EyeOff } from 'lucide-react';
import SheetDialog from './Admin/SheetDialog';
import { DialogTone, useDialogStore } from '../store/useDialogStore';
import { useAuthStore } from '../store/useAuthStore';

type Active = NonNullable<ReturnType<typeof useDialogStore.getState>['active']>;

/** The yes button's weight: a risky action is printed in oxblood, everything else in the gym's ink */
const CONFIRM_BTN: Record<DialogTone, string> = {
  brand: 'btn-primary',
  success: 'btn-primary',
  danger: 'btn-danger',
};
const BTN = 'min-h-11 w-full px-5 text-[14px] sm:w-auto';

/** One question: a confirm (yes / no) or a prompt (a value). Remounted per question. */
const Question: React.FC<{ active: Active; closeWith: (result: boolean | string | null) => void }> = ({ active, closeWith }) => {
  const uid = useId();
  const isConfirm = active.kind === 'confirm';
  const tone: DialogTone = active.options.tone ?? 'brand';
  const prompt = active.kind === 'prompt' ? active.options : null;

  const [value, setValue] = useState(prompt?.defaultValue ?? '');
  const [error, setError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  // Prompts start in their field; a risky confirm starts on Cancel so a stray Enter does no harm
  const initialFocusRef = prompt ? inputRef : tone === 'danger' ? cancelRef : confirmRef;

  useEffect(() => {
    // SheetDialog has focused the field; a filled or copy-only value is selected, ready to replace or copy
    if (prompt && (prompt.readOnly || prompt.defaultValue)) inputRef.current?.select();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const dismiss = () => closeWith(isConfirm ? false : null);

  const submit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!prompt) return;
    const problem = prompt.validate?.(value) ?? null;
    if (problem) {
      setError(problem);
      inputRef.current?.focus();
      return;
    }
    closeWith(value);
  };

  const footer = (
    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
      <button ref={cancelRef} type="button" onClick={dismiss} className={`btn-outline ${BTN}`}>
        {active.options.cancelLabel ?? 'Cancel'}
      </button>
      <button ref={confirmRef} type={prompt ? 'submit' : 'button'} form={prompt ? `${uid}-form` : undefined}
        onClick={prompt ? undefined : () => closeWith(true)} className={`${CONFIRM_BTN[tone]} ${BTN}`}>
        {active.options.confirmLabel ?? (isConfirm ? 'Confirm' : 'OK')}
      </button>
    </div>
  );

  return (
    <SheetDialog layer="question" title={active.options.title} subtitle={active.options.subtitle}
      onRequestClose={dismiss} initialFocusRef={initialFocusRef} footer={footer}
      describedBy={active.kind === 'confirm' || prompt?.message ? `${uid}-msg` : undefined}>
      {active.kind === 'confirm' ? (
        tone === 'danger' ? (
          <p id={`${uid}-msg`} className="desk-danger-note">
            <AlertTriangle size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>{active.options.message}</span>
          </p>
        ) : (
          <p id={`${uid}-msg`} className="text-[15px] leading-relaxed text-slate-700">{active.options.message}</p>
        )
      ) : (
        <form id={`${uid}-form`} onSubmit={submit} noValidate className="space-y-4">
          {prompt?.message && <p id={`${uid}-msg`} className="text-[15px] leading-relaxed text-slate-700">{prompt.message}</p>}
          <div>
            <label htmlFor={`${uid}-field`} className={prompt?.label ? 'desk-label' : 'sr-only'}>
              {prompt?.label || active.options.title}
            </label>
            <div className="relative">
              <input
                ref={inputRef}
                id={`${uid}-field`}
                type={prompt?.inputType === 'password' ? (showPassword ? 'text' : 'password') : prompt?.inputType ?? 'text'}
                inputMode={prompt?.inputType === 'number' ? 'decimal' : undefined}
                value={value}
                readOnly={prompt?.readOnly}
                autoComplete={prompt?.autoComplete ?? 'off'}
                placeholder={prompt?.placeholder}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${uid}-error` : prompt?.hint ? `${uid}-hint` : undefined}
                onFocus={(e) => { if (prompt?.readOnly) e.currentTarget.select(); }}
                onChange={(e) => {
                  if (prompt?.readOnly) return;
                  setValue(e.target.value);
                  if (error) setError(null);
                }}
                className={`input-field min-h-11 w-full px-3 text-[15px] ${prompt?.inputType === 'password' ? 'pr-12' : ''} ${prompt?.readOnly ? 'font-mono' : ''}`}
              />
              {prompt?.inputType === 'password' && (
                <button type="button" onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-0 top-0 inline-flex h-full min-w-11 items-center justify-center text-slate-500 hover:text-slate-900">
                  {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                </button>
              )}
            </div>
            {error ? (
              <p id={`${uid}-error`} role="alert" className="desk-error">{error}</p>
            ) : prompt?.hint ? (
              <p id={`${uid}-hint`} className="desk-help">{prompt.hint}</p>
            ) : null}
          </div>
        </form>
      )}
    </SheetDialog>
  );
};

/** Each question gets its own mount, so focus and the typed value start fresh for the next one */
const keys = new WeakMap<object, number>();
let nextKey = 0;
const keyFor = (o: object) => {
  if (!keys.has(o)) keys.set(o, ++nextKey);
  return keys.get(o)!;
};

/**
 * Global host for the app's confirm and prompt boxes (uiConfirm / uiPrompt), in place of the
 * browser's own popups. Built on SheetDialog: a bottom sheet on phones, a centred box from sm up,
 * shown above any open sheet and owning the keyboard while it is up.
 */
const DialogHost: React.FC = () => {
  const active = useDialogStore((s) => s.active);
  const closeWith = useDialogStore((s) => s.closeWith);
  // While the staff sign-in box is up, a question waits (it would sit hidden behind it and take Enter)
  const sessionExpired = useAuthStore((s) => s.sessionExpired);
  if (!active || sessionExpired) return null;
  return <Question key={keyFor(active)} active={active} closeWith={closeWith} />;
};

export default DialogHost;
