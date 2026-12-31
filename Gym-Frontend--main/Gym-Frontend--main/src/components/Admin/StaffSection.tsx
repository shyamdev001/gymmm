import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { toast } from 'react-hot-toast';
import { ChevronLeft, ChevronRight, Eye, EyeOff, Loader2, Plus, RefreshCw } from 'lucide-react';
import {
  apiClient, listStaff, createStaff, updateStaff, deleteStaff,
  StaffMember, StaffRoleName,
} from '../../utils/apiClient';
import { uiConfirm } from '../../store/useDialogStore';
import SheetDialog from './SheetDialog';
import { isEmail, moneyError, parseMoney, passwordError } from '../../utils/validate';

/**
 * Staff: who can sign in to the admin, as what, and how many days each came to work.
 * The server holds the hard rules (you can't demote yourself, one owner must stay active);
 * this page explains them and shows the server's answer inside the dialog that asked.
 */
interface Props {
  /** Opens the Permissions page, where what each role may open is set */
  onOpenPermissions?: () => void;
}

type Load = 'loading' | 'ready' | 'error';
interface AttendanceRow { staffId: string; name: string; role: string; daysWorked: number; lastDate: string | null }

const PASSWORD_HINT = 'At least 8 characters, with letters and numbers.';
/** The same rule as the server's (utils/passwordRule.js) */
const passwordProblem = (p: string) => {
  const bad = passwordError(p);
  return bad && p ? PASSWORD_HINT : bad;
};

const ROLES: Array<[StaffRoleName, string, string]> = [
  ['receptionist', 'Receptionist', 'The front desk: check-ins, members, renewals, inquiries and the shop.'],
  ['trainer', 'Trainer', 'Their assigned members, diet and workout plans, and PT sessions.'],
  ['owner', 'Owner', 'Everything, including money, settings and staff accounts.'],
];
const roleName = (r: string) => ROLES.find(([id]) => id === r)?.[1] || 'Owner';
const asRole = (r: StaffRoleName) => (r === 'owner' ? 'an owner' : `a ${roleName(r).toLowerCase()}`);

const LINK = 'font-semibold text-brand-700 underline decoration-brand-500/30 decoration-1 underline-offset-4 hover:decoration-brand-500';
const INPUT = 'input-field h-11 w-full min-w-0 px-3 text-base sm:text-[14px] aria-[invalid=true]:border-rose-500';
const LABEL = 'desk-label';
const CHOICE = 'relative flex min-h-11 cursor-pointer items-start gap-3 rounded-[10px] border px-3 py-2.5 text-left transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-600 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60';

