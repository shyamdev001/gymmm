import { useId, useState } from 'react';
import { changePin, requestPinCode, resetPin } from './memberSession';
import { LIMITS, focusFirstError, newPinError, normalizePhone, phoneError, pinFormatError } from '../../utils/memberValidate';
import { PinBoxes, Spinner } from './parts';
import { typePhone } from '../../utils/helpers';

const PIN_LENGTH = LIMITS.pin;
const digits = (v: string, max: number) => v.replace(/\D/g, '').slice(0, max);
const inputClass = 'input-field min-h-12 text-[16px] tabular-nums';
const labelClass = 'mb-1.5 block text-[13.5px] font-semibold text-slate-800';
const primaryClass = 'btn-primary press min-h-12 w-full text-[15px] disabled:cursor-not-allowed disabled:opacity-70';
const quietClass = 'press inline-flex min-h-11 w-full items-center justify-center rounded-[10px] text-[14px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50';

/** A message under one field, tied to it with aria-describedby. */
const FieldError = ({ id, text }: { id: string; text?: string }) =>
  text ? <p id={id} role="alert" className="mt-1.5 text-[13px] text-oxblood">{text}</p> : null;

interface PinFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  onBlur?: () => void;
  error?: string;
  autoFocus?: boolean;
  /** 'current-password' for a PIN the member already has; new PINs get 'one-time-code' so no password is suggested. */
  autoComplete?: string;
}

const PinField = ({ id, label, value, onChange, onBlur, error, autoFocus, autoComplete = 'one-time-code' }: PinFieldProps) => (
  <div>
    <label htmlFor={id} className={labelClass}>{label}</label>
    <PinBoxes
      id={id}
      length={PIN_LENGTH}
      autoComplete={autoComplete}
      autoFocus={autoFocus}
      required
      value={value}
      onValue={onChange}
      onBlur={onBlur}
      invalid={Boolean(error)}
      aria-describedby={error ? `${id}-error` : undefined}
    />
    <FieldError id={`${id}-error`} text={error} />
  </div>
);

const ErrorLine = ({ text }: { text: string }) =>
  text ? <p role="alert" className="rounded-[10px] bg-[rgb(var(--c-rose-50))] px-3 py-2.5 text-[14px] text-[rgb(var(--c-rose-700))]">{text}</p> : null;

type PinErrors = Partial<Record<'current' | 'pin' | 'confirm' | 'phone' | 'code', string>>;

/** New PIN + confirmation, with the server's rules checked here first. */
const checkNewPin = (pin: string, confirm: string, phone?: string): PinErrors => {
  const out: PinErrors = {};
  const weak = newPinError(pin, phone);
  if (weak) out.pin = weak;
  if (!confirm) out.confirm = 'Please type the new PIN again.';
  else if (!out.pin && pin !== confirm) out.confirm = 'The two PINs do not match.';
  return out;
};

/** Server field names -> this form's fields */
const SERVER_FIELD: Record<string, keyof PinErrors> = { newPin: 'pin', currentPin: 'current', phone: 'phone', code: 'code' };

interface ChooseProps {
  token: string;
  /** Known when the member just signed in with a PIN from reception: then it is not asked again. */
  currentPin?: string;
  /** The member's mobile number: a PIN made from its digits is turned down. */
  phone?: string;
  onSaved: (newToken: string) => void;
  onCancel?: () => void;
  /** Told when saving starts and ends (the screen blocks signing out meanwhile). */
  onBusyChange?: (busy: boolean) => void;
}

