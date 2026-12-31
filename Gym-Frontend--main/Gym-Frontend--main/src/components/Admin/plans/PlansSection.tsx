import React, { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import PlanEditor, { PLAN_NAME_ERROR, validatePlan } from './PlanEditor';
import AdminPageHeader from '../AdminPageHeader';
import { uiConfirm } from '../../../store/useDialogStore';
import { useUnsavedChanges } from '../../../store/leaveGuard';
import {
  PlanContent, PlanTemplate, PlanType, DEFAULT_SECTIONS,
  listPlanTemplates, savePlanTemplate, deletePlanTemplate,
} from '../../../utils/planApi';

/**
 * Admin → Diet & workout: the gym's ready-made plans. A plan is made once here and given to
 * members from their page (each member gets their own copy).
 */
const blank = (type: PlanType): PlanContent => ({
  type, name: '', goal: '', summary: '', notes: '',
  sections: DEFAULT_SECTIONS[type].map((s) => ({ ...s, items: [...s.items] })),
});
const LABEL = { diet: 'Diet plans', workout: 'Workout plans' } as const;
const ACTION = 'inline-flex min-h-10 items-center rounded-[8px] px-3 text-[13.5px] font-semibold transition-colors hover:bg-slate-100';

type Draft = PlanContent & { _id?: string };
/** Compare drafts ignoring attachment undefined vs null */
const snap = (d: Draft) => JSON.stringify({ ...d, attachment: d.attachment ?? null });

const PlansSection: React.FC = () => {
  const [tab, setTab] = useState<PlanType>('diet');
  const [templates, setTemplates] = useState<PlanTemplate[]>([]);
  const [state, setState] = useState<'loading' | 'error' | 'ready'>('loading');
  const [editing, setEditing] = useState<Draft | null>(null);
  const [original, setOriginal] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const listHeading = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async () => {
    setState('loading');
    try {
      setTemplates(await listPlanTemplates());
      setState('ready');
    } catch {
      setState('error');
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  // Opening or closing the editor moves focus to the new view's heading
  const isEditing = editing !== null;
  const wasEditing = useRef(isEditing);
  useEffect(() => {
    if (wasEditing.current === isEditing) return;
    wasEditing.current = isEditing;
    if (isEditing) document.querySelector<HTMLElement>('#admin-main-scroll h1, h1')?.focus();
    else listHeading.current?.focus();
  }, [isEditing]);

  const dirty = editing !== null && snap(editing) !== original;
  useUnsavedChanges(dirty, editing?.name.trim() || 'this plan');

  const open = (d: Draft) => {
    setEditing(d);
    setOriginal(d._id ? snap(d) : snap(blank(d.type))); // a copy counts as unsaved
    setSaveError('');
  };
  const close = () => {
    setEditing(null);
    setSaveError('');
  };
  const cancel = async () => {
    if (saving) return;
    if (dirty && !(await uiConfirm({ title: 'Throw away your changes?', message: 'What you changed in this plan hasn’t been saved.', confirmLabel: 'Throw away', tone: 'danger' }))) return;
    close();
  };

  const save = async () => {
    if (!editing || saving) return;
    const err = validatePlan(editing);
    if (err) { setSaveError(err); return; }
    setSaveError('');
    setSaving(true);
    try {
      await savePlanTemplate(editing);
      toast.success(editing._id ? 'Plan saved.' : `“${editing.name.trim()}” added.`);
      setOriginal(snap(editing)); // nothing unsaved any more
      setTab(editing.type); // show the list the plan was saved into
      close();
      load();
    } catch (e) {
      setSaveError(e instanceof Error && e.message ? e.message : 'Couldn’t save the plan. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (t: PlanTemplate) => {
    const ok = await uiConfirm({
      title: `Delete “${t.name}”?`,
      message: 'Members who already have this plan keep their copy.',
      confirmLabel: 'Delete plan',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await deletePlanTemplate(t._id);
      setTemplates((prev) => prev.filter((x) => x._id !== t._id));
      listHeading.current?.focus();
      toast.success(`Deleted “${t.name}”.`);
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : 'Couldn’t delete it. Try again.');
    }
  };

  if (editing) {
    return (
      <div className="enter space-y-6">
        <AdminPageHeader
          title={editing._id ? 'Edit plan' : `New ${editing.type} plan`}
          subtitle={editing._id ? 'Members who already have this plan keep their own copy.' : 'Give it a name, then fill in what you can. You can also upload a file or paste text.'}
          actions={
            <>
              <button type="button" onClick={cancel} aria-disabled={saving} className="btn-outline min-h-11 px-4 aria-disabled:opacity-60">Cancel</button>
              <button type="button" onClick={save} aria-disabled={saving} className="btn-primary press inline-flex min-h-11 items-center gap-2 px-5 aria-disabled:opacity-60">
                {saving && <span className="btn-spinner" aria-hidden="true" />} {saving ? 'Saving…' : 'Save plan'}
              </button>
            </>
          }
        />
        {saveError && <p role="alert" className="desk-note is-bad text-[14px] text-slate-800">{saveError}</p>}
        <PlanEditor value={editing} onChange={(next) => { setEditing((cur) => (cur ? { ...cur, ...next } : cur)); if (saveError) setSaveError(''); }} lockType={!!editing._id} nameError={saveError === PLAN_NAME_ERROR ? saveError : undefined} />
      </div>
    );
  }

  const shown = templates.filter((t) => t.type === tab);
  const count = (t: PlanType) => templates.filter((x) => x.type === t).length;

  return (
    <div className="enter space-y-6">
      <AdminPageHeader
        title="Diet & workout plans"
        subtitle="Make a plan once, then give it to any member from their page."
        actions={<button type="button" onClick={() => open(blank(tab))} className="btn-primary press inline-flex min-h-11 items-center px-4">New {tab} plan</button>}
      />

      <div className="desk-tabs" role="group" aria-label="Kind of plan">
        {(['diet', 'workout'] as const).map((t) => (
          <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)}
            >
            {LABEL[t]}{state === 'ready' && <span className="chip chip-mute ml-1.5">{count(t)}</span>}
          </button>
        ))}
      </div>

      <section aria-labelledby="plans-list-h" className="space-y-3">
        <h2 id="plans-list-h" ref={listHeading} tabIndex={-1} className="sr-only">{LABEL[tab]}</h2>
        {state === 'loading' ? (
          <div role="status" className="desk-card space-y-2 p-4">
            <span className="sr-only">Loading plans…</span>
            {[0, 1, 2].map((i) => <div key={i} className="skeleton h-16 w-full" aria-hidden="true" />)}
          </div>
        ) : state === 'error' ? (
          <div role="alert" className="desk-card empty">
            <p className="text-[14px] font-semibold text-slate-900">Couldn’t load your plans. Check your connection, then try again.</p>
            <button type="button" onClick={load} className="btn-outline press mt-3 min-h-11 px-4">Try again</button>
          </div>
        ) : shown.length === 0 ? (
          <div className="desk-card empty">
            <p className="text-[15px] font-semibold text-slate-900">No {tab} plans yet.</p>
            <p className="mx-auto mt-1 max-w-md text-[13.5px] text-slate-500">
              {tab === 'diet' ? 'Most gyms start with three to five, such as fat loss (veg), muscle gain (non-veg) and a beginner plan.' : 'Most gyms start with a beginner split and an advanced split.'}
            </p>
            <button type="button" onClick={() => open(blank(tab))} className="btn-outline press mt-3 inline-flex min-h-11 items-center px-4 text-[14px]">Write the first {tab} plan</button>
          </div>
        ) : (
          <ul className="desk-card divide-y divide-slate-100 overflow-hidden">
            {shown.map((t) => (
              <li key={t._id} className="flex flex-col gap-2 px-4 py-3 transition-colors hover:bg-slate-50 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                <div className="flex min-w-0 items-center gap-3">
                <span aria-hidden="true" className={`grid h-10 w-10 shrink-0 place-items-center rounded-[10px] text-[13px] font-semibold ${t.type === 'diet' ? 'bg-emerald-50 text-emerald-700' : 'bg-brand-500/10 text-brand-700'}`}>{t.name.trim().charAt(0).toUpperCase() || '?'}</span>
                <div className="min-w-0">
                  <p className="text-[14.5px] font-semibold text-slate-900">{t.name}</p>
                  <p className="text-[13px] text-slate-500">
                    {[t.goal, t.summary].filter(Boolean).join(' · ')}
                    {(t.goal || t.summary) && (t.sections.length > 0 || t.attachment) ? ' · ' : ''}
                    {t.sections.length > 0 ? `${t.sections.length} ${t.type === 'diet' ? (t.sections.length === 1 ? 'meal' : 'meals') : (t.sections.length === 1 ? 'day' : 'days')}` : ''}
                    {t.attachment ? `${t.sections.length ? ', ' : ''}file attached` : ''}
                  </p>
                </div>
                </div>
                <div className="flex shrink-0 gap-1 -ml-2 sm:ml-0">
                  <button type="button" onClick={() => open({ ...t })} aria-label={`Edit ${t.name}`} className={`${ACTION} text-brand-700`}>Edit</button>
                  <button type="button" aria-label={`Make a copy of ${t.name}`} className={`${ACTION} text-slate-700`}
                    onClick={() => { const { _id, ...rest } = t; void _id; open({ ...rest, name: `${t.name} (copy)` }); }}>Copy</button>
                  <button type="button" onClick={() => remove(t)} aria-label={`Delete ${t.name}`} className={`${ACTION} text-slate-500 hover:bg-rose-50 hover:text-rose-600`}>Delete</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};

export default PlansSection;
