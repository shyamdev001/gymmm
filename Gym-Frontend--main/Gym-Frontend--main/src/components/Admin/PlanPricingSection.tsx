import { useUnsavedChanges } from '../../store/leaveGuard';
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Settings as SettingsType } from '../../utils/apiClient';
import { comparePlanKeys, getPlanDays, getPlanLabel, parseRupees, planKeyFor, planLengthDays } from '../../utils/helpers';

interface PlanPricingSectionProps {
  planPricing: SettingsType['planPricing'];
  onSave: (data: SettingsType['planPricing']) => void;
  isSaving: boolean;
}

type Unit = 'days' | 'months' | 'years';
const MAX_PRICE = 1_000_000;

const INPUT = 'input-field h-10 w-full min-w-0 px-3 text-base sm:text-[14px] aria-[invalid=true]:border-oxblood';
const LABEL = 'mb-1 block text-[13px] text-slate-600';
const QUIET_LINK = 'min-h-10 text-[13px] text-slate-500 underline decoration-1 underline-offset-4 hover:text-slate-900 disabled:opacity-40';

const rupees = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

/** Price per month (or per day for day plans), to compare plans at a glance. */
const rateOf = (plan: string, price: number): string | null => {
  if (!Number.isFinite(price) || price <= 0) return null;
  const days = getPlanDays(plan);
  if (days !== null) return `${rupees(price / days)} a day`;
  const len = planLengthDays(plan);
  return len ? `${rupees(price / (len / 30))} a month` : null;
};

