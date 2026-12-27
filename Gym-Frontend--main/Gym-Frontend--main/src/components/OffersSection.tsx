import { useUnsavedChanges } from '../store/leaveGuard';
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { comparePlanKeys, getPlanLabel } from '../utils/helpers';
import {
  applyOfferDiscount, istEndPreset, istPartsFromIso, isoFromIstParts, offerAppliesToPlan,
  offerStatus, winningOfferIndex, type Offer as SharedOffer,
} from '../utils/offers';

export type Offer = SharedOffer;

interface OffersSectionProps {
  offers: Offer[];
  /** Plan prices on sale now, to show what each plan costs after the offer */
  planPricing: Record<string, number>;
  onSave: (data: Offer[]) => void;
  isSaving: boolean;
}

interface Draft {
  key: string;
  /** The saved offer this came from (keeps its _id and any field this form doesn't edit) */
  orig: Offer | null;
  name: string;
  description: string;
  discountType: 'fixed' | 'percentage';
  value: string;
  plansMode: 'all' | 'some';
  plans: string[];
  isActive: boolean;
  endMode: 'none' | 'date';
  endDate: string;
  endTime: string;
  endIso: string;
  removed: boolean;
}

const INPUT = 'input-field h-10 w-full min-w-0 px-3 text-base sm:text-[14px] [color-scheme:dark] aria-[invalid=true]:border-oxblood';
const LABEL = 'mb-1 block text-[13px] text-slate-600';
const QUIET = 'min-h-10 text-[13px] text-slate-500 underline decoration-1 underline-offset-4 hover:text-slate-900 disabled:opacity-40';
const LINK = 'min-h-10 text-[13px] font-semibold text-foil underline decoration-1 underline-offset-4 hover:text-slate-900';
const CHOICE = 'relative inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-[3px] border px-3 text-[13.5px] has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-foil';
const choiceTone = (on: boolean) => (on ? 'border-foil bg-slate-200 text-slate-900' : 'border-slate-300 text-slate-600 hover:border-slate-400');

const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const fmtWhen = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
const keyOf = (o: Offer, i: number) => String((o as Offer & { _id?: string })._id ?? `saved-${i}`);

const toDraft = (o: Offer, i: number): Draft => {
  const parts = o.validUntil ? istPartsFromIso(o.validUntil) : null;
  return {
    key: keyOf(o, i), orig: o,
    name: o.name || '', description: o.description || '',
    discountType: o.discountType === 'percentage' ? 'percentage' : 'fixed',
    value: Number.isFinite(Number(o.discountValue)) ? String(o.discountValue) : '',
    plansMode: o.applicablePlans?.length ? 'some' : 'all', plans: [...(o.applicablePlans || [])],
    isActive: o.isActive !== false,
    endMode: parts ? 'date' : 'none', endDate: parts?.date || '', endTime: parts?.time || '23:59', endIso: parts ? (o.validUntil as string) : '',
    removed: false,
  };
};

/** What would be saved for a draft. NaN values stay NaN so validation, not saving, deals with them. */
const toOffer = (d: Draft): Offer => {
  const { validUntil: _old, ...rest } = d.orig || ({} as Offer);
  return {
    ...rest,
    name: d.name.trim(),
    description: d.description.trim(),
    discountType: d.discountType,
    discountValue: d.value.trim() === '' ? NaN : Number(d.value),
    applicablePlans: d.plansMode === 'all' ? [] : d.plans,
    isActive: d.isActive,
    ...(d.endMode === 'date' && d.endIso ? { validUntil: d.endIso } : {}),
  };
};

const comparable = (o: Offer) => JSON.stringify([o.name?.trim(), (o.description || '').trim(), o.discountType, Number(o.discountValue),
  [...(o.applicablePlans || [])].sort(), o.isActive !== false, o.validUntil ? new Date(o.validUntil).getTime() : null]);

let newKey = 0;

