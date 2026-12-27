import { useId, useState } from 'react';
import { changePin, requestPinCode, resetPin } from './memberSession';

const PIN_LENGTH = 6;
const digits = (v: string, max: number) => v.replace(/\D/g, '').slice(0, max);
const inputClass = 'input-field min-h-12 font-mono text-center tracking-[0.3em] text-[18px]';
const labelClass = 'mb-1.5 block text-[13.5px] font-semibold text-slate-800';
const primaryClass = 'btn-primary min-h-12 w-full text-[15px] disabled:cursor-not-allowed disabled:opacity-60';

const PinField = ({ label, value, onChange, autoFocus }: { label: string; value: string; onChange: (v: string) => void; autoFocus?: boolean }) => {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className={labelClass}>{label}</label>
      <input
        id={id}
        type="password"
        inputMode="numeric"
        autoComplete="off"
        autoFocus={autoFocus}
        maxLength={PIN_LENGTH}
        value={value}
        onChange={(e) => onChange(digits(e.target.value, PIN_LENGTH))}
        placeholder="••••••"
        className={inputClass}
      />
    </div>
  );
};

const ErrorLine = ({ text }: { text: string }) =>
  text ? <p role="alert" className="text-[13.5px] text-oxblood">{text}</p> : null;

/** Validates locally what can be checked here; the server applies the full rules. */
const localPinProblem = (pin: string, confirm: string) => {
  if (pin.length !== PIN_LENGTH) return `Your PIN must be ${PIN_LENGTH} digits.`;
  if (pin !== confirm) return 'The two PINs do not match.';
  return '';
};

interface ChooseProps {
  token: string;
  /** Known when the member just signed in with a PIN from reception: then it is not asked again. */
  currentPin?: string;
  onSaved: (newToken: string) => void;
  onCancel?: () => void;
  /** Told when saving starts and ends (the screen blocks signing out meanwhile). */
  onBusyChange?: (busy: boolean) => void;
}

/** Choose a new PIN (first sign-in with reception's PIN, or "Change PIN" in the profile). */
export const ChoosePinForm = ({ token, currentPin, onSaved, onCancel, onBusyChange }: ChooseProps) => {
  const [current, setCurrent] = useState('');
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = (currentPin === undefined && current.length !== PIN_LENGTH)
      ? `Enter your current ${PIN_LENGTH}-digit PIN.`
      : localPinProblem(pin, confirm);
    if (problem) { setError(problem); return; }
    setBusy(true);
    onBusyChange?.(true);
    setError('');
    const r = await changePin(token, currentPin ?? current, pin);
    setBusy(false);
    onBusyChange?.(false);
    if (r.ok) onSaved(r.token);
    else setError(r.message);
  };

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {currentPin === undefined && <PinField label="Current PIN" value={current} onChange={setCurrent} autoFocus />}
      <PinField label="New PIN" value={pin} onChange={setPin} autoFocus={currentPin !== undefined} />
      <PinField label="Confirm new PIN" value={confirm} onChange={setConfirm} />
      <p className="text-[13px] text-slate-500">Six digits only you know. Not your phone number, birthday, or 123456.</p>
      <ErrorLine text={error} />
      <button type="submit" disabled={busy} className={primaryClass}>{busy ? 'Saving…' : 'Save PIN'}</button>
      {onCancel && (
        <button type="button" onClick={onCancel} disabled={busy} className="inline-flex min-h-11 w-full items-center justify-center text-[14px] text-slate-500 underline-offset-4 hover:underline disabled:opacity-50">Cancel</button>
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
  const phoneId = useId();
  const codeId = useId();
  const [phone, setPhone] = useState(digits(initialPhone, 10));
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [notice, setNotice] = useState('');
  const [code, setCode] = useState('');
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const sendCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (phone.length !== 10) { setError('Enter your 10-digit mobile number.'); return; }
    setBusy(true);
    setError('');
    const r = await requestPinCode(phone);
    setBusy(false);
    if (!r.ok) { setError(r.message); return; }
    setNotice(r.message);
    setStep('code');
  };

  const setNewPin = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = code.length !== 6 ? 'Enter the 6-digit code from the email.' : localPinProblem(pin, confirm);
    if (problem) { setError(problem); return; }
    setBusy(true);
    setError('');
    const r = await resetPin(phone, code, pin);
    setBusy(false);
    if (r.ok) onDone(phone, pin);
    else setError(r.message);
  };

  if (step === 'phone') {
    return (
      <form onSubmit={sendCode} className="space-y-4" noValidate>
        <p className="text-[14px] text-slate-600">We will email a code to the address on your membership. No email on file? Ask reception for a PIN.</p>
        <div>
          <label htmlFor={phoneId} className={labelClass}>Mobile number</label>
          <input
            id={phoneId}
            type="tel"
            inputMode="numeric"
            autoComplete="tel-national"
            value={phone}
            onChange={(e) => setPhone(digits(e.target.value, 10))}
            className={inputClass.replace('tracking-[0.3em]', 'tracking-wider').replace('text-center ', '')}
          />
        </div>
        <ErrorLine text={error} />
        <button type="submit" disabled={busy} className={primaryClass}>{busy ? 'Sending…' : 'Send code'}</button>
        <button type="button" onClick={onCancel} className="inline-flex min-h-11 w-full items-center justify-center text-[14px] text-slate-500 underline-offset-4 hover:underline">Back to sign in</button>
      </form>
    );
  }

  return (
    <form onSubmit={setNewPin} className="space-y-4" noValidate>
      <p className="text-[14px] text-slate-600">{notice}</p>
      <div>
        <label htmlFor={codeId} className={labelClass}>Code from the email</label>
        <input
          id={codeId}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          maxLength={6}
          value={code}
          onChange={(e) => setCode(digits(e.target.value, 6))}
          className={inputClass}
        />
      </div>
      <PinField label="New PIN" value={pin} onChange={setPin} />
      <PinField label="Confirm new PIN" value={confirm} onChange={setConfirm} />
      <ErrorLine text={error} />
      <button type="submit" disabled={busy} className={primaryClass}>{busy ? 'Saving…' : 'Set PIN'}</button>
      <button type="button" onClick={() => { setStep('phone'); setError(''); }} className="inline-flex min-h-11 w-full items-center justify-center text-[14px] text-slate-500 underline-offset-4 hover:underline">
        Send a new code
      </button>
    </form>
  );
};