const PlanPricingSection: React.FC<PlanPricingSectionProps> = ({ planPricing, onSave, isSaving }) => {
  const uid = useId();
  const id = (k: string) => `${uid}-${k}`;
  const saved = useMemo(() => (planPricing || {}) as Record<string, number>, [planPricing]);

  // Draft prices as typed text, so "" and "1,5" can be shown and flagged instead of becoming a number
  const toDraft = (p: Record<string, number>) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, String(v)]));
  const [draft, setDraft] = useState<Record<string, string>>(() => toDraft(saved));
  const [removed, setRemoved] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const [newCount, setNewCount] = useState('');
  const [newUnit, setNewUnit] = useState<Unit>('months');
  const [newPrice, setNewPrice] = useState('');
  const [addError, setAddError] = useState<{ field: 'count' | 'price' | 'form'; message: string } | null>(null);
  const newCountRef = useRef<HTMLInputElement>(null);

  // Re-seed only when the server's prices really changed: saving any other setting refetches
  // everything, and that used to wipe prices typed but not yet saved.
  const syncedRef = useRef(JSON.stringify(saved));
  useEffect(() => {
    const next = JSON.stringify(saved);
    if (next === syncedRef.current) return;
    syncedRef.current = next;
    setDraft(toDraft(saved));
    setRemoved([]);
    setErrors({});
  }, [saved]);
  useEffect(() => { if (!isSaving) setSaving(false); }, [isSaving]);

  const keys = useMemo(() => Object.keys(draft).sort(comparePlanKeys), [draft]);
  const added = keys.filter((k) => saved[k] === undefined);
  const changed = keys.filter((k) => saved[k] !== undefined && !removed.includes(k) && parseRupees(draft[k]) !== saved[k]);
  const isDirty = added.length + changed.length + removed.length > 0;
  const remaining = keys.filter((k) => !removed.includes(k));

  useUnsavedChanges(isDirty, 'Plans and prices');

  const priceError = (raw: string): string | null => {
    const n = parseRupees(raw);
    if (!raw.trim()) return 'Enter a price.';
    if (!Number.isFinite(n)) return 'Check the number, e.g. 1500 or 1,500.';
    if (n <= 0) return 'The price must be more than ₹0.';
    if (!Number.isInteger(n)) return 'Use whole rupees.';
    if (n > MAX_PRICE) return 'That’s more than ₹10,00,000. Check the number.';
    return null;
  };

  const setPrice = (k: string, v: string) => {
    setDraft((d) => ({ ...d, [k]: v.replace(/[^\d,₹\s.]/g, '') }));
    setErrors((e) => (e[k] ? { ...e, [k]: '' } : e));
  };

  const toggleRemove = (k: string) => {
    if (saved[k] === undefined) {
      // A plan added in this session just disappears; focus goes back to the add form
      setDraft(({ [k]: _drop, ...rest }) => rest);
      setErrors((e) => ({ ...e, _all: '' }));
      newCountRef.current?.focus();
      return;
    }
    setRemoved((r) => (r.includes(k) ? r.filter((x) => x !== k) : [...r, k]));
    setErrors((e) => ({ ...e, [k]: '', _all: '' }));
  };

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const count = Number(newCount);
    if (!Number.isInteger(count) || count < 1 || count > (newUnit === 'days' ? 365 : newUnit === 'months' ? 60 : 5)) {
      setAddError({ field: 'count', message: newUnit === 'days' ? 'Use 1 to 365 days.' : newUnit === 'months' ? 'Use 1 to 60 months.' : 'Use 1 to 5 years.' });
      newCountRef.current?.focus();
      return;
    }
    const key = planKeyFor(count, newUnit);
    // Same length under another key (e.g. "12month" and "yearly") is the same plan to a member
    const len = planLengthDays(key);
    const sameLength = (k: string) => k === key || (planLengthDays(k) !== null && planLengthDays(k) === len && getPlanDays(k) === getPlanDays(key));
    const live = keys.find((k) => sameLength(k) && !removed.includes(k));
    if (live) {
      setAddError({ field: 'count', message: `There’s already a ${getPlanLabel(live)} plan. Change its price in the list.` });
      return;
    }
    const clash = keys.find(sameLength); // marked for removal: adding it again keeps it
    const err = priceError(newPrice);
    if (err) { setAddError({ field: 'price', message: err }); document.getElementById(id('newPrice'))?.focus(); return; }
    if (clash) setRemoved((r) => r.filter((x) => x !== clash)); // re-adding a plan marked for removal keeps it
    setDraft((d) => ({ ...d, [clash || key]: String(parseRupees(newPrice)) }));
    setNewCount(''); setNewPrice(''); setAddError(null);
    setErrors((e) => ({ ...e, _all: '' }));
    newCountRef.current?.focus();
  };

  const handleSave = () => {
    if (isSaving || !isDirty) return;
    const errs: Record<string, string> = {};
    remaining.forEach((k) => { const m = priceError(draft[k]); if (m) errs[k] = m; });
    setErrors(errs);
    const firstBad = remaining.find((k) => errs[k]);
    if (firstBad) { document.getElementById(id(`price-${firstBad}`))?.focus(); return; }
    if (!remaining.some((k) => planLengthDays(k) !== null)) {
      setErrors({ _all: 'Keep at least one plan with a length, or members can’t join or renew.' });
      return;
    }
    const next = Object.fromEntries(remaining.map((k) => [k, parseRupees(draft[k])]));
    setSaving(true);
    onSave(next as SettingsType['planPricing']);
  };

  const undoAll = () => { setDraft(toDraft(saved)); setRemoved([]); setErrors({}); };

  const pendingAdd = Boolean(newCount || newPrice);
  const summary = [
    changed.length ? `${changed.length} price${changed.length > 1 ? 's' : ''} changed` : '',
    added.length ? `${added.length} plan${added.length > 1 ? 's' : ''} added` : '',
    removed.length ? `removing ${removed.map((k) => getPlanLabel(k)).join(', ')}` : '',
  ].filter(Boolean).join(', ');

  return (
    <div className="panel-card">
      <div className="border-b border-foil/50 px-5 pb-3 pt-5 sm:px-8">
        <h2 className="text-[19px] font-semibold text-slate-900">Plans and prices</h2>
        <p className="mt-0.5 max-w-[70ch] text-[13.5px] text-slate-500">
          What members can buy when they join or renew. A new price applies from the next join or renewal; members keep what they already paid.
        </p>
      </div>

      <fieldset disabled={isSaving} className="contents">
        <form className="px-5 pt-4 sm:px-8" noValidate onSubmit={(e) => { e.preventDefault(); handleSave(); }} aria-label="Plan prices">
          <table className="w-full text-[14px]">
            <caption className="sr-only">Membership plans and their prices</caption>
            <thead>
              <tr className="border-b border-slate-300 text-left text-[12.5px] text-slate-500">
                <th scope="col" className="py-2 pr-3 font-semibold">Plan</th>
                <th scope="col" className="w-32 py-2 pr-3 font-semibold sm:w-44">Price</th>
                <th scope="col" className="hidden py-2 pr-3 font-semibold sm:table-cell">Works out to</th>
                <th scope="col" className="w-px py-2"><span className="sr-only">Remove</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {keys.map((k) => {
                const isRemoved = removed.includes(k);
                const isNew = saved[k] === undefined;
                const price = parseRupees(draft[k]);
                const wasChanged = changed.includes(k);
                const unsellable = planLengthDays(k) === null;
                const rate = rateOf(k, price);
                return (
                  <tr key={k}>
                    <th scope="row" className="py-3 pr-3 text-left align-top font-normal">
                      <span className={`text-[15px] ${unsellable ? '' : 'whitespace-nowrap'} ${isRemoved ? 'text-slate-500 line-through' : 'text-slate-900'}`}>{getPlanLabel(k)}</span>
                      {isNew && <span className="ml-2 text-[12.5px] text-foil">New</span>}
                      {isRemoved && <p className="mt-0.5 text-[12.5px] text-slate-500">Will be removed when you save. Members on it keep their dates, but must pick another plan to renew.</p>}
                      {!isRemoved && unsellable && (
                        <p className="mt-0.5 text-[12.5px] text-amber-500">No length in its name, so members can’t buy it. Add it again below with a length.</p>
                      )}
                    </th>
                    <td className="py-2 pr-3 align-top">
                      {isRemoved ? (
                        <span className="block py-2 font-mono text-slate-500 line-through">{rupees(saved[k])}</span>
                      ) : (
                        <>
                          <div className="relative">
                            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden="true">₹</span>
                            <input
                              id={id(`price-${k}`)}
                              type="text"
                              inputMode="numeric"
                              autoComplete="off"
                              aria-label={`${getPlanLabel(k)} price in rupees`}
                              value={draft[k]}
                              onChange={(e) => setPrice(k, e.target.value)}
                              aria-invalid={errors[k] ? true : undefined}
                              aria-describedby={errors[k] ? id(`err-${k}`) : wasChanged ? id(`was-${k}`) : undefined}
                              className={`${INPUT} pl-7 text-right font-mono`}
                            />
                          </div>
                          {errors[k] && <p id={id(`err-${k}`)} className="mt-1 text-[12.5px] text-oxblood">{errors[k]}</p>}
                          {!errors[k] && wasChanged && (
                            <p id={id(`was-${k}`)} className="mt-1 text-right text-[12.5px] text-slate-500">was <span className="font-mono">{rupees(saved[k])}</span></p>
                          )}
                          {rate && <p className="mt-1 text-right text-[12.5px] text-slate-500 sm:hidden">{rate}</p>}
                        </>
                      )}
                    </td>
                    <td className="hidden py-3 pr-3 align-top font-mono text-[13px] text-slate-500 sm:table-cell">{!isRemoved && rate}</td>
                    <td className="py-2 align-top">
                      <button type="button" onClick={() => toggleRemove(k)}
                        aria-label={isRemoved ? `Keep ${getPlanLabel(k)}` : `Remove ${getPlanLabel(k)}`}
                        className={`${QUIET_LINK} whitespace-nowrap px-1`}>
                        {isRemoved ? 'Keep' : 'Remove'}
                      </button>
                    </td>
                  </tr>
                );
              })}
              {keys.length === 0 && (
                <tr><td colSpan={4} className="py-6 text-[14px] text-slate-500">No plans yet. Add the first one below.</td></tr>
              )}
            </tbody>
          </table>
          {errors._all && <p className="mt-2 text-[13px] text-oxblood" role="alert">{errors._all}</p>}
        </form>

        <form onSubmit={handleAdd} noValidate className="mx-5 mt-6 border-t border-slate-300 pb-6 pt-4 sm:mx-8" aria-labelledby={id('addH')}>
          <h3 id={id('addH')} className="mb-3 text-[15px] font-semibold text-slate-900">Add a plan</h3>
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-24">
              <label htmlFor={id('newCount')} className={LABEL}>Length</label>
              <input ref={newCountRef} id={id('newCount')} type="text" inputMode="numeric" autoComplete="off" value={newCount}
                onChange={(e) => { setNewCount(e.target.value.replace(/\D/g, '').slice(0, 3)); setAddError(null); }}
                aria-invalid={addError?.field === 'count' ? true : undefined} aria-describedby={addError?.field === 'count' ? id('addErr') : undefined}
                className={`${INPUT} font-mono`} />
            </div>
            <div className="w-32">
              <label htmlFor={id('newUnit')} className={LABEL}><span className="sr-only">Length in</span>&nbsp;</label>
              <select id={id('newUnit')} value={newUnit} onChange={(e) => { setNewUnit(e.target.value as Unit); setAddError(null); }} className={INPUT}>
                <option value="days">days</option>
                <option value="months">months</option>
                <option value="years">years</option>
              </select>
            </div>
            <div className="w-40">
              <label htmlFor={id('newPrice')} className={LABEL}>Price</label>
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden="true">₹</span>
                <input id={id('newPrice')} type="text" inputMode="numeric" autoComplete="off" value={newPrice}
                  onChange={(e) => { setNewPrice(e.target.value.replace(/[^\d,₹\s.]/g, '')); setAddError(null); }}
                  aria-invalid={addError?.field === 'price' ? true : undefined} aria-describedby={addError?.field === 'price' ? id('addErr') : undefined}
                  className={`${INPUT} pl-7 text-right font-mono`} />
              </div>
            </div>
            <button type="submit" disabled={!newCount || !newPrice} className="btn-outline px-4 disabled:opacity-50">Add to the list</button>
          </div>
          {addError
            ? <p id={id('addErr')} className="mt-2 text-[12.5px] text-oxblood" role="alert">{addError.message}</p>
            : <p className="mt-2 text-[12.5px] text-slate-500">
                {newCount && Number(newCount) > 0
                  ? <>It will show as <span className="text-slate-700">{getPlanLabel(planKeyFor(Number(newCount), newUnit))}</span>. Save to put it on sale.</>
                  : 'The length sets the membership dates, so every plan needs one.'}
              </p>}
        </form>
      </fieldset>

      <div className={`sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-x-4 gap-y-2 rounded-b-2xl border-t bg-white px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-8 ${isDirty ? 'border-foil/50' : 'border-slate-200'}`}>
        <p className="mr-auto text-[13px] text-slate-500" aria-live="polite">
          {isDirty ? `Not saved: ${summary}.` : 'Prices saved'}
          {pendingAdd && <span className="text-amber-500"> The plan typed under “Add a plan” isn’t in the list yet.</span>}
        </p>
        {isDirty && <button type="button" onClick={undoAll} disabled={isSaving} className={QUIET_LINK}>Undo changes</button>}
        <button type="button" onClick={handleSave} disabled={isSaving || !isDirty} className="btn-primary !min-h-11 px-5 disabled:opacity-50">
          {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {saving ? 'Saving…' : 'Save prices'}
        </button>
      </div>
    </div>
  );
};

export default PlanPricingSection;
