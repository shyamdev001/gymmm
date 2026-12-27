import React, { useEffect, useId, useState } from 'react';
import toast from 'react-hot-toast';
import { ChevronDown, Download, ExternalLink, Loader2, Paperclip } from 'lucide-react';
import {
  MemberPlan, PlanType, PLAN_LABEL, DISCLAIMER, getMyPlans, downloadMyPlanPdf, MemberAuthError, attachmentKind, formatBytes,
} from '../utils/planApi';
import { formatDateDMY, toISTDateString } from '../utils/helpers';

export const MEMBER_PLANS_CACHE_KEY = 'star_gym_member_plans';

const readCache = (): MemberPlan[] => {
  try {
    const raw = JSON.parse(localStorage.getItem(MEMBER_PLANS_CACHE_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
};

interface Props {
  token: string;
  onUnauthorized: () => void;
}

/**
 * Fitness tab: the diet and workout plans the gym gave this member. Works offline from the
 * last saved copy; items can be ticked off for today.
 */
const MemberPlansCard: React.FC<Props> = ({ token, onUnauthorized }) => {
  const uid = useId();
  const [plans, setPlans] = useState<MemberPlan[]>(readCache);
  const [loading, setLoading] = useState(plans.length === 0);
  const [offline, setOffline] = useState(false);
  const [tab, setTab] = useState<PlanType>('diet');
  const [open, setOpen] = useState<number | null>(null);
  const [downloading, setDownloading] = useState(false);
  const readChecks = (key: string): Record<string, boolean> => {
    try { return JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch { return {}; }
  };
  const checkKey = `member_plan_checks_${toISTDateString(new Date())}`;
  // ticks belong to one India day; a new day starts with none
  const [checks, setChecks] = useState(() => ({ key: checkKey, map: readChecks(checkKey) }));
  const checked = checks.key === checkKey ? checks.map : readChecks(checkKey);
  const toggleCheck = (id: string) => {
    const next = { ...checked, [id]: !checked[id] };
    setChecks({ key: checkKey, map: next });
    try { localStorage.setItem(checkKey, JSON.stringify(next)); } catch { /* ignore */ }
  };

  useEffect(() => {
    let cancelled = false;
    getMyPlans(token)
      .then((data) => {
        if (cancelled) return;
        if (!Array.isArray(data)) throw new Error('Unexpected plans answer'); // never crash the app
        setPlans(data);
        setOffline(false);
        try { localStorage.setItem(MEMBER_PLANS_CACHE_KEY, JSON.stringify(data)); } catch { /* storage full */ }
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof MemberAuthError) onUnauthorized();
        else setOffline(true);
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [token]);

  // Show whichever plan exists
  useEffect(() => {
    if (plans.length && !plans.some((p) => p.type === tab)) setTab(plans[0].type);
  }, [plans, tab]);

  const heading = <h2 id={`${uid}-h`} className="text-[16px] font-semibold text-slate-900">Your plan from the gym</h2>;

  if (loading) {
    return (
      <section aria-labelledby={`${uid}-h`} className="space-y-3">
        <div className="border-b border-foil/50 pb-2">{heading}</div>
        <div role="status"><span className="sr-only">Loading your plan…</span><div className="skeleton h-14" aria-hidden="true" /></div>
      </section>
    );
  }

  if (plans.length === 0) {
    return (
      <section aria-labelledby={`${uid}-h`} className="space-y-3">
        <div className="border-b border-foil/50 pb-2">{heading}</div>
        <p className="text-[14px] text-slate-600">
          {offline ? 'Couldn’t load your plan. Check your internet connection.' : 'No plan yet. Ask your trainer at the front desk to set one up for you.'}
        </p>
      </section>
    );
  }

  const plan = plans.find((p) => p.type === tab) || plans[0];
  // good through the whole of its last day in India
  const expired = plan.validTill ? toISTDateString(new Date()) > toISTDateString(new Date(plan.validTill)) : false;
  const types = (['diet', 'workout'] as const).filter((t) => plans.some((p) => p.type === t));

  const handlePdf = async () => {
    if (downloading) return;
    try {
      setDownloading(true);
      await downloadMyPlanPdf(token, plan.type);
    } catch (err) {
      if (err instanceof MemberAuthError) onUnauthorized();
      else toast.error('Couldn’t download the PDF. Check your connection.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <section aria-labelledby={`${uid}-h`} className="space-y-4">
      <div className="flex items-center justify-between gap-3 border-b border-foil/50 pb-2">
        {heading}
        {plan.sections.length > 0 && (
          <button type="button" onClick={handlePdf} aria-disabled={downloading} className="btn-outline min-h-11 shrink-0 px-4 aria-disabled:opacity-60">
            {downloading ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Download size={16} aria-hidden="true" />} PDF
          </button>
        )}
      </div>

      {types.length > 1 && (
        <div className="flex gap-2" role="group" aria-label="Which plan">
          {types.map((t) => (
            <button key={t} type="button" aria-pressed={tab === t} onClick={() => { setTab(t); setOpen(null); }}
              className={`min-h-11 flex-1 rounded-[3px] border text-[14px] ${tab === t ? 'border-foil text-slate-900' : 'border-slate-300 text-slate-600 hover:text-slate-900'}`}>
              {t === 'diet' ? 'Diet' : 'Workout'}
            </button>
          ))}
        </div>
      )}

      {offline && <p className="text-[13px] text-slate-500">You’re offline. This is your saved copy.</p>}

      <div>
        <h3 className="text-[15px] font-semibold text-slate-900">{plan.name}</h3>
        {(plan.goal || plan.summary) && <p className="text-[13.5px] text-slate-600">{[plan.goal, plan.summary].filter(Boolean).join(' · ')}</p>}
        <p className={`mt-0.5 text-[12.5px] ${expired ? 'text-oxblood' : 'text-slate-500'}`}>
          Given <span className="font-mono">{formatDateDMY(plan.assignedAt)}</span>
          {plan.validTill ? <> · {expired ? 'ended' : 'good until'} <span className="font-mono">{formatDateDMY(plan.validTill)}</span></> : null}
          {expired ? '. Ask your trainer for a new one.' : ''}
        </p>
      </div>

      {plan.attachment && (
        <div className="space-y-2">
          {plan.attachment.resourceType === 'image' && (
            <img src={plan.attachment.url} alt={`${PLAN_LABEL[plan.type]} from your trainer`} loading="lazy" className="max-h-72 w-full rounded-[3px] border border-slate-200 object-contain" />
          )}
          <a href={plan.attachment.url} target="_blank" rel="noopener noreferrer"
            className="flex min-h-12 items-center gap-3 border-y border-slate-200 py-2 hover:text-slate-900">
            <Paperclip size={16} aria-hidden="true" className="shrink-0 text-slate-500" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] text-slate-900">{plan.attachment.name}</span>
              <span className="block text-[12.5px] text-slate-500">
                {attachmentKind(plan.attachment)}{plan.attachment.size ? ` · ${formatBytes(plan.attachment.size)}` : ''} · from your trainer
              </span>
            </span>
            <span className="inline-flex shrink-0 items-center gap-1 text-[13.5px] text-slate-700">Open <ExternalLink size={14} aria-hidden="true" /><span className="sr-only">(opens in a new tab)</span></span>
          </a>
        </div>
      )}

      {plan.sections.length > 0 && (
        <div className="divide-y divide-slate-200 border-y border-slate-200">
          {plan.sections.map((sec, i) => {
            const isOpen = open === i;
            const panelId = `${uid}-sec-${i}`;
            return (
              <div key={i}>
                <button type="button" aria-expanded={isOpen} aria-controls={panelId} onClick={() => setOpen(isOpen ? null : i)}
                  className="flex min-h-12 w-full items-center justify-between gap-3 text-left">
                  <span className="text-[14.5px] text-slate-900">{sec.title}</span>
                  <span className="flex shrink-0 items-center gap-2">
                    {sec.time && <span className="font-mono text-[12.5px] text-slate-500">{sec.time}</span>}
                    <ChevronDown size={16} aria-hidden="true" className={`text-slate-500 transition-transform motion-reduce:transition-none ${isOpen ? 'rotate-180' : ''}`} />
                  </span>
                </button>
                {isOpen && (
                  <div id={panelId} className="pb-3">
                    <ul className="space-y-0.5">
                      {sec.items.map((it, k) => {
                        const itemKey = `${plan.type}:${i}:${k}`;
                        const done = !!checked[itemKey];
                        return (
                          <li key={k}>
                            <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2">
                              <input type="checkbox" checked={done} onChange={() => toggleCheck(itemKey)}
                                className="mt-0.5 h-[18px] w-[18px] shrink-0 accent-[rgb(var(--brand-500))]" />
                              <span className={`text-[14px] ${done ? 'text-slate-500 line-through' : 'text-slate-800'}`}>{it}</span>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                    {sec.notes && <p className="mt-1 text-[13px] text-slate-500">{sec.notes}</p>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {plan.notes && (
        <div className="border-l-2 border-foil pl-4">
          <h3 className="text-[13.5px] font-semibold text-slate-800">From your trainer</h3>
          <p className="whitespace-pre-line text-[14px] text-slate-700">{plan.notes}</p>
        </div>
      )}

      <p className="text-[12px] text-slate-500">{DISCLAIMER[plan.type]}</p>
    </section>
  );
};

export default MemberPlansCard;