/** Choose a new PIN (first sign-in with reception's PIN, or "Change PIN" in the profile). */
export const ChoosePinForm = ({ token, currentPin, phone, onSaved, onCancel, onBusyChange }: ChooseProps) => {
  const base = useId().replace(/:/g, '');
  const ids = { current: `${base}-current`, pin: `${base}-new`, confirm: `${base}-confirm` };
  const [current, setCurrent] = useState('');
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<PinErrors>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const validate = (): PinErrors => {
    const out: PinErrors = {};
    if (currentPin === undefined) {
      const c = pinFormatError(current, 'current PIN');
      if (c) out.current = c;
    }
    return { ...out, ...checkNewPin(pin, confirm, phone) };
  };

  // On leaving a field, show only that field's problem (and never for a field just tabbed past)
  const blur = (key: keyof PinErrors, value: string) => () => {
    if (!value && !errors[key]) return;
    setErrors((prev) => ({ ...prev, [key]: validate()[key] }));
  };
  const change = (key: keyof PinErrors, set: (v: string) => void) => (v: string) => {
    set(v);
    setError('');
    if (errors[key]) setErrors((prev) => ({ ...prev, [key]: undefined }));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const found = validate();
    setErrors(found);
    if (focusFirstError(['current', 'pin', 'confirm'] as const, found, (k) => ids[k])) return;
    setBusy(true);
    onBusyChange?.(true);
    setError('');
    const r = await changePin(token, currentPin ?? current, pin);
    setBusy(false);
    onBusyChange?.(false);
    if (r.ok) { onSaved(r.token); return; }
    const field = r.field ? SERVER_FIELD[r.field] : undefined;
    if (field === 'pin' || (field === 'current' && currentPin === undefined)) {
      const fieldErrors = { [field]: r.message } as PinErrors;
      setErrors(fieldErrors);
      focusFirstError(['current', 'pin'] as const, fieldErrors, (k) => ids[k]);
    } else setError(r.message);
  };

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {currentPin === undefined && (
        <PinField id={ids.current} label="Current PIN" value={current} onChange={change('current', setCurrent)} onBlur={blur('current', current)}
          error={errors.current} autoComplete="current-password" autoFocus />
      )}
      <PinField id={ids.pin} label="New PIN" value={pin} onChange={change('pin', setPin)} onBlur={blur('pin', pin)} error={errors.pin} autoFocus={currentPin !== undefined} />
      <PinField id={ids.confirm} label="Confirm new PIN" value={confirm} onChange={change('confirm', setConfirm)} onBlur={blur('confirm', confirm)} error={errors.confirm} />
      <p className="text-[13px] text-slate-500">Six digits only you know. Not your phone number, birthday, or 123456.</p>
      <ErrorLine text={error} />
      <button type="submit" disabled={busy} className={primaryClass}>{busy ? <><Spinner /> Saving…</> : 'Save PIN'}</button>
      {onCancel && (
        <button type="button" onClick={onCancel} disabled={busy} className={quietClass}>Cancel</button>
      )}
    </form>
  );
};

interface ForgotProps {
  initialPhone: string;
  /** PIN set: sign in with these. */
  onDone: (phone: string, pin: string) => void;
  onCancel: () => void;
}

