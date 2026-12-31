import React, { useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Check, Copy, Loader2, Send } from 'lucide-react';
import SheetDialog from './Admin/SheetDialog';
import { apiFetch } from '../utils/apiFetch';
import { API_BASE_URL } from '../config/urls';
import { computeBodyAnalytics, type FitnessGoal } from '../utils/bodyAnalytics';

export interface LatestMetricsSnapshot {
  weightKg?: number | null;
  bodyFatPct?: number | null;
  waistCm?: number | null;
  neckCm?: number | null;
  hipCm?: number | null;
}

interface AiInsight {
  mode: 'gemini' | 'smart-engine';
  headline: string;
  summary: string;
  comebackWorkout: string | null;
  nutritionTip: string;
  actionSteps: string[];
}

interface CoachChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text?: string;
  insight?: AiInsight;
  hideHeadline?: boolean;
  isError?: boolean;
  timeLabel: string;
}

const STARTER_PROMPTS = [
  "Today's workout plan",
  'Veg high-protein ideas',
  'Chest & tricep split',
  'Fat loss diet routine',
];

const formatTimeShort = () =>
  new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

const formatInsightPlainText = (insight: AiInsight, includeHeadline = true) => {
  const parts: string[] = [];
  if (includeHeadline && insight.headline) parts.push(insight.headline);
  if (insight.summary) parts.push(insight.summary);
  if (insight.comebackWorkout) parts.push(`Comeback Reboot Workout:\n${insight.comebackWorkout}`);
  if (insight.nutritionTip) parts.push(`Nutrition Target:\n${insight.nutritionTip}`);
  if (insight.actionSteps?.length) {
    parts.push(insight.actionSteps.map((s) => `- ${s}`).join('\n'));
  }
  return parts.join('\n\n');
};

interface Props {
  token: string;
  heightCm?: number | null;
  age?: number | null;
  gender?: string;
  fitnessGoal?: FitnessGoal;
  monthlyDays?: number;
  latestMetrics?: LatestMetricsSnapshot | null;
  onUnauthorized: () => void;
  onProfileUpdated: (patch: { heightCm: number | null; age: number | null; fitnessGoal: FitnessGoal }) => void;
  /** The gym offers the AI coach (off: the body figures stay, the coach goes) */
  showCoach?: boolean;
}

const GOAL_OPTIONS: Array<{ id: FitnessGoal; label: string }> = [
  { id: 'fat_loss', label: 'Lose fat' },
  { id: 'muscle_gain', label: 'Build muscle' },
  { id: 'maintain', label: 'Stay where I am' },
];

const renderInlineMarkdown = (text: string) =>
  text.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g).map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-slate-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={idx} className="italic">
          {part.slice(1, -1)}
        </em>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });

