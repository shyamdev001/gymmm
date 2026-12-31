import React, { useId, useMemo, useRef, useState } from 'react';
import { toast } from 'react-hot-toast';
import { useQueryClient } from '@tanstack/react-query';
import Pager, { usePagination } from './Admin/Pager';
import AdminPageHeader from './Admin/AdminPageHeader';
import SheetDialog from './Admin/SheetDialog';
import { Expense, addExpense, deleteExpense } from '../utils/apiClient';
import { numberCodec, useSessionState } from '../hooks/useSessionState';
import { adminKeys, useExpensesMonth, useAdminInvalidate, useStoreSalesYear } from '../hooks/useAdminData';
import { saleReceipts } from '../utils/storeApi';
import { ptTotalForMonth, usePtSalesYear } from '../utils/ptSales';
import { istParts, todayIST } from '../utils/helpers';
import { uiConfirm } from '../store/useDialogStore';
import { FieldError } from '../utils/validate';

/**
 * What the gym spent in a month, against what came in (memberships + store), and what's
 * left over. Money that isn't known yet (still loading, or failed) is never shown as ₹0.
 */
interface ExpensesProps {
  getRevenue: (month: number, year: number) => number;
  /** Load state of membership history (so a failed/unfinished load isn't shown as ₹0) */
  revenueState?: 'idle' | 'loading' | 'loaded' | 'error';
  onRetryRevenue?: () => void;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const CATEGORIES: Expense['category'][] = ['Rent', 'Utilities', 'Salaries', 'Maintenance', 'Equipment', 'Marketing', 'Other'];
const LINK = 'st-link';
const round2 = (n: number) => Math.round(n * 100) / 100;
const rupees = (n: number) => `₹${Math.abs(round2(n)).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const shortDay = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short' }).format(d);
};

/** A new expense defaults to today when viewing this month, else the 1st of the month viewed */
const defaultDate = (month: number, year: number) => {
  const now = istParts(new Date());
  return now.month === month && now.year === year ? todayIST() : `${year}-${String(month + 1).padStart(2, '0')}-01`;
};

const MIN_DATE = '2015-01-01';
const MAX_AMOUNT = 10000000; // the server's cap (expenseController)
const maxDate = () => todayIST();

type Draft = { title: string; amount: string; category: Expense['category']; date: string; paymentMethod: Expense['paymentMethod']; description: string };
type Errors = Partial<Record<'title' | 'amount' | 'date', string>>;

const AddExpenseDialog: React.FC<{ month: number; year: number; onClose: () => void; onAdded: (date: string) => void }> = ({ month, year, onClose, onAdded }) => {
  const id = useId();
  const titleRef = useRef<HTMLInputElement>(null);
  const [d, setD] = useState<Draft>(() => ({ title: '', amount: '', category: 'Other', date: defaultDate(month, year), paymentMethod: 'Cash', description: '' }));
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => { setD((p) => ({ ...p, [k]: v })); setErrors((e) => ({ ...e, [k]: undefined })); };

  const save = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (saving) return;
    const raw = d.amount.replace(/[\s₹]/g, '');
    const amount = Number(raw);
    const next: Errors = {};
    if (!d.title.trim()) next.title = 'Say what it was for.';
    if (!raw) next.amount = 'Enter the amount.';
    else if (!/^\d+(\.\d{1,2})?$/.test(raw)) next.amount = 'Enter the amount in numbers only, like 2400 or 2400.50.';
    else if (amount <= 0) next.amount = 'Enter an amount above ₹0.';
    else if (amount > MAX_AMOUNT) next.amount = 'That’s more than ₹1,00,00,000. Check the number.';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date) || d.date < MIN_DATE || d.date > maxDate()) next.date = 'Pick the date it was paid (not in the future).';
    setErrors(next);
    if (Object.keys(next).length) {
      document.getElementById(`${id}-${Object.keys(next)[0]}`)?.focus();
      return;
    }
    setSaving(true);
    try {
      await addExpense({ title: d.title.trim(), amount, category: d.category, date: d.date, paymentMethod: d.paymentMethod, description: d.description.trim() });
      onAdded(d.date);
    } catch (err) {
      const field = err instanceof FieldError ? err.field : undefined;
      if (field === 'title' || field === 'amount' || field === 'date') {
        setErrors({ [field]: err instanceof Error ? err.message : 'Please check this.' });
        document.getElementById(`${id}-${field}`)?.focus();
      } else {
        toast.error(err instanceof Error && err.message ? err.message : 'Couldn’t save the expense. Try again.');
      }
      setSaving(false);
    }
  };

  const field = (k: keyof Errors) => ({
    id: `${id}-${k}`,
    'aria-invalid': errors[k] ? true : undefined,
    'aria-describedby': errors[k] ? `${id}-${k}-err` : undefined,
  });
  const err = (k: keyof Errors) => errors[k] && <p id={`${id}-${k}-err`} className="mt-1 text-[13px] text-[rgb(var(--c-red-600))]">{errors[k]}</p>;
  const label = 'mb-1.5 block text-[13.5px] font-semibold text-[rgb(var(--ink))]';

  return (
    <SheetDialog
      title="Add an expense"
      onRequestClose={() => { if (!saving) onClose(); }}
      initialFocusRef={titleRef}
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" aria-disabled={saving} onClick={() => { if (!saving) onClose(); }} className="btn-outline min-h-11 px-4 aria-disabled:opacity-60">Cancel</button>
          <button type="submit" form={`${id}-form`} aria-disabled={saving} className="btn-primary min-h-11 px-5 aria-disabled:opacity-60">
            {saving ? 'Saving…' : 'Save expense'}
          </button>
        </div>
      }
    >
      <form id={`${id}-form`} onSubmit={save} noValidate className="space-y-4">
        <div>
          <label htmlFor={`${id}-title`} className={label}>What was it for?</label>
          <input ref={titleRef} {...field('title')} value={d.title} onChange={(e) => set('title', e.target.value)} className="input-field min-h-11" placeholder="Electricity bill" maxLength={120} />
          {err('title')}
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={`${id}-amount`} className={label}>Amount (₹)</label>
            <input {...field('amount')} inputMode="decimal" value={d.amount} onChange={(e) => set('amount', e.target.value)} className="input-field min-h-11 st-num" />
            {err('amount')}
          </div>
          <div>
            <label htmlFor={`${id}-date`} className={label}>Date</label>
            <input {...field('date')} type="date" min={MIN_DATE} max={maxDate()} value={d.date} onChange={(e) => set('date', e.target.value)} className="input-field min-h-11" />
            {err('date')}
          </div>
          <div>
            <label htmlFor={`${id}-cat`} className={label}>Category</label>
            <select id={`${id}-cat`} value={d.category} onChange={(e) => set('category', e.target.value as Expense['category'])} className="input-field min-h-11">
              {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor={`${id}-paid`} className={label}>Paid by</label>
            <select id={`${id}-paid`} value={d.paymentMethod} onChange={(e) => set('paymentMethod', e.target.value as Expense['paymentMethod'])} className="input-field min-h-11">
              <option value="Cash">Cash</option>
              <option value="Online">Online</option>
            </select>
          </div>
        </div>
        <div>
          <label htmlFor={`${id}-notes`} className={label}>Notes <span className="font-normal text-[rgb(var(--surface-500))]">(optional)</span></label>
          <textarea id={`${id}-notes`} rows={2} value={d.description} onChange={(e) => set('description', e.target.value)} className="input-field resize-none" maxLength={500} />
        </div>
      </form>
    </SheetDialog>
  );
};

const Expenses: React.FC<ExpensesProps> = ({ getRevenue, revenueState = 'loaded', onRetryRevenue }) => {
  const uid = useId();
  const listHeading = useRef<HTMLHeadingElement>(null);
  const [adding, setAdding] = useState(false);
  // Kept across refresh / section switches
  const [month, setMonth] = useSessionState('expenses.month', () => istParts(new Date()).month, numberCodec);
  const [year, setYear] = useSessionState('expenses.year', () => istParts(new Date()).year, numberCodec);
  const period = `${MONTHS[month]} ${year}`;

  // Memoized: getRevenue scans every membership entry
  const membershipRevenue = useMemo(() => getRevenue(month, year), [getRevenue, month, year]);
  // Store income counts too, dated by when each payment was received (IST month)
  const storeSalesQ = useStoreSalesYear(year, { view: 'revenue' });
  const storeRevenue = useMemo(() => (storeSalesQ.data ?? [])
    .flatMap(saleReceipts)
    .filter((r) => { const p = istParts(r.date); return p.year === year && p.month === month; })
    .reduce((sum, r) => sum + r.amount, 0), [storeSalesQ.data, month, year]);
  // PT packages sold this month (cancelled ones excluded), dated by the day sold (IST)
  const ptSalesQ = usePtSalesYear(year);
  const ptRevenue = useMemo(() => ptTotalForMonth(ptSalesQ.data, year, month), [ptSalesQ.data, month, year]);
  // (rounded below, with the other totals)
  const incomeLoading = revenueState === 'idle' || revenueState === 'loading' || storeSalesQ.isPending || storeSalesQ.isPlaceholderData
    || ptSalesQ.isPending || ptSalesQ.isPlaceholderData;
  const incomeFailed = revenueState === 'error' || (storeSalesQ.isError && storeSalesQ.data === undefined)
    || (ptSalesQ.isError && ptSalesQ.data === undefined);
  const income = round2(membershipRevenue + storeRevenue + ptRevenue);

  const expensesQ = useExpensesMonth(month, year);
  const invalidate = useAdminInvalidate();
  const queryClient = useQueryClient();
  // A month shown from the previous month's cache (placeholder) isn't this month's data
  const expensesKnown = expensesQ.data !== undefined && !expensesQ.isPlaceholderData;
  const expenses: Expense[] = useMemo(() => (expensesKnown ? expensesQ.data ?? [] : []), [expensesKnown, expensesQ.data]);
  const spent = useMemo(() => round2(expenses.reduce((s, e) => s + (e.amount || 0), 0)), [expenses]);
  const byCategory = useMemo(() => {
    const m = new Map<string, number>();
    expenses.forEach((e) => m.set(e.category, (m.get(e.category) ?? 0) + (e.amount || 0)));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [expenses]);
  const pages = usePagination(expenses, 25, `${month}-${year}`);
  const left = round2(income - spent);
  const leftKnown = expensesKnown && !incomeLoading && !incomeFailed;

  const years = useMemo(() => {
    const now = istParts(new Date()).year;
    const list = new Set<number>([year]);
    for (let y = 2015; y <= now; y++) list.add(y);
    return [...list].sort((a, b) => b - a);
  }, [year]);

  const remove = async (x: Expense) => {
    const ok = await uiConfirm({
      title: `Delete “${x.title}”?`,
      message: `${rupees(x.amount)} on ${shortDay(x.date)}. This month’s totals will update.`,
      confirmLabel: 'Delete expense',
      tone: 'danger',
    });
    if (!ok) return;
    // Optimistic: remove the row from this month's cache now, roll back on failure
    const key = adminKeys.expensesMonth(year, month);
    await queryClient.cancelQueries({ queryKey: key });
    const snapshot = queryClient.getQueryData<Expense[]>(key);
    queryClient.setQueryData<Expense[]>(key, (prev) => (prev ?? []).filter((e) => e._id !== x._id));
    listHeading.current?.focus(); // the row (and its button) is gone
    try {
      await deleteExpense(x._id!);
      toast.success(`Deleted “${x.title}”.`);
    } catch {
      queryClient.setQueryData(key, snapshot);
      toast.error('Couldn’t delete it. Try again.');
    } finally {
      invalidate.expenses(); // also refreshes Reports' cached year data
    }
  };

  const onAdded = (date: string) => {
    setAdding(false);
    const p = istParts(date);
    toast.success(p.month === month && p.year === year ? 'Expense added.' : `Expense added to ${MONTHS[p.month]} ${p.year}.`);
    invalidate.expenses();
  };

  const pending = <span className="text-[15px] font-normal text-[rgb(var(--surface-500))]">Working it out…</span>;
  const select = 'st-select !h-10 !text-[14px]';

  return (
    <div className="space-y-5 pb-12">
      <AdminPageHeader
        title="Expenses"
        subtitle="What the gym spends, and what’s left each month after expenses."
        actions={
          <>
            <label htmlFor={`${uid}-m`} className="sr-only">Month</label>
            <select id={`${uid}-m`} value={month} onChange={(e) => setMonth(Number(e.target.value))} className={select}>
              {MONTHS.map((m, i) => <option key={m} value={i}>{m}</option>)}
            </select>
            <label htmlFor={`${uid}-y`} className="sr-only">Year</label>
            <select id={`${uid}-y`} value={year} onChange={(e) => setYear(Number(e.target.value))} className={select}>
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
            <button type="button" onClick={() => setAdding(true)} className="btn-primary st-btn-sm press">Add an expense</button>
          </>
        }
      />

      <section aria-labelledby={`${uid}-sum`} className="space-y-3">
        <h2 id={`${uid}-sum`} className="st-card-title">{period}</h2>
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="st-card st-kpi">
            <dt className="st-kpi-label">Came in</dt>
            <dd className="st-kpi-value text-[rgb(var(--ink))]">{incomeLoading ? pending : incomeFailed ? '—' : rupees(income)}</dd>
            {!incomeLoading && !incomeFailed && (
              <dd className="st-kpi-note">Memberships {rupees(membershipRevenue)} · Store {rupees(storeRevenue)}{ptRevenue > 0 && <> · PT {rupees(ptRevenue)}</>}</dd>
            )}
          </div>
          <div className="st-card st-kpi">
            <dt className="st-kpi-label">Spent</dt>
            <dd className="st-kpi-value text-[rgb(var(--ink))]">{expensesKnown ? rupees(spent) : expensesQ.isError ? '—' : pending}</dd>
            {expensesKnown && <dd className="st-kpi-note">{expenses.length} {expenses.length === 1 ? 'expense' : 'expenses'}</dd>}
          </div>
          <div className="st-card st-kpi">
            <dt className="st-kpi-label">{leftKnown && left < 0 ? 'Short by' : 'Left over'}</dt>
            <dd className={`st-kpi-value ${!leftKnown ? 'text-[rgb(var(--ink))]' : left < 0 ? 'text-[rgb(var(--c-red-600))]' : 'text-[rgb(var(--c-emerald-600))]'}`}>
              {leftKnown ? rupees(left) : incomeFailed || (expensesQ.isError && !expensesKnown) ? '—' : pending}
            </dd>
            {leftKnown && left < 0 && <dd className="st-kpi-note">More went out than came in.</dd>}
          </div>
        </dl>
        <p role="status" className="sr-only">
          {leftKnown ? `${period}: ${rupees(income)} came in, ${rupees(spent)} spent, ${rupees(left)} ${left < 0 ? 'short' : 'left over'}.` : ''}
        </p>
        {incomeFailed && (
          <p className="text-[13.5px] text-[rgb(var(--surface-700))]">
            Some income didn’t load, so the totals aren’t complete.{' '}
            <button type="button" className={`min-h-11 ${LINK}`} onClick={() => { onRetryRevenue?.(); if (storeSalesQ.isError) storeSalesQ.refetch(); if (ptSalesQ.isError) ptSalesQ.refetch(); }}>Try again</button>
          </p>
        )}
      </section>

      {byCategory.length > 0 && spent > 0 && (
        <section aria-labelledby={`${uid}-cat`} className="st-card space-y-3 p-4 sm:p-5">
          <h2 id={`${uid}-cat`} className="st-card-title">Where it went</h2>
          <dl className="max-w-2xl space-y-2">
            {byCategory.map(([cat, amt]) => (
              <div key={cat} className="grid grid-cols-[8rem_minmax(0,1fr)_6.5rem] items-center gap-3 text-[14px]">
                <dt className="text-[rgb(var(--surface-700))]">{cat}</dt>
                <dd aria-hidden="true" className="st-bar-track">
                  <div className="st-bar-fill" style={{ width: `${Math.max(2, Math.round((amt / spent) * 100))}%` }} />
                </dd>
                <dd className="text-right st-num text-[rgb(var(--ink))]">{rupees(amt)}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      <section aria-labelledby={`${uid}-list`} className="st-card overflow-hidden">
        <h2 id={`${uid}-list`} ref={listHeading} tabIndex={-1} className="st-card-title st-card-head is-ruled !outline-none">
          Expenses in {period}
        </h2>

        {expensesQ.isError && !expensesKnown ? (
          <div role="alert" className="st-note is-bad m-4 flex-col items-start gap-2">
            <p className="text-[14px] text-[rgb(var(--ink))]">Couldn’t load this month’s expenses. Check your connection, then try again.</p>
            <button type="button" onClick={() => expensesQ.refetch()} className="st-act">Try again</button>
          </div>
        ) : !expensesKnown ? (
          <div role="status" className="space-y-2 p-4">
            <span className="sr-only">Loading expenses…</span>
            {[0, 1, 2].map((i) => <div key={i} className="skeleton h-14 w-full" aria-hidden="true" />)}
          </div>
        ) : expenses.length === 0 ? (
          <p className="px-4 py-8 text-center text-[14px] text-[rgb(var(--surface-700))]">
            Nothing recorded for {period}.{' '}
            <button type="button" onClick={() => setAdding(true)} className={`min-h-11 ${LINK}`}>Add an expense</button>
          </p>
        ) : (
          <>
            <ul className="st-rows">
              {pages.pageItems.map((x) => (
                <li key={x._id} className="grid grid-cols-[3.75rem_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3 transition-colors hover:bg-[rgb(var(--surface-50))] sm:grid-cols-[4.5rem_minmax(0,1fr)_8rem_auto]">
                  <span className="st-num text-[13.5px] text-[rgb(var(--surface-500))]">{shortDay(x.date)}</span>
                  <div className="min-w-0">
                    <p className="truncate text-[14.5px] font-semibold text-[rgb(var(--ink))]">{x.title}</p>
                    <p className="truncate text-[13px] text-[rgb(var(--surface-500))]">
                      {x.category} · {x.paymentMethod}{x.description ? ` · ${x.description}` : ''}
                    </p>
                  </div>
                  <span className="text-right st-num text-[15px] font-semibold text-[rgb(var(--ink))] max-sm:col-start-3 max-sm:row-start-1">{rupees(x.amount)}</span>
                  <button type="button" onClick={() => remove(x)} aria-label={`Delete ${x.title}, ${shortDay(x.date)}`}
                    className="st-act is-danger justify-self-end max-sm:col-start-3">
                    Delete
                  </button>
                </li>
              ))}
            </ul>
            <Pager {...pages} noun="expenses" />
          </>
        )}
      </section>

      {adding && <AddExpenseDialog month={month} year={year} onClose={() => setAdding(false)} onAdded={onAdded} />}
    </div>
  );
};

export default Expenses;