/** "Forgot PIN / first time": a code to the email on the membership, then a new PIN. */
export const ForgotPinFlow = ({ initialPhone, onDone, onCancel }: ForgotProps) => {
  const base = useId().replace(/:/g, '');
  const ids = { phone: `${base}-phone`, code: `${base}-code`, pin: `${base}-new`, confirm: `${base}-confirm` };
  const [phone, setPhone] = useState(() => {
    const clean = normalizePhone(initialPhone);
    return clean.length === 10 ? clean : digits(initialPhone, 10);
  });
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [notice, setNotice] = useState('');
  const [code, setCode] = useState('');
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<PinErrors>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const clearField = (key: keyof PinErrors) => {
    setError('');
    if (errors[key]) setErrors((prev) => ({ ...prev, [key]: undefined }));
  };

  const sendCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const clean = normalizePhone(phone);
    const problem = phoneError(clean);
    if (problem) {
      setErrors({ phone: problem });
      focusFirstError(['phone'] as const, { phone: problem }, () => ids.phone);
      return;
    }
    setPhone(clean);
    setBusy(true);
    setError('');
    const r = await requestPinCode(clean);
    setBusy(false);
    if (!r.ok) {
      if (r.field === 'phone') setErrors({ phone: r.message });
      else setError(r.message);
      return;
    }
    setErrors({});
    setNotice(r.message);
    setStep('code');
  };

  const validateCodeStep = (): PinErrors => {
    const out: PinErrors = {};
    if (!/^\d{6}$/.test(code)) out.code = 'Please enter the 6-digit code from the email.';
    return { ...out, ...checkNewPin(pin, confirm, phone) };
  };

  const blur = (key: keyof PinErrors, value: string) => () => {
    if (!value && !errors[key]) return;
    setErrors((prev) => ({ ...prev, [key]: validateCodeStep()[key] }));
  };

  const setNewPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const found = validateCodeStep();
    setErrors(found);
    if (focusFirstError(['code', 'pin', 'confirm'] as const, found, (k) => ids[k])) return;
    setBusy(true);
    setError('');
    const r = await resetPin(phone, code, pin);
    setBusy(false);
    if (r.ok) { onDone(phone, pin); return; }
    if (r.field === 'newPin') {
      setErrors({ pin: r.message });
      focusFirstError(['pin'] as const, { pin: r.message }, () => ids.pin);
    } else setError(r.message);
  };

  if (step === 'phone') {
    return (
      <form onSubmit={sendCode} className="space-y-4" noValidate>
        <p className="text-[14px] text-slate-600">We will email a code to the address on your membership. No email on file? Ask reception for a PIN.</p>
        <div>
          <label htmlFor={ids.phone} className={labelClass}>Mobile number</label>
          <input
            id={ids.phone}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            maxLength={LIMITS.phoneInput}
            required
            value={phone}
            onChange={(e) => { setPhone(typePhone(e.target.value)); clearField('phone'); }}
            onBlur={() => {
              const clean = normalizePhone(phone);
              if (/^\d{10}$/.test(clean)) setPhone(clean);
              if (phone.trim()) setErrors((prev) => ({ ...prev, phone: phoneError(clean) || undefined }));
            }}
            placeholder="10 digits"
            aria-invalid={errors.phone ? true : undefined}
            aria-describedby={errors.phone ? `${ids.phone}-error` : undefined}
            className={inputClass}
          />
          <FieldError id={`${ids.phone}-error`} text={errors.phone} />
        </div>
        <ErrorLine text={error} />
        <button type="submit" disabled={busy} className={primaryClass}>{busy ? <><Spinner /> Sending…</> : 'Send code'}</button>
        <button type="button" onClick={onCancel} className={quietClass}>Back to sign in</button>
      </form>
    );
  }

  return (
    <form onSubmit={setNewPin} className="space-y-4" noValidate>
      <p className="text-[14px] text-slate-600">{notice}</p>
      <div>
        <label htmlFor={ids.code} className={labelClass}>Code from the email</label>
        <PinBoxes
          id={ids.code}
          type="text"
          length={LIMITS.emailCode}
          autoComplete="one-time-code"
          autoFocus
          required
          value={code}
          onValue={(v) => { setCode(digits(v, LIMITS.emailCode)); clearField('code'); }}
          onBlur={blur('code', code)}
          invalid={Boolean(errors.code)}
          aria-describedby={errors.code ? `${ids.code}-error` : undefined}
        />
        <FieldError id={`${ids.code}-error`} text={errors.code} />
      </div>
      <PinField id={ids.pin} label="New PIN" value={pin} onChange={(v) => { setPin(v); clearField('pin'); }} onBlur={blur('pin', pin)} error={errors.pin} />
      <PinField id={ids.confirm} label="Confirm new PIN" value={confirm} onChange={(v) => { setConfirm(v); clearField('confirm'); }} onBlur={blur('confirm', confirm)} error={errors.confirm} />
      <ErrorLine text={error} />
      <button type="submit" disabled={busy} className={primaryClass}>{busy ? <><Spinner /> Saving…</> : 'Set PIN'}</button>
      <button type="button" onClick={() => { setStep('phone'); setError(''); setErrors({}); }} className={quietClass}>
        Send a new code
      </button>
    </form>
  );
};