const IST = 'Asia/Kolkata';
const istDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: IST }).format(d);
const lastSeen = (iso?: string) => {
  if (!iso) return 'Never signed in';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Never signed in';
  const days = Math.round((Date.parse(istDay(new Date())) - Date.parse(istDay(d))) / 864e5);
  const time = new Intl.DateTimeFormat('en-IN', { timeZone: IST, hour: 'numeric', minute: '2-digit' }).format(d);
  if (days <= 0) return `Signed in today, ${time}`;
  if (days === 1) return `Signed in yesterday, ${time}`;
  if (days < 30) return `Signed in ${days} days ago`;
  return `Signed in ${new Intl.DateTimeFormat('en-GB', { timeZone: IST, day: 'numeric', month: 'short', year: 'numeric' }).format(d)}`;
};
const monthName = (m: number, y: number) => new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m, 1)));
const shortDate = (ymd: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${ymd}T00:00:00Z`));
const currentMonth = () => { const d = new Date(Date.now() + 5.5 * 3600e3); return { m: d.getUTCMonth(), y: d.getUTCFullYear() }; };

/* ---------------------------------------------------------------- account dialog */

type AccountTarget = { mode: 'add' } | { mode: 'edit'; person: StaffMember; isMe: boolean };
type Field = 'name' | 'email' | 'password';

const AccountDialog: React.FC<{ target: AccountTarget; onClose: () => void; onSaved: (text: string, rowGone?: boolean) => void }> = ({ target, onClose, onSaved }) => {
  const uid = useId();
  const editing = target.mode === 'edit' ? target.person : null;
  const isMe = target.mode === 'edit' && target.isMe;
  const [name, setName] = useState(editing?.name || '');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [role, setRole] = useState<StaffRoleName>(editing?.role || 'receptionist');
  const [active, setActive] = useState(editing ? editing.isActive : true);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [serverError, setServerError] = useState('');
  const [busy, setBusy] = useState(false);

  const changes: Partial<{ name: string; role: StaffRoleName; isActive: boolean; password: string }> = {};
  if (editing) {
    if (name.trim() && name.trim() !== (editing.name || '')) changes.name = name.trim();
    if (role !== editing.role) changes.role = role;
    if (active !== editing.isActive) changes.isActive = active;
    if (password) changes.password = password;
  }
  const dirty = editing ? Object.keys(changes).length > 0 : Boolean(name || email || password);
  const signsOut = Boolean(editing && !isMe && (changes.role || changes.isActive === false || changes.password));

  const clearError = (k: Field) => { setErrors((x) => ({ ...x, [k]: undefined })); setServerError(''); };

  const requestClose = async () => {
    if (busy) return;
    if (dirty && !(await uiConfirm({ title: 'Discard changes?', message: 'What you typed here will be lost.', confirmLabel: 'Discard', tone: 'danger' }))) return;
    onClose();
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const next: Partial<Record<Field, string>> = {};
    if (!name.trim()) next.name = 'Enter their name.';
    if (!editing && !email.trim()) next.email = 'Enter the email they will sign in with.';
    else if (!editing && !isEmail(email)) next.email = 'Enter a valid email, like name@example.com.';
    const pwBad = !editing || password ? passwordProblem(password) : undefined;
    if (pwBad) next.password = pwBad;
    setErrors(next);
    setServerError('');
    const firstBad = (Object.keys(next) as Field[])[0];
    if (firstBad) { document.getElementById(`${uid}-${firstBad}`)?.focus(); return; }
    if (editing && !dirty) { onClose(); return; }
    setBusy(true);
    try {
      if (editing) {
        await updateStaff(editing.id, changes);
        const who = changes.name || editing.name || editing.email;
        onSaved(changes.role ? `${who} is now ${asRole(changes.role)}.` : `${who}'s account is updated.`);
      } else {
        await createStaff({ name: name.trim(), email: email.trim().toLowerCase(), password, role });
        onSaved(`${name.trim()} can now sign in as ${asRole(role)}.`);
      }
    } catch (err) {
      const message = (err as Error).message || 'That didn’t save. Try again.';
      // The server's answers about one field go next to it
      const field: Field | null = /email/i.test(message) && !editing ? 'email' : /password/i.test(message) ? 'password' : null;
      if (field) {
        setErrors({ [field]: message });
        document.getElementById(`${uid}-${field}`)?.focus();
      } else setServerError(message);
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!editing || busy) return;
    const who = editing.name || editing.email;
    const ok = await uiConfirm({
      title: `Delete ${who}'s account?`,
      message: `${who} won't be able to sign in any more, and they leave Days at work, past months included. Record any salary still owed first. To pause their sign-in instead, untick “Can sign in”.`,
      confirmLabel: 'Delete account',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    setServerError('');
    try {
      await deleteStaff(editing.id);
      onSaved(`${who}'s account is deleted.`, true);
    } catch (err) {
      setServerError((err as Error).message || 'That didn’t delete. Try again.');
      setBusy(false);
    }
  };

  const fieldProps = (key: Field) => ({
    id: `${uid}-${key}`,
    'aria-invalid': errors[key] ? true : undefined,
    'aria-describedby': errors[key] ? `${uid}-${key}-err` : key === 'password' ? `${uid}-pw-hint` : undefined,
  });
  const fieldError = (key: Field) =>
    errors[key] ? <p id={`${uid}-${key}-err`} className="mt-1 text-[13px] text-rose-600">{errors[key]}</p> : null;

  return (
    <SheetDialog
      title={editing ? (editing.name || editing.email) : 'Add a staff member'}
      subtitle={editing ? editing.email : 'They sign in to this admin with the email and password you set here.'}
      onRequestClose={requestClose}
      footer={
        <div className="space-y-2">
          {serverError && <p role="alert" className="text-[13.5px] text-rose-600">{serverError}</p>}
          {signsOut && !serverError && <p className="text-[13px] text-slate-500">Saving signs them out on every device.</p>}
          <div className="flex items-center justify-end gap-2">
            <button type="button" onClick={requestClose} className="btn-outline min-h-11 px-4">Cancel</button>
            <button type="submit" form={`${uid}-form`} aria-disabled={busy} className="btn-primary min-h-11 px-5 aria-disabled:opacity-60">
              {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {editing ? 'Save changes' : 'Add account'}
            </button>
          </div>
        </div>
      }
    >
      <form id={`${uid}-form`} onSubmit={submit} noValidate className="space-y-4">
        <div>
          <label htmlFor={`${uid}-name`} className={LABEL}>Name</label>
          <input {...fieldProps('name')} value={name} maxLength={80} autoComplete="off" className={INPUT}
            onChange={(e) => { setName(e.target.value); clearError('name'); }} />
          {fieldError('name')}
        </div>

        {!editing && (
          <div>
            <label htmlFor={`${uid}-email`} className={LABEL}>Email, for signing in</label>
            <input {...fieldProps('email')} type="email" inputMode="email" value={email} maxLength={120} autoComplete="off" spellCheck={false}
              className={INPUT} onChange={(e) => { setEmail(e.target.value); clearError('email'); }} />
            {fieldError('email')}
          </div>
        )}

        <div>
          <label htmlFor={`${uid}-password`} className={LABEL}>{editing ? 'Password, only to set a new one' : 'Password'}</label>
          <div className="relative">
            <input {...fieldProps('password')} type={showPw ? 'text' : 'password'} value={password} maxLength={128} autoComplete="new-password"
              className={`${INPUT} pr-12`} onChange={(e) => { setPassword(e.target.value); clearError('password'); }} />
            <button type="button" onClick={() => setShowPw((v) => !v)} aria-label="Show password" aria-pressed={showPw}
              className="absolute inset-y-0 right-0 inline-flex min-w-11 items-center justify-center text-slate-500 hover:text-slate-900">
              {showPw ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
            </button>
          </div>
          {errors.password ? fieldError('password') : (
            <p id={`${uid}-pw-hint`} className="mt-1 text-[13px] text-slate-500">
              {PASSWORD_HINT}{editing ? ' Leave it empty to keep their current one.' : ' Tell them in person; it isn’t sent to them.'}
            </p>
          )}
        </div>

        <fieldset>
          <legend className={LABEL}>Role</legend>
          <div className="space-y-2">
            {ROLES.map(([id, label, what]) => (
              <label key={id} className={`${CHOICE} ${role === id ? 'border-brand-500 bg-slate-200' : 'border-slate-300 hover:bg-slate-200'}`}>
                <input type="radio" name={`${uid}-role`} value={id} checked={role === id} disabled={isMe}
                  aria-labelledby={`${uid}-r-${id}`} aria-describedby={isMe ? `${uid}-r-${id}-d ${uid}-self` : `${uid}-r-${id}-d`}
                  onChange={() => { setRole(id); setServerError(''); }} className="sr-only" />
                <span aria-hidden="true" className={`mt-1 h-3.5 w-3.5 shrink-0 rounded-full border ${role === id ? 'border-brand-500 bg-brand-500' : 'border-slate-400'}`} />
                <span>
                  <span id={`${uid}-r-${id}`} className={`block text-[14px] ${role === id ? 'font-semibold text-slate-900' : 'text-slate-800'}`}>{label}</span>
                  <span id={`${uid}-r-${id}-d`} className="block text-[13px] text-slate-500">{what}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        {editing && (
          <label className={`flex min-h-11 items-center gap-3 text-[14px] text-slate-800 ${isMe ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}>
            <input type="checkbox" checked={active} disabled={isMe} aria-describedby={isMe ? `${uid}-self` : undefined} onChange={(e) => { setActive(e.target.checked); setServerError(''); }}
              className="h-4 w-4 accent-[rgb(var(--brand-600))]" />
            Can sign in
          </label>
        )}

        {isMe && <p id={`${uid}-self`} className="text-[13px] text-slate-500">You can't change your own role or turn off your own sign-in. Another owner can.</p>}

        {editing && !isMe && (
          <div className="border-t border-slate-200 pt-2">
            <button type="button" onClick={remove} aria-disabled={busy}
              className="min-h-11 text-[13.5px] font-semibold text-rose-600 underline decoration-1 underline-offset-4 aria-disabled:opacity-50">
              Delete this account
            </button>
            <p className="text-[13px] text-slate-500">To stop someone signing in for a while, untick “Can sign in” instead.</p>
          </div>
        )}
      </form>
    </SheetDialog>
  );
};

/* ---------------------------------------------------------------- salary dialog */

const SalaryDialog: React.FC<{ row: AttendanceRow; month: { m: number; y: number }; onClose: () => void; onSaved: (text: string) => void }> = ({ row, month, onClose, onSaved }) => {
  const uid = useId();
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<'Online' | 'Cash'>('Online');
  const [error, setError] = useState('');
  const [serverError, setServerError] = useState('');
  const [busy, setBusy] = useState(false);
  const label = monthName(month.m, month.y);

  const requestClose = async () => {
    if (busy) return;
    if (amount && !(await uiConfirm({ title: 'Discard this salary?', message: 'The amount you typed will be lost.', confirmLabel: 'Discard', tone: 'danger' }))) return;
    onClose();
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const n = parseMoney(amount);
    if (moneyError(amount, { allowZero: false })) {
      setError('Enter the salary paid, more than ₹0.');
      document.getElementById(`${uid}-amt`)?.focus();
      return;
    }
    setError(''); setServerError(''); setBusy(true);
    try {
      const res = await apiClient('/api/staff/payroll-sync', {
        method: 'POST',
        body: JSON.stringify({ staffName: row.name, staffId: row.staffId, amount: n, daysWorked: row.daysWorked, month: month.m, year: month.y, paymentMethod: method }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body.status !== 'success') throw new Error(body.message || 'That didn’t save. Try again.');
      onSaved(`${row.name}'s ${label} salary is in Expenses.`);
    } catch (err) {
      setServerError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <SheetDialog
      title={`Record ${row.name}'s salary`}
      subtitle={`${label} · ${row.daysWorked} ${row.daysWorked === 1 ? 'day' : 'days'} at work`}
      onRequestClose={requestClose}
      footer={
        <div className="space-y-2">
          {serverError && <p role="alert" className="text-[13.5px] text-rose-600">{serverError}</p>}
          <div className="flex items-center justify-end gap-2">
            <button type="button" onClick={requestClose} className="btn-outline min-h-11 px-4">Cancel</button>
            <button type="submit" form={`${uid}-form`} aria-disabled={busy} className="btn-primary min-h-11 px-5 aria-disabled:opacity-60">
              {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              Record salary
            </button>
          </div>
        </div>
      }
    >
      <form id={`${uid}-form`} onSubmit={submit} noValidate className="space-y-4">
        <div>
          <label htmlFor={`${uid}-amt`} className={LABEL}>Amount paid (₹)</label>
          <input id={`${uid}-amt`} inputMode="decimal" value={amount} placeholder="12000" autoComplete="off"
            aria-invalid={error ? true : undefined} aria-describedby={error ? `${uid}-amt-err` : undefined}
            onChange={(e) => { setAmount(e.target.value.replace(/[^\d.]/g, '')); setError(''); setServerError(''); }}
            className={`${INPUT} font-mono`} />
          {error && <p id={`${uid}-amt-err`} className="mt-1 text-[13px] text-rose-600">{error}</p>}
        </div>
        <fieldset>
          <legend className={LABEL}>Paid by</legend>
          <div className="grid grid-cols-2 gap-2">
            {(['Online', 'Cash'] as const).map((m) => (
              <label key={m} className={`${CHOICE} items-center justify-center ${method === m ? 'border-brand-500 bg-slate-200 font-semibold text-slate-900' : 'border-slate-300 text-slate-600 hover:bg-slate-200'}`}>
                <input type="radio" name={`${uid}-method`} checked={method === m} onChange={() => setMethod(m)} className="sr-only" />
                <span className="text-[14px]">{m === 'Online' ? 'Bank or UPI' : 'Cash'}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <p className="text-[13px] text-slate-500">
          This adds an expense under Salaries, dated today, so it counts in this month’s expenses. Each person gets one salary per month here; record anything extra as a normal expense.
        </p>
      </form>
    </SheetDialog>
  );
};

/* ---------------------------------------------------------------- page */

const StaffSection: React.FC<Props> = ({ onOpenPermissions }) => {
  const uid = useId();
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [me, setMe] = useState('');
  const [load, setLoad] = useState<Load>('loading');
  const [dialog, setDialog] = useState<AccountTarget | null>(null);
  const [month, setMonth] = useState(currentMonth);
  const [att, setAtt] = useState<AttendanceRow[]>([]);
  const [attLoad, setAttLoad] = useState<Load>('loading');
  const [paying, setPaying] = useState<AttendanceRow | null>(null);
  const attSeq = useRef(0);
  const staffSeq = useRef(0);
  const attFor = useRef('');
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [stale, setStale] = useState(false);

  const loadStaff = useCallback(async () => {
    const id = ++staffSeq.current;
    setLoad((l) => (l === 'ready' ? l : 'loading'));
    try {
      const res = await listStaff();
      if (id !== staffSeq.current) return;
      setStaff(res.data);
      setMe(res.me || '');
      setLoad('ready');
      setStale(false);
    } catch {
      if (id !== staffSeq.current) return;
      // A list already on screen stays, marked as possibly out of date
      setLoad((l) => { if (l === 'ready') setStale(true); return l === 'ready' ? l : 'error'; });
    }
  }, []);

  const loadAttendance = useCallback(async () => {
    const id = ++attSeq.current;
    const key = `${month.y}-${month.m}`;
    // Skeleton only for a new month: a refresh keeps the table, and the focus inside it, in place
    if (attFor.current !== key) setAttLoad('loading');
    try {
      const res = await apiClient(`/api/staff/attendance?month=${month.m}&year=${month.y}`);
      const body = await res.json().catch(() => ({}));
      if (id !== attSeq.current) return;
      if (!res.ok || body.status !== 'success' || !Array.isArray(body.data)) throw new Error('bad answer');
      setAtt(body.data);
      attFor.current = key;
      setAttLoad('ready');
    } catch {
      if (id === attSeq.current) { attFor.current = ''; setAttLoad('error'); }
    }
  }, [month]);

  useEffect(() => { loadStaff(); }, [loadStaff]);
  useEffect(() => { loadAttendance(); }, [loadAttendance]);

  const saved = (text: string, rowGone?: boolean) => {
    setDialog(null);
    setPaying(null);
    toast.success(text);
    // The row that opened the dialog is going away: start again from the page heading
    if (rowGone) requestAnimationFrame(() => headingRef.current?.focus());
    loadStaff();
    loadAttendance();
  };

  const now = currentMonth();
  const atLatest = month.y > now.y || (month.y === now.y && month.m >= now.m);
  const shift = (step: number) => {
    if (step > 0 && atLatest) return;
    setMonth(({ m, y }) => {
      const t = y * 12 + m + step;
      return { m: ((t % 12) + 12) % 12, y: Math.floor(t / 12) };
    });
  };
  const owners = staff.filter((s) => s.role === 'owner' && s.isActive).length;
  const accountOf = (id: string) => staff.find((s) => String(s.id) === String(id));

  return (
    <div className="enter max-w-5xl space-y-6 pb-12">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 ref={headingRef} tabIndex={-1} className="text-[22px] font-semibold text-slate-900 outline-none">Staff</h1>
          <p className="max-w-2xl text-[13.5px] text-slate-500">
            {load === 'ready' ? `${staff.length} ${staff.length === 1 ? 'account' : 'accounts'}. ` : ''}
            Owners can do everything. What receptionists and trainers can open is set under{' '}
            {onOpenPermissions
              ? <button type="button" onClick={onOpenPermissions} className={LINK}>Permissions</button>
              : 'Permissions'}.
          </p>
        </div>
        <button type="button" onClick={() => setDialog({ mode: 'add' })} className="btn-primary press inline-flex min-h-11 shrink-0 items-center gap-2 self-start px-4 sm:self-auto">
          <Plus className="h-4 w-4" aria-hidden="true" /> Add staff member
        </button>
      </header>

      <section aria-labelledby={`${uid}-acc`} className="desk-card overflow-hidden">
        <div className="desk-card-head"><h2 id={`${uid}-acc`}>Accounts</h2><p>Who can sign in to the staff app.</p></div>
        {load === 'loading' && (
          <div role="status" className="space-y-3 p-4">
            <span className="sr-only">Loading staff…</span>
            {[0, 1, 2].map((i) => <div key={i} aria-hidden="true" className="flex items-center gap-3"><span className="skeleton h-10 w-10 rounded-full" /><span className="flex-1 space-y-1.5"><span className="skeleton block h-3.5 w-40" /><span className="skeleton block h-3 w-56 max-w-full" /></span></div>)}
          </div>
        )}
        {load === 'error' && (
          <div className="desk-note is-warn">
            <p className="text-[14px] font-semibold text-slate-900">Couldn't load staff.</p>
            <p className="text-[13.5px] text-slate-600">Check the connection, then try again.</p>
            <button type="button" onClick={loadStaff} className={`mt-1 inline-flex min-h-11 items-center gap-1.5 text-[13.5px] ${LINK}`}>
              <RefreshCw size={14} aria-hidden="true" /> Try again
            </button>
          </div>
        )}
        {load === 'ready' && (
          <ul aria-label="Staff accounts" className="divide-y divide-slate-100">
            {staff.map((s) => {
              const isMe = String(s.id) === me;
              const who = s.name || s.email;
              return (
                <li key={s.id} aria-label={who}
                  className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-3 transition-colors hover:bg-slate-50 lg:grid-cols-[2.5rem_minmax(0,1fr)_10rem_12rem_auto]">
                  <span aria-hidden="true" className="avatar h-10 w-10 text-[13px]">
                    {who.trim().split(/\s+/).map((w) => w.charAt(0)).slice(0, 2).join('').toUpperCase()}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-[14.5px] font-semibold text-slate-900">
                      {who}{isMe && <span className="chip chip-mute ml-2 align-middle">You</span>}
                    </p>
                    <p className="truncate font-mono text-[12.5px] text-slate-500">{s.email}</p>
                    <p className="text-[13px] text-slate-600 lg:hidden">
                      {roleName(s.role)}
                      {!s.isActive && <span className="text-rose-600"> · Can't sign in</span>}
                      <span className="text-slate-500"> · {lastSeen(s.lastLoginAt)}</span>
                    </p>
                  </div>
                  <span className="hidden lg:flex lg:flex-wrap lg:gap-1.5">
                    <span className={`chip ${s.role === 'owner' ? 'chip-brand' : 'chip-mute'}`}>{roleName(s.role)}</span>
                    {!s.isActive && <span className="chip chip-bad">Can't sign in</span>}
                  </span>
                  <span className="hidden text-[13px] text-slate-500 lg:block">{lastSeen(s.lastLoginAt)}</span>
                  <button type="button" onClick={() => setDialog({ mode: 'edit', person: s, isMe })}
                    aria-label={`Change ${who}`}
                    className="btn-outline !min-h-9 px-3 text-[13px]">
                    Change
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {load === 'ready' && stale && (
          <p role="status" className="desk-note is-warn m-4 text-[13.5px]">
            This list may be out of date: it couldn't refresh.{' '}
            <button type="button" onClick={loadStaff} className={`inline-flex min-h-11 items-center align-middle ${LINK}`}>Refresh</button>
          </p>
        )}
        {load === 'ready' && owners === 1 && (
          <p className="border-t border-slate-100 bg-slate-50 px-4 py-3 text-[13px] text-slate-500">There is one owner account. A second owner keeps the gym in control if that sign-in is ever lost.</p>
        )}
      </section>

      <section aria-labelledby={`${uid}-att`} className="desk-card overflow-hidden">
        <div className="desk-card-head flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id={`${uid}-att`}>Days at work, {monthName(month.m, month.y)}</h2>
            <p className="sr-only" aria-live="polite">{attLoad === 'ready' ? `Showing ${monthName(month.m, month.y)}` : ''}</p>
            <p>A day counts when the person pressed Punch in, at the bottom of the menu.</p>
          </div>
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => shift(-1)} aria-label="Previous month"
              className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-[10px] border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900">
              <ChevronLeft size={18} aria-hidden="true" />
            </button>
            <button type="button" onClick={() => shift(1)} aria-disabled={atLatest} aria-label="Next month"
              className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-[10px] border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 aria-disabled:cursor-default aria-disabled:opacity-30 aria-disabled:hover:bg-transparent">
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
        </div>

        {attLoad === 'loading' && (
          <div role="status" className="space-y-2 p-4">
            <span className="sr-only">Loading days at work…</span>
            {[0, 1].map((i) => <span key={i} aria-hidden="true" className="skeleton block h-11" />)}
          </div>
        )}
        {attLoad === 'error' && (
          <div className="desk-note is-warn">
            <p className="text-[14px] text-slate-900">Couldn't load days at work.</p>
            <button type="button" onClick={loadAttendance} className={`inline-flex min-h-11 items-center gap-1.5 text-[13.5px] ${LINK}`}>
              <RefreshCw size={14} aria-hidden="true" /> Try again
            </button>
          </div>
        )}
        {attLoad === 'ready' && (att.length === 0 ? (
          <p className="empty">No staff accounts yet.</p>
        ) : (
          <div className="overflow-x-auto"><table className="desk-table">
            <caption className="sr-only">Days at work in {monthName(month.m, month.y)}</caption>
            <thead>
              <tr>
                <th scope="col">Staff</th>
                <th scope="col" className="hidden sm:table-cell">Role</th>
                <th scope="col" className="num">Days</th>
                <th scope="col" className="hidden sm:table-cell">Last day in</th>
                <th scope="col" className="num"><span className="sr-only">Salary</span></th>
              </tr>
            </thead>
            <tbody>
              {att.map((r) => {
                const off = accountOf(r.staffId)?.isActive === false;
                return (
                  <tr key={r.staffId}>
                    <td className="font-medium text-slate-900">
                      {r.name}
                      <span className="block text-[12.5px] text-slate-500 sm:hidden">{roleName(r.role)}{off ? ', can’t sign in' : ''}{r.lastDate ? ` · last in ${shortDate(r.lastDate)}` : ''}</span>
                    </td>
                    <td className="hidden sm:table-cell">{roleName(r.role)}{off ? ', can’t sign in' : ''}</td>
                    <td className="num font-semibold text-slate-900">{r.daysWorked}</td>
                    <td className="hidden sm:table-cell">{r.lastDate ? shortDate(r.lastDate) : '–'}</td>
                    <td className="num !py-2">
                      <button type="button" onClick={() => setPaying(r)} aria-label={`Record salary for ${r.name}`}
                        className="btn-outline !min-h-9 whitespace-nowrap px-3 text-[13px]">
                        Record salary
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        ))}
      </section>

      {dialog && <AccountDialog target={dialog} onClose={() => setDialog(null)} onSaved={saved} />}
      {paying && <SalaryDialog row={paying} month={month} onClose={() => setPaying(null)} onSaved={saved} />}
    </div>
  );
};

export default StaffSection;