const FormattedCoachText: React.FC<{ text: string }> = ({ text }) => (
  <div className="space-y-1.5 text-[14px] leading-relaxed text-slate-800">
    {text.split('\n').map((rawLine, idx) => {
      const line = rawLine.trim();
      if (!line) return <div key={idx} className="h-1" />;

      const headingMatch = line.match(/^#{1,3}\s+(.+)$/);
      if (headingMatch) {
        return (
          <p key={idx} className="pt-1 font-semibold text-slate-900 first:pt-0">
            {renderInlineMarkdown(headingMatch[1])}
          </p>
        );
      }

      if (/^\*\*[^*]+\*\*:?$/.test(line)) {
        return (
          <p key={idx} className="pt-1.5 font-semibold text-slate-900 first:pt-0">
            {line.replace(/\*\*/g, '')}
          </p>
        );
      }

      const numberedMatch = line.match(/^(\d+)\.\s+(.+)$/);
      if (numberedMatch) {
        return (
          <div key={idx} className="flex items-start gap-2 pl-0.5">
            <span className="min-w-[18px] shrink-0 font-mono text-slate-500">
              {numberedMatch[1]}.
            </span>
            <span className="flex-1">{renderInlineMarkdown(numberedMatch[2])}</span>
          </div>
        );
      }

      const bulletMatch = line.match(/^[-*•]\s+(.+)$/);
      if (bulletMatch) {
        return (
          <div key={idx} className="flex items-start gap-2 pl-1">
            <span aria-hidden="true" className="shrink-0 text-slate-500">–</span>
            <span className="flex-1">{renderInlineMarkdown(bulletMatch[1])}</span>
          </div>
        );
      }

      return <p key={idx}>{renderInlineMarkdown(line)}</p>;
    })}
  </div>
);

const MemberBodyAnalyzerCard: React.FC<Props> = ({
  token,
  heightCm,
  age,
  gender = 'Male',
  fitnessGoal = 'maintain',
  monthlyDays = 0,
  latestMetrics,
  onUnauthorized,
  onProfileUpdated,
  showCoach = true,
}) => {
  const [editingStats, setEditingStats] = useState(false);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const heightInputRef = useRef<HTMLInputElement>(null);
  const ageInputRef = useRef<HTMLInputElement>(null);
  const questionRef = useRef<HTMLInputElement>(null);
  const [statsErrorField, setStatsErrorField] = useState<'height' | 'age' | null>(null);
  const [hInput, setHInput] = useState(heightCm ? String(heightCm) : '');
  const [aInput, setAInput] = useState(age ? String(age) : '');
  const [goalInput, setGoalInput] = useState<FitnessGoal>(fitnessGoal);
  const [savingStats, setSavingStats] = useState(false);
  const [statsError, setStatsError] = useState<string | null>(null);

  const [question, setQuestion] = useState('');
  const [loadingAi, setLoadingAi] = useState(false);
  const [messages, setMessages] = useState<CoachChatMessage[]>([]);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMessages([]);
    setQuestion('');
  }, [token]);

  useEffect(() => {
    const el = chatScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length, loadingAi]);

  useEffect(() => {
    setHInput(heightCm ? String(heightCm) : '');
    setAInput(age ? String(age) : '');
    setGoalInput(fitnessGoal);
    if (heightCm && age) setEditingStats(false);
  }, [heightCm, age, fitnessGoal]);

  const analytics = useMemo(
    () =>
      computeBodyAnalytics({
        weightKg: latestMetrics?.weightKg,
        heightCm: heightCm ?? (Number(hInput) || null),
        age: age ?? (Number(aInput) || null),
        gender,
        waistCm: latestMetrics?.waistCm,
        neckCm: latestMetrics?.neckCm,
        hipCm: latestMetrics?.hipCm,
        bodyFatPct: latestMetrics?.bodyFatPct,
        goal: goalInput,
        monthlyDays,
      }),
    [latestMetrics, heightCm, hInput, age, aInput, gender, goalInput, monthlyDays]
  );

  const closeStats = () => {
    if (savingStats) return;
    // put back what is saved, so a cancelled goal change does not linger in the numbers
    setHInput(heightCm ? String(heightCm) : '');
    setAInput(age ? String(age) : '');
    setGoalInput(fitnessGoal);
    setEditingStats(false);
  };

  const saveBodyProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingStats) return;
    const hVal = hInput.trim() ? Number(hInput) : null;
    const aVal = aInput.trim() ? Number(aInput) : null;
    if (hVal !== null && (!Number.isFinite(hVal) || hVal < 80 || hVal > 260)) {
      setStatsError('Height should be between 80 and 260 cm.');
      setStatsErrorField('height');
      heightInputRef.current?.focus();
      return;
    }
    if (aVal !== null && (!Number.isFinite(aVal) || aVal < 10 || aVal > 110)) {
      setStatsError('Age should be between 10 and 110.');
      setStatsErrorField('age');
      ageInputRef.current?.focus();
      return;
    }
    setStatsError(null);
    setStatsErrorField(null);
    try {
      setSavingStats(true);
      const res = await apiFetch(`${API_BASE_URL}/api/member/profile`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ heightCm: hVal, age: aVal, fitnessGoal: goalInput }),
      });
      if (res.status === 401) return onUnauthorized();
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.status !== 'success') {
        // the server names the field it turned down: point at it
        const field = json.field === 'heightCm' ? 'height' : json.field === 'age' ? 'age' : null;
        if (field) {
          setStatsErrorField(field);
          (field === 'height' ? heightInputRef : ageInputRef).current?.focus();
        }
        throw new Error(json.message || 'Failed to save');
      }
      onProfileUpdated({ heightCm: hVal, age: aVal, fitnessGoal: goalInput });
      setEditingStats(false);
      toast.success('Saved');
    } catch (err: any) {
      setStatsError(err?.message || 'Couldn’t save. Check your connection and try again.');
    } finally {
      setSavingStats(false);
    }
  };

  const askAiCoach = async (customQ?: string, forcePlan = false) => {
    if (loadingAi) return;
    const rawPrompt = forcePlan ? '' : (customQ ?? question).trim();
    if (!forcePlan && !rawPrompt) return;

    const historySnapshot = messages
      .filter((m) => !m.isError)
      .slice(-6)
      .map((m) => ({
        role: m.role,
        text: m.role === 'user' ? m.text || '' : m.insight ? formatInsightPlainText(m.insight, !m.hideHeadline) : m.text || '',
      }))
      .filter((m) => m.text.trim().length > 0);

    const userBubbleText = forcePlan
      ? 'Build my personalized workout & nutrition plan'
      : rawPrompt;

    const userMsg: CoachChatMessage = {
      id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      text: userBubbleText,
      timeLabel: formatTimeShort(),
    };

    setMessages((prev) => [...prev, userMsg]);
    if (!forcePlan && customQ === undefined) {
      setQuestion('');
    }

    try {
      setLoadingAi(true);
      const res = await apiFetch(`${API_BASE_URL}/api/member/ai-coach`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          question: forcePlan ? undefined : rawPrompt,
          history: historySnapshot,
        }),
      });
      if (res.status === 401) return onUnauthorized();
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.status !== 'success') {
        throw new Error(json.message || 'Fitness Coach is temporarily unavailable');
      }
      if (json.data?.insight) {
        const assistantMsg: CoachChatMessage = {
          id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role: 'assistant',
          insight: json.data.insight,
          hideHeadline: !forcePlan,
          timeLabel: formatTimeShort(),
        };
        setMessages((prev) => [...prev, assistantMsg]);
      }
    } catch (err: any) {
      const errText = err?.message || 'Could not reach Fitness Coach. Please try again.';
      toast.error(errText);
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role: 'assistant',
          text: errText,
          isError: true,
          timeLabel: formatTimeShort(),
        },
      ]);
    } finally {
      setLoadingAi(false);
    }
  };

  const handleCopyMessage = async (msg: CoachChatMessage) => {
    const plain = msg.insight
      ? formatInsightPlainText(msg.insight, !msg.hideHeadline)
      : msg.text || '';
    if (!plain) return;
    try {
      await navigator.clipboard.writeText(plain);
      setCopiedMsgId(msg.id);
      window.setTimeout(() => setCopiedMsgId((prev) => (prev === msg.id ? null : prev)), 1800);
    } catch {
      toast.error('Copy failed on this device');
    }
  };

  // BMI scale from 15 to 35 with the Indian cut-offs marked (18.5, 23, 25)
  const scalePct = (v: number) => Math.max(0, Math.min(100, ((v - 15) / 20) * 100));
  const bmiWords = analytics.bmiCategory?.label;
  const hasBasics = !!(heightCm && age);

  const rows: Array<[string, React.ReactNode, string?]> = [];
  if (analytics.idealWeightRangeKg) rows.push(['Healthy weight for your height', <span className="tabular-nums">{analytics.idealWeightRangeKg[0]}–{analytics.idealWeightRangeKg[1]} kg</span>]);
  rows.push(['Food per day', analytics.targetCalories ? <span className="tabular-nums">{analytics.targetCalories} kcal</span> : '—',
    analytics.bmr ? `About ${analytics.bmr} kcal at rest, ${analytics.tdee} with your training` : analytics.activityLabel]);
  rows.push(['Protein per day', <span className="tabular-nums">{analytics.proteinGrams} g</span>]);
  rows.push(['Water per day', <span className="tabular-nums">{analytics.waterGlasses} glasses</span>]);
  if (analytics.whtr !== null) rows.push(['Waist to height', <span className="tabular-nums">{analytics.whtr}</span>, analytics.whtrStatus || undefined]);
  if (analytics.estimatedBodyFatPct !== null) rows.push(['Body fat', <span className="tabular-nums">{analytics.estimatedBodyFatPct}%</span>,
    [analytics.bodyFatSource === 'navy' ? 'estimated from your waist and neck' : null, analytics.leanMassKg ? `about ${analytics.leanMassKg} kg lean mass` : null].filter(Boolean).join(', ') || undefined]);

  return (
    <div className="space-y-4">
      <section aria-labelledby="numbers-h" className="m-card space-y-4">
        <div className="m-head">
          <h2 id="numbers-h">Your numbers</h2>
          <button ref={editButtonRef} type="button" onClick={() => { setStatsError(null); setStatsErrorField(null); setEditingStats(true); }} className="btn-outline press -my-1 min-h-11 shrink-0 px-4">
            <span aria-hidden="true">Edit</span><span className="sr-only">Edit height, age and goal</span>
          </button>
        </div>

        {!hasBasics && (
          <p className="m-quiet text-[14px] text-slate-700">Add your height and age, then log your weight under Progress, to see your body mass index and daily targets.</p>
        )}

        {analytics.bmi !== null && bmiWords ? (
          <div>
            <dl>
              <dt className="text-[13px] text-slate-500">Body mass index</dt>
              <dd className="flex items-baseline gap-3">
                <span className="font-numeral text-[44px] leading-none text-slate-900">{analytics.bmi}</span>
                <span className={`chip ${analytics.bmiCategory?.tier === 'healthy' ? 'chip-ok' : 'chip-warn'}`}>{bmiWords}</span>
              </dd>
            </dl>
            <div aria-hidden="true" className="relative mt-3 h-6">
              <div className="absolute inset-x-0 top-2 h-1.5 rounded-full bg-[rgb(var(--surface-100))]" />
              {[18.5, 23, 25].map((cut) => (
                <span key={cut} className="absolute top-1 h-3 w-px bg-slate-400" style={{ left: `${scalePct(cut)}%` }}>
                  <span className="absolute left-1/2 top-3.5 -translate-x-1/2 tabular-nums text-[10.5px] text-slate-500">{cut}</span>
                </span>
              ))}
              <span className="absolute top-0 h-[18px] w-[18px] -translate-x-1/2 rounded-full border-[3px] border-white bg-brand-500 shadow-[var(--sh-md)]" style={{ left: `${scalePct(analytics.bmi)}%` }} />
            </div>
            <p className="mt-4 text-[12px] text-slate-500">Uses the Indian cut-offs: 18.5 to 23 is healthy.</p>
          </div>
        ) : null}

        <dl className="m-rows -mx-4 border-y border-[rgb(var(--surface-200))]">
          {rows.map(([k, v, note]) => (
            <div key={k} className="flex items-start justify-between gap-4 px-4 py-3">
              <dt className="text-[14px] text-slate-600">{k}{note && <span className="block text-[12.5px] text-slate-500">{note}</span>}</dt>
              <dd className="shrink-0 text-right text-[15px] font-semibold text-slate-900">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="text-[12px] text-slate-500">Your protein and water targets also set the goals under Today on Home.</p>
      </section>

      {editingStats && (
        <SheetDialog
          title="Height, age and goal"
          subtitle="Used to work out your daily targets."
          onRequestClose={closeStats}
          initialFocusRef={heightInputRef}
          footer={
            <button type="submit" form="body-stats-form" aria-disabled={savingStats} className="btn-primary press min-h-12 w-full aria-disabled:opacity-70">
              {savingStats && <Loader2 size={16} className="animate-spin" aria-hidden="true" />} {savingStats ? 'Saving…' : 'Save'}
            </button>
          }
        >
          <form id="body-stats-form" onSubmit={saveBodyProfile} noValidate className="space-y-5">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="body-height" className="mb-1.5 block text-[13.5px] font-semibold text-slate-800">Height (cm)</label>
                <input id="body-height" ref={heightInputRef} type="number" inputMode="numeric" min={80} max={260} step={1} placeholder="80–260" value={hInput}
                  onChange={(e) => { setHInput(e.target.value); if (statsErrorField === 'height') { setStatsError(null); setStatsErrorField(null); } }} readOnly={savingStats} aria-invalid={statsErrorField === 'height' || undefined}
                  aria-describedby={statsErrorField === 'height' ? 'body-stats-error' : undefined} className="input-field min-h-12 tabular-nums" />
              </div>
              <div>
                <label htmlFor="body-age" className="mb-1.5 block text-[13.5px] font-semibold text-slate-800">Age</label>
                <input id="body-age" ref={ageInputRef} aria-invalid={statsErrorField === 'age' || undefined}
                  aria-describedby={statsErrorField === 'age' ? 'body-stats-error' : undefined} type="number" inputMode="numeric" min={10} max={110} step={1} placeholder="10–110" value={aInput}
                  onChange={(e) => { setAInput(e.target.value); if (statsErrorField === 'age') { setStatsError(null); setStatsErrorField(null); } }} readOnly={savingStats} className="input-field min-h-12 tabular-nums" />
              </div>
            </div>
            <fieldset>
              <legend className="mb-1.5 text-[13.5px] font-semibold text-slate-800">Your goal</legend>
              <div className="space-y-2">
                {GOAL_OPTIONS.map((g) => (
                  <label key={g.id} className={`m-choice !justify-start gap-3 px-3.5 ${goalInput === g.id ? 'is-on' : ''}`}>
                    <input type="radio" name="body-goal" value={g.id} checked={goalInput === g.id} onChange={() => setGoalInput(g.id)} disabled={savingStats}
                      className="h-[18px] w-[18px] shrink-0 accent-[rgb(var(--brand-500))]" />
                    <span className="text-[14.5px] text-slate-900">{g.label}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            {statsError && <p id="body-stats-error" role="alert" className="text-[13.5px] text-oxblood">{statsError}</p>}
          </form>
        </SheetDialog>
      )}

      {showCoach && <section aria-labelledby="coach-h" className="m-card space-y-4">
        <div className="m-head">
          <h2 id="coach-h">Ask the coach</h2>
          <div className="flex shrink-0 gap-2">
            {messages.length > 0 && (
              <button type="button" onClick={() => { if (!loadingAi) { setMessages([]); questionRef.current?.focus(); } }} aria-disabled={loadingAi} className="btn-outline press -my-1 min-h-11 px-3 aria-disabled:opacity-60">Start over</button>
            )}
            <button type="button" onClick={() => askAiCoach('', true)} aria-disabled={loadingAi} className="btn-outline press -my-1 min-h-11 px-3 aria-disabled:opacity-60">Make my plan</button>
          </div>
        </div>

        <div ref={chatScrollRef} role="log" aria-label="Conversation with your coach" aria-live="polite"
          tabIndex={messages.length > 0 ? 0 : -1} className="max-h-[440px] space-y-5 overflow-y-auto overscroll-contain">
          {messages.length === 0 && !loadingAi ? (
            <div className="space-y-3">
              <p className="text-[14px] text-slate-500">Ask about a workout, a split or what to eat. Or start with one of these:</p>
              <ul className="flex flex-wrap gap-2">
                {STARTER_PROMPTS.map((chip) => (
                  <li key={chip}>
                    <button type="button" onClick={() => { questionRef.current?.focus(); askAiCoach(chip); }} className="press inline-flex min-h-11 items-center rounded-full border border-[rgb(var(--surface-300))] bg-white px-3.5 text-left text-[13.5px] font-medium text-slate-800 hover:border-[rgb(var(--surface-400))]">
                      {chip}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <>
              {messages.map((msg) =>
                msg.role === 'user' ? (
                  <div key={msg.id} className="ml-10 flex flex-col items-end">
                    <p className="text-[12px] text-slate-500">You · <span className="tabular-nums">{msg.timeLabel}</span></p>
                    <p className="mt-1 rounded-[14px] rounded-br-[4px] bg-brand-500 px-3.5 py-2 text-[14.5px] text-brand-contrast">{msg.text}</p>
                  </div>
                ) : (
                  <article key={msg.id} className={`space-y-2 rounded-[14px] rounded-bl-[4px] border px-3.5 py-3 ${msg.isError ? 'border-[rgb(var(--c-rose-100))] bg-[rgb(var(--c-rose-50))]' : 'border-[rgb(var(--surface-200))] bg-[rgb(var(--surface-50))]'}`}>
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[12px] text-slate-500">Coach · <span className="tabular-nums">{msg.timeLabel}</span></p>
                      {!msg.isError && (
                        <button type="button" onClick={() => handleCopyMessage(msg)} className="-my-2 inline-flex min-h-11 items-center gap-1.5 px-1 text-[13px] text-slate-500 hover:text-slate-900">
                          {copiedMsgId === msg.id ? <><Check size={14} aria-hidden="true" /> Copied</> : <><Copy size={14} aria-hidden="true" /> Copy</>}
                        </button>
                      )}
                    </div>
                    {msg.isError ? (
                      <p className="text-[14px] text-oxblood">{msg.text}</p>
                    ) : msg.insight ? (
                      <div className="space-y-3">
                        {!msg.hideHeadline && msg.insight.headline && <h3 className="text-[15px] font-semibold text-slate-900">{msg.insight.headline}</h3>}
                        <FormattedCoachText text={msg.insight.summary} />
                        {msg.insight.comebackWorkout && (
                          <div>
                            <h4 className="text-[13.5px] font-semibold text-slate-800">Getting back into it</h4>
                            <p className="text-[14px] text-slate-700">{msg.insight.comebackWorkout}</p>
                          </div>
                        )}
                        {msg.insight.nutritionTip && (
                          <div>
                            <h4 className="text-[13.5px] font-semibold text-slate-800">Food</h4>
                            <p className="text-[14px] text-slate-700">{msg.insight.nutritionTip}</p>
                          </div>
                        )}
                        {msg.insight.actionSteps?.length > 0 && (
                          <ol className="space-y-1">
                            {msg.insight.actionSteps.map((step, idx) => (
                              <li key={idx} className="flex gap-2 text-[14px] text-slate-800">
                                <span className="min-w-[18px] shrink-0 tabular-nums text-slate-500">{idx + 1}.</span><span>{step}</span>
                              </li>
                            ))}
                          </ol>
                        )}
                      </div>
                    ) : null}
                  </article>
                ),
              )}
              {loadingAi && (
                <p role="status" className="flex items-center gap-2 text-[14px] text-slate-500">
                  <Loader2 size={14} className="animate-spin" aria-hidden="true" /> The coach is writing…
                </p>
              )}
            </>
          )}
        </div>

        <form onSubmit={(e) => { e.preventDefault(); askAiCoach(); }} className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <label htmlFor="coach-question" className="sr-only">Ask your coach</label>
            <input id="coach-question" ref={questionRef} type="text" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={240} readOnly={loadingAi}
              placeholder="Ask about workouts or food" className="input-field min-h-12 text-[16px]" />
          </div>
          <button type="submit" aria-disabled={loadingAi || !question.trim()} aria-label="Send to the coach"
            className="btn-primary press inline-flex h-12 w-12 shrink-0 items-center justify-center p-0 aria-disabled:opacity-50">
            {loadingAi ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Send size={16} aria-hidden="true" />}
          </button>
        </form>
        <p className="text-[12px] text-slate-500">General guidance, not medical advice. Check with your trainer before a big change.</p>
      </section>}
    </div>
  );
};

export default MemberBodyAnalyzerCard;