const OffersSection: React.FC<OffersSectionProps> = ({ offers = [], planPricing, onSave, isSaving }) => {
  const uid = useId();
  const [drafts, setDrafts] = useState<Draft[]>(() => offers.map(toDraft));
  const [errors, setErrors] = useState<Record<string, Record<string, string>>>({});
  const [saving, setSaving] = useState(false);
  /** Element id to focus after the next render (errors, new offers, moved offers) */
  const focusId = useRef<string | null>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const headRef = useRef<HTMLHeadingElement>(null);
  const [announce, setAnnounce] = useState('');
  const [now, setNow] = useState(() => new Date());

  // Re-seed only when the saved offers really change: saving any other setting refetches
  // all settings, and that used to wipe offers being edited here.
  const synced = useRef(JSON.stringify(offers));
  useEffect(() => {
    const next = JSON.stringify(offers);
    if (next === synced.current) return;
    synced.current = next;
    setDrafts(offers.map(toDraft));
    setErrors({});
  }, [offers]);
  useEffect(() => { if (!isSaving) setSaving(false); }, [isSaving]);
  // Keep "live / ended" honest while the page stays open
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 60_000); return () => clearInterval(t); }, []);

  useEffect(() => {
    if (!focusId.current) return;
    document.getElementById(focusId.current)?.focus();
    focusId.current = null;
  });

  const soldPlans = useMemo(() => Object.keys(planPricing || {}).filter((k) => Number(planPricing[k]) > 0).sort(comparePlanKeys), [planPricing]);
  const kept = drafts.filter((d) => !d.removed);
  const keptOffers = kept.map(toOffer);
  const noPlansPicked = (d: Draft) => d.plansMode === 'some' && d.plans.length === 0;
  // An offer with "Only some plans" and nothing ticked would be saved as "all plans": keep it out of the preview
  const previewOffers = kept.map((d, i) => (noPlansPicked(d) ? { ...keptOffers[i], isActive: false } : keptOffers[i]));
  const incomplete = kept.some((d) => noPlansPicked(d) || (d.endMode === 'date' && !d.endIso));

  const savedList = offers.map(comparable);
  const draftList = keptOffers.map(comparable);
  const isDirty = incomplete || savedList.length !== draftList.length || savedList.some((s, i) => s !== draftList[i]);
  const removedNames = drafts.filter((d) => d.removed).map((d) => d.name.trim() || 'an untitled offer');

  useUnsavedChanges(isDirty, 'Offers');

  const update = (key: string, patch: Partial<Draft>) => {
    setDrafts((ds) => ds.map((d) => (d.key === key ? { ...d, ...patch } : d)));
    setErrors((e) => (e[key] ? { ...e, [key]: {} } : e));
  };

  const setEnd = (d: Draft, date: string, time: string) =>
    update(d.key, { endDate: date, endTime: time, endIso: /^\d{4}-\d{2}-\d{2}$/.test(date) && /^\d{2}:\d{2}$/.test(time) ? isoFromIstParts(date, time) : '' });

  const applyPreset = (d: Draft, kind: '3days' | 'week' | 'month') => {
    const iso = istEndPreset(kind);
    const parts = istPartsFromIso(iso)!;
    update(d.key, { endMode: 'date', endDate: parts.date, endTime: parts.time, endIso: iso });
  };

  const addOffer = () => {
    const key = `new-${++newKey}`;
    setDrafts((ds) => [...ds, {
      key, orig: null, name: '', description: '', discountType: 'percentage', value: '', plansMode: 'all', plans: [],
      isActive: true, endMode: 'none', endDate: '', endTime: '23:59', endIso: '', removed: false,
    }]);
    focusId.current = `${uid}-${key}-name`;
  };

  const toggleRemove = (d: Draft) => {
    if (!d.orig) {
      setDrafts((ds) => ds.filter((x) => x.key !== d.key));
      addRef.current?.focus();
      return;
    }
    update(d.key, { removed: !d.removed });
  };

  /** Swap with the nearest offer above that is staying (removed ones don't affect priority). */
  const prevKept = (key: string) => {
    const i = drafts.findIndex((d) => d.key === key);
    for (let j = i - 1; j >= 0; j--) if (!drafts[j].removed) return j;
    return -1;
  };
  const moveUp = (key: string) => {
    const i = drafts.findIndex((d) => d.key === key);
    const j = prevKept(key);
    if (j < 0) return;
    const next = [...drafts];
    [next[j], next[i]] = [next[i], next[j]];
    setDrafts(next);
    const pos = next.filter((d) => !d.removed).findIndex((d) => d.key === key);
    setAnnounce(`${drafts[i].name.trim() || 'Offer'} moved to position ${pos + 1}.`);
    // Stay on "Move up" while there is still somewhere to go, else land on the offer's name
    focusId.current = pos > 0 ? `${uid}-${key}-up` : `${uid}-${key}-name`;
  };

  const covered = (d: Draft, o: Offer) => (noPlansPicked(d) ? [] : soldPlans.filter((p) => offerAppliesToPlan(o, p)));

  const validate = (d: Draft): Record<string, string> => {
    const o = toOffer(d);
    const e: Record<string, string> = {};
    if (!o.name) e.name = 'Give the offer a name members will see.';
    else if (o.name.length > 80) e.name = 'Keep the name under 80 characters.';
    const v = Number(o.discountValue);
    if (!Number.isFinite(v)) e.value = 'Enter the discount.';
    else if (v <= 0) e.value = 'The discount must be more than 0.';
    else if (!Number.isInteger(v)) e.value = o.discountType === 'percentage' ? 'Use a whole percentage, e.g. 10.' : 'Use whole rupees.';
    else if (o.discountType === 'percentage' && v >= 100) e.value = 'Use less than 100%, or the plans become free.';
    else {
      // Both kinds: the server rounds the same way, so a big percentage can also reach ₹0
      const free = covered(d, o).filter((p) => applyOfferDiscount(Number(planPricing[p]), o) <= 0);
      if (free.length) {
        e.value = o.discountType === 'fixed'
          ? `That makes ${free.map((p) => getPlanLabel(p)).join(', ')} free. Use less than ${rupees(Math.min(...free.map((p) => Number(planPricing[p]))))}.`
          : `That makes ${free.map((p) => getPlanLabel(p)).join(', ')} free. Use a smaller percentage.`;
      }
    }
    if (noPlansPicked(d)) e.plans = 'Tick at least one plan, or choose All plans.';
    if (d.endMode === 'date' && !d.endIso) e.end = 'Pick the date and time the offer ends.';
    else if (d.endMode === 'date' && d.isActive && new Date(d.endIso) < now) {
      // Only for offers being set up or changed now; an old offer that simply ended doesn't block saving
      const touched = !d.orig || d.endIso !== (d.orig.validUntil || '') || d.isActive !== (d.orig.isActive !== false);
      if (touched) e.end = 'This time has passed. Pick a later time, or switch the offer off.';
    }
    return e;
  };

  const handleSave = () => {
    if (isSaving || !isDirty) return;
    const all: Record<string, Record<string, string>> = {};
    // Saved offers nobody touched go back as they are (old data may predate these rules)
    kept.filter((d) => !d.orig || noPlansPicked(d) || comparable(toOffer(d)) !== comparable(d.orig) || (d.endMode === 'date' && !d.endIso))
      .forEach((d) => { const e = validate(d); if (Object.keys(e).length) all[d.key] = e; });
    setErrors(all);
    const bad = kept.find((d) => all[d.key]);
    if (bad) {
      const field = ['name', 'value', 'plans', 'end'].find((f) => all[bad.key][f]) as string;
      // Focus after the errors render, so the field is announced with its message
      focusId.current = `${uid}-${bad.key}-${field}`;
      return;
    }
    setSaving(true);
    onSave(keptOffers);
  };

  const undoAll = () => { setDrafts(offers.map(toDraft)); setErrors({}); headRef.current?.focus(); };

  const changedCount = kept.filter((d) => !d.orig || comparable(toOffer(d)) !== comparable(d.orig)).length;
  const reordered = !isDirty ? false : kept.filter((d) => d.orig).map((d) => d.key).join() !== offers.map(keyOf).filter((k) => kept.some((d) => d.key === k)).join();
  const summary = [
    changedCount ? `${changedCount} offer${changedCount > 1 ? 's' : ''} changed or added` : '',
    reordered ? 'order changed' : '',
    removedNames.length ? `removing ${removedNames.join(', ')}` : '',
  ].filter(Boolean).join(', ');

  return (
    <section className="panel-card" aria-labelledby={`${uid}-h`}>
      <div className="border-b border-foil/50 px-5 pb-3 pt-5 sm:px-8">
        <h2 id={`${uid}-h`} ref={headRef} tabIndex={-1} className="text-[19px] font-semibold text-slate-900 outline-none">Offers</h2>
        <p role="status" className="sr-only">{announce}</p>
        <p className="mt-0.5 max-w-[70ch] text-[13.5px] text-slate-500">
          A live offer lowers the price on the website, at the desk and on renewals. If two live offers cover the same plan, only the higher one in this list counts.
        </p>
      </div>

      <fieldset disabled={isSaving} className="contents">
        {drafts.length === 0 && (
          <p className="px-5 pt-5 text-[14px] text-slate-500 sm:px-8">No offers yet. Add one for a festival, a student rate or a month-end push.</p>
        )}
        <ol className="divide-y divide-slate-300">
          {drafts.map((d) => {
            const o = toOffer(d);
            const err = errors[d.key] || {};
            const status = offerStatus(o, now);
            const f = (k: string) => `${uid}-${d.key}-${k}`;
            const fieldProps = (k: string) => ({ id: f(k), 'aria-invalid': err[k] ? true : undefined, 'aria-describedby': err[k] ? `${f(k)}-err` : undefined });
            const fieldError = (k: string) => err[k] ? <p id={`${f(k)}-err`} className="mt-1 text-[12.5px] text-oxblood">{err[k]}</p> : null;
            const keptIndex = kept.indexOf(d);
            const v = Number(o.discountValue);
            const planRows = covered(d, o);
            // Ticked plans that are no longer sold stay listed (so unticking can be undone)
            const retired = [...new Set([...d.plans, ...(d.orig?.applicablePlans || [])])].filter((p) => !soldPlans.includes(p));
            const canMoveUp = !d.removed && prevKept(d.key) >= 0;
            const endPassed = d.endMode === 'date' && d.endIso && new Date(d.endIso) < now;

            return (
              <li key={d.key} className="px-5 py-6 sm:px-8">
                <div className="mb-4 flex flex-wrap items-baseline gap-x-4 gap-y-1">
                  <h3 className={`min-w-0 break-words text-[17px] font-semibold ${d.removed ? 'text-slate-500 line-through' : 'text-slate-900'}`}>
                    {d.name.trim() || 'New offer'}
                  </h3>
                  <p className={`text-[13px] ${d.removed ? 'text-slate-500' : status === 'live' ? 'text-foil' : status === 'ended' ? 'text-amber-500' : 'text-slate-500'}`}>
                    {d.removed ? 'Will be removed when you save'
                      : status === 'off' ? 'Switched off'
                      : status === 'ended' ? `Ended ${fmtWhen(o.validUntil as string)}`
                      : o.validUntil ? `Live until ${fmtWhen(o.validUntil)}` : 'Live, no end date'}
                    {!d.orig && !d.removed && ' · not saved yet'}
                  </p>
                  <div className="ml-auto flex gap-4">
                    {canMoveUp && <button id={f('up')} type="button" onClick={() => moveUp(d.key)} className={QUIET} aria-label={`Move ${d.name.trim() || 'this offer'} up`}>Move up</button>}
                    <button type="button" onClick={() => toggleRemove(d)} className={QUIET}
                      aria-label={`${d.removed ? 'Keep' : 'Remove'} ${d.name.trim() || 'this offer'}`}>{d.removed ? 'Keep' : 'Remove'}</button>
                  </div>
                </div>

                {!d.removed && (
                  <div className="grid grid-cols-1 gap-x-8 gap-y-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
                    <div className="space-y-5">
                      <div className="grid gap-4 sm:grid-cols-2">
                        <div>
                          <label htmlFor={f('name')} className={LABEL}>Name</label>
                          <input {...fieldProps('name')} type="text" value={d.name} maxLength={80} placeholder="e.g. Diwali offer"
                            onChange={(e) => update(d.key, { name: e.target.value })} className={INPUT} />
                          {fieldError('name')}
                        </div>
                        <div>
                          <label htmlFor={f('desc')} className={LABEL}>Who it’s for <span className="text-slate-500">(optional)</span></label>
                          <input id={f('desc')} type="text" value={d.description} maxLength={140} placeholder="e.g. Students with a college ID"
                            onChange={(e) => update(d.key, { description: e.target.value })} className={INPUT} />
                        </div>
                      </div>

                      <div>
                        <p className={LABEL} id={f('valueLbl')}>Discount</p>
                        <div className="flex flex-wrap items-start gap-3">
                          <div role="radiogroup" aria-labelledby={f('valueLbl')} className="flex gap-2">
                            {(['percentage', 'fixed'] as const).map((t) => (
                              <label key={t} className={`${CHOICE} ${choiceTone(d.discountType === t)}`}>
                                <input type="radio" className="sr-only" name={f('type')} checked={d.discountType === t} onChange={() => update(d.key, { discountType: t })} />
                                {d.discountType === t && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                                {t === 'percentage' ? '% off' : '₹ off'}
                              </label>
                            ))}
                          </div>
                          <div className="w-32">
                            <div className="relative">
                              {d.discountType === 'fixed' && <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden="true">₹</span>}
                              <input {...fieldProps('value')} type="text" inputMode="decimal" autoComplete="off" value={d.value}
                                aria-label={d.discountType === 'percentage' ? 'Discount in percent' : 'Discount in rupees'}
                                onChange={(e) => update(d.key, { value: e.target.value.replace(/[^\d.]/g, '').slice(0, 7) })}
                                className={`${INPUT} text-right font-mono ${d.discountType === 'fixed' ? 'pl-7' : 'pr-8'}`} />
                              {d.discountType === 'percentage' && <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden="true">%</span>}
                            </div>
                          </div>
                        </div>
                        {fieldError('value')}
                      </div>

                      <div>
                        <p className={LABEL} id={f('plansLbl')}>Plans</p>
                        <div role="radiogroup" aria-labelledby={f('plansLbl')} className="flex flex-wrap gap-2">
                          {(['all', 'some'] as const).map((m) => (
                            <label key={m} className={`${CHOICE} ${choiceTone(d.plansMode === m)}`}>
                              <input type="radio" className="sr-only" name={f('mode')} checked={d.plansMode === m} onChange={() => update(d.key, { plansMode: m })} />
                              {d.plansMode === m && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                              {m === 'all' ? 'All plans' : 'Only some plans'}
                            </label>
                          ))}
                        </div>
                        {d.plansMode === 'some' && (
                          <fieldset className="mt-3" aria-describedby={err.plans ? `${f('plans')}-err` : undefined}>
                            <legend className="sr-only">Plans this offer covers</legend>
                            <div className="flex flex-wrap gap-x-5 gap-y-1">
                              {[...soldPlans, ...retired].map((p, pi) => (
                                <label key={p} className="relative inline-flex min-h-10 cursor-pointer items-center gap-2 text-[14px] text-slate-700">
                                  <input id={pi === 0 ? f('plans') : undefined} type="checkbox" className="h-4 w-4 accent-[rgb(var(--foil))]"
                                    checked={d.plans.includes(p)}
                                    onChange={() => update(d.key, { plans: d.plans.includes(p) ? d.plans.filter((x) => x !== p) : [...d.plans, p] })} />
                                  {getPlanLabel(p)}
                                  {retired.includes(p) && <span className="text-[12.5px] text-amber-500">no longer sold</span>}
                                </label>
                              ))}
                            </div>
                            {fieldError('plans')}
                          </fieldset>
                        )}
                      </div>

                      <div>
                        <p className={LABEL} id={f('endLbl')}>Ends</p>
                        <div role="radiogroup" aria-labelledby={f('endLbl')} className="flex flex-wrap gap-2">
                          {(['none', 'date'] as const).map((m) => (
                            <label key={m} className={`${CHOICE} ${choiceTone(d.endMode === m)}`}>
                              <input type="radio" className="sr-only" name={f('endMode')} checked={d.endMode === m}
                                onChange={() => (m === 'date' && !d.endIso ? applyPreset(d, 'week') : update(d.key, { endMode: m }))} />
                              {d.endMode === m && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                              {m === 'none' ? 'No end date' : 'On a date'}
                            </label>
                          ))}
                        </div>
                        {d.endMode === 'date' && (
                          <div className="mt-3">
                            <div className="flex flex-wrap items-end gap-3">
                              <div className="w-44">
                                <label htmlFor={f('end')} className={LABEL}>Date</label>
                                <input {...fieldProps('end')} type="date" value={d.endDate} onChange={(e) => setEnd(d, e.target.value, d.endTime)} className={INPUT} />
                              </div>
                              <div className="w-32">
                                <label htmlFor={f('endTime')} className={LABEL}>Time</label>
                                <input id={f('endTime')} type="time" value={d.endTime} onChange={(e) => setEnd(d, d.endDate, e.target.value)} className={INPUT} />
                              </div>
                            </div>
                            <p className="mt-1 flex flex-wrap gap-x-4 text-[13px] text-slate-500">
                              <span className="py-2.5">Quick:</span>
                              <button type="button" className={LINK} onClick={() => applyPreset(d, '3days')}>3 days</button>
                              <button type="button" className={LINK} onClick={() => applyPreset(d, 'week')}>1 week</button>
                              <button type="button" className={LINK} onClick={() => applyPreset(d, 'month')}>End of this month</button>
                            </p>
                            {fieldError('end')}
                            {!err.end && (
                              <p className={`mt-1 text-[12.5px] ${endPassed ? 'text-amber-500' : 'text-slate-500'}`}>
                                {endPassed ? 'This time has passed, so the offer won’t run.' : 'India time. The website shows a countdown to it.'}
                              </p>
                            )}
                          </div>
                        )}
                      </div>

                      <label className="relative inline-flex min-h-10 cursor-pointer items-center gap-2 text-[14px] text-slate-700">
                        <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--foil))]" checked={d.isActive} onChange={(e) => update(d.key, { isActive: e.target.checked })} />
                        Switched on
                      </label>
                    </div>

                    <div className="min-w-0 border-slate-300 lg:border-l lg:pl-8">
                      <p className="mb-2 text-[13px] text-slate-600">What members pay</p>
                      {planRows.length === 0 ? (
                        <p className="text-[13px] text-slate-500">
                          {!soldPlans.length ? 'No plans are on sale. Add prices above first.'
                            : d.plans.length ? 'None of the ticked plans are on sale, so nobody gets this offer.'
                            : 'Pick the plans this offer covers.'}
                        </p>
                      ) : (
                        <table className="w-full text-[13.5px]">
                          <caption className="sr-only">Prices with {d.name.trim() || 'this offer'}</caption>
                          <tbody>
                            {planRows.map((p) => {
                              const base = Number(planPricing[p]);
                              const winner = winningOfferIndex(previewOffers, p, now);
                              const loses = status === 'live' && winner !== -1 && winner !== keptIndex;
                              const final = Number.isFinite(v) && v > 0 ? applyOfferDiscount(base, o) : base;
                              return (
                                <tr key={p} className="align-top">
                                  <th scope="row" className="py-1 pr-3 text-left font-normal text-slate-700">{getPlanLabel(p)}</th>
                                  <td className="py-1 text-right font-mono">
                                    {loses ? (
                                      <span className="break-words font-sans text-[12.5px] text-amber-500">Gets “{keptOffers[winner].name || 'an offer'}” instead</span>
                                    ) : final !== base ? (
                                      <><span className="text-slate-500 line-through">{rupees(base)}</span> <span className={status === 'live' ? 'text-slate-900' : 'text-slate-500'}>{rupees(final)}</span></>
                                    ) : <span className="text-slate-500">{rupees(base)}</span>}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      )}
                      {status !== 'live' && planRows.length > 0 && (
                        <p className="mt-2 text-[12.5px] text-slate-500">{status === 'off' ? 'Switched off, so nobody gets these prices yet.' : 'Ended, so nobody gets these prices now.'}</p>
                      )}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ol>

        <div className="px-5 pb-6 pt-2 sm:px-8">
          <button ref={addRef} type="button" onClick={addOffer} className="btn-outline px-4">Add an offer</button>
        </div>
      </fieldset>

      <div className={`sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-x-4 gap-y-2 rounded-b-2xl border-t bg-white px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-8 ${isDirty ? 'border-foil/50' : 'border-slate-200'}`}>
        <p className="mr-auto text-[13px] text-slate-500" aria-live="polite">{isDirty ? (summary ? `Not saved: ${summary}.` : 'An offer isn’t finished yet.') : 'Offers saved'}</p>
        {isDirty && <button type="button" onClick={undoAll} disabled={isSaving} className={QUIET}>Undo changes</button>}
        <button type="button" onClick={handleSave} disabled={isSaving || !isDirty} className="btn-primary !min-h-11 px-5 disabled:opacity-50">
          {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {saving ? 'Saving…' : 'Save offers'}
        </button>
      </div>
    </section>
  );
};

export default OffersSection;
