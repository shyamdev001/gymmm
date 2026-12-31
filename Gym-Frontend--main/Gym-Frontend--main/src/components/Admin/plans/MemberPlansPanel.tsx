import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Salad, Dumbbell, Download, Trash2, Plus, Paperclip } from 'lucide-react';
import PlanEditor, { PLAN_NAME_ERROR, validatePlan } from './PlanEditor';
import SheetDialog from '../SheetDialog';
import {
  MemberPlan, PlanContent, PlanTemplate, PlanType, PLAN_LABEL, DEFAULT_SECTIONS,
  getMemberPlansAdmin, listPlanTemplates, assignMemberPlan, removeMemberPlan, downloadPlanPdfAdmin, attachmentKind,
} from '../../../utils/planApi';
import { formatDateDMY, realEmail } from '../../../utils/helpers';
import { uiConfirm } from '../../../store/useDialogStore';

interface Props {
  userId: string;
  memberName: string;
  memberEmail?: string;
  /** Membership end date: offered as the default "valid till" */
  endDate?: string;
}

type Draft = PlanContent & { templateId?: string; validTill?: string; notify: boolean };

const toInputDate = (d?: string | null) => {
  if (!d) return '';
  const x = new Date(d);
  return isNaN(x.getTime()) ? '' : x.toISOString().slice(0, 10);
};

const ACTION = 'btn-outline press inline-flex min-h-11 items-center gap-1.5 px-3.5 text-[14px]';
const LABEL = 'desk-label';
const kind = (type: PlanType) => (type === 'diet' ? 'diet' : 'workout');

/** Member profile → Diet and workout: see the plans given, give one from a template, download the PDF. */
const MemberPlansPanel: React.FC<Props> = ({ userId, memberName, memberEmail: rawEmail, endDate }) => {
  const memberEmail = realEmail(rawEmail); // phone-only members have a placeholder that can't receive mail
  const uid = useId();
  const [active, setActive] = useState<MemberPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [templates, setTemplates] = useState<PlanTemplate[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  /** The draft as it opened: closing asks first only when something was changed */
  const openedAs = useRef('');
  const headingRef = useRef<HTMLHeadingElement>(null);

  /** quiet: refresh in place (after a save), so the buttons stay put and focus has somewhere to go */
  const load = useCallback(async (quiet = false) => {
    try {
      if (!quiet) setLoading(true);
      setActive((await getMemberPlansAdmin(userId)).active);
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => { void load(); }, [load]);

  const startAssign = async (type: PlanType) => {
    const current = active.find((p) => p.type === type);
    const next: Draft = {
      type,
      name: current?.name || '',
      goal: current?.goal || '',
      summary: current?.summary || '',
      notes: current?.notes || '',
      attachment: current?.attachment || null,
      sections: current ? current.sections.map((s) => ({ ...s, items: s.items.length ? [...s.items] : [''] })) : DEFAULT_SECTIONS[type].map((s) => ({ ...s, items: [''] })),
      validTill: toInputDate(current?.validTill || endDate),
      notify: !!memberEmail,
    };
    openedAs.current = JSON.stringify(next);
    setProblem(null);
    setDraft(next);
    if (!templates) {
      try { setTemplates(await listPlanTemplates()); } catch (e: any) { toast.error(e.message); setTemplates([]); }
    }
  };

  const update = (patch: Partial<Draft>) => {
    setProblem(null);
    setDraft((cur) => (cur ? { ...cur, ...patch } : cur));
  };

  const applyTemplate = (id: string) => {
    const t = templates?.find((x) => x._id === id);
    if (!t) return;
    update({
      templateId: t._id,
      name: t.name, goal: t.goal || '', summary: t.summary || '', notes: t.notes || '',
      attachment: t.attachment || null,
      sections: t.sections.length ? t.sections.map((s) => ({ ...s, items: s.items.length ? [...s.items] : [''] })) : [],
    });
  };

  const requestClose = async () => {
    if (savingRef.current || !draft) return;
    if (JSON.stringify(draft) !== openedAs.current) {
      const discard = await uiConfirm({
        title: 'Discard this plan?',
        message: `What you changed for ${memberName} will not be saved.`,
        confirmLabel: 'Discard', cancelLabel: 'Keep editing', tone: 'danger',
      });
      if (!discard) return;
    }
    setDraft(null);
  };

  const handleAssign = async () => {
    if (!draft || savingRef.current) return;
    const err = validatePlan(draft);
    if (err) { setProblem(err); return; }
    savingRef.current = true;
    setSaving(true);
    try {
      await assignMemberPlan(userId, draft);
      toast.success(`${PLAN_LABEL[draft.type]} given to ${memberName}${draft.notify && memberEmail ? ' · email sent' : ''}`);
      setDraft(null);
      await load(true);
      // The button that opened the window may now be a different one; start again from the section
      headingRef.current?.focus();
    } catch (e: any) {
      setProblem(e.message || 'The plan could not be saved. Try again.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleRemove = async (p: MemberPlan) => {
    const ok = await uiConfirm({
      title: `Remove the ${kind(p.type)} plan?`,
      subtitle: memberName,
      message: `“${p.name}” will no longer show in ${memberName}’s app.`,
      confirmLabel: 'Remove plan',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await removeMemberPlan(p._id);
      toast.success('Plan removed');
      setActive((prev) => prev.filter((x) => x._id !== p._id));
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  const handlePdf = async (p: MemberPlan) => {
    try {
      await downloadPlanPdfAdmin(p._id, `${p.type}-plan-${memberName}.pdf`);
    } catch (e: any) {
      toast.error(e.message);
    }
  };

  const typeTemplates = templates?.filter((t) => t.type === draft?.type) || [];

  return (
    <section aria-labelledby={`${uid}-h`}>
      <div className="pb-3">
        <h2 id={`${uid}-h`} ref={headingRef} tabIndex={-1} className="text-[16px] font-semibold text-slate-900 outline-none">Diet and workout</h2>
        <p className="mt-0.5 text-[13px] text-slate-500">Plans this member sees in their app.</p>
      </div>

      {loading ? (
        <div role="status" className="grid grid-cols-1 gap-3 md:grid-cols-2"><span className="sr-only">Loading plans</span>{[0, 1].map((i) => <span key={i} aria-hidden="true" className="skeleton block h-32" />)}</div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {(['diet', 'workout'] as const).map((type) => {
            const p = active.find((x) => x.type === type);
            const Icon = type === 'diet' ? Salad : Dumbbell;
            return (
              <div key={type} className="desk-card p-4 sm:p-5">
                <h3 className="mb-2 flex items-center gap-2 text-[13.5px] font-semibold text-slate-600">
                  <span aria-hidden="true" className={`grid h-7 w-7 place-items-center rounded-[8px] ${type === 'diet' ? 'bg-emerald-50 text-emerald-700' : 'bg-brand-500/10 text-brand-700'}`}><Icon size={15} /></span> {PLAN_LABEL[type]}
                  {p && <span className="chip chip-ok ml-auto">Given</span>}
                </h3>
                {p ? (
                  <>
                    <p className="text-[15px] font-semibold text-slate-900">{p.name}</p>
                    <p className="mt-0.5 text-[12.5px] text-slate-500">
                      Given <span className="tabular-nums">{formatDateDMY(p.assignedAt)}</span>{p.validTill ? <> · until <span className="tabular-nums">{formatDateDMY(p.validTill)}</span></> : ''}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button type="button" onClick={() => startAssign(type)} aria-label={`Change the ${kind(type)} plan`} className={ACTION}>Change</button>
                      {p.sections.length > 0 && (
                        <button type="button" onClick={() => handlePdf(p)} aria-label={`Download the ${kind(type)} plan as a PDF`} className={ACTION}>
                          <Download size={15} aria-hidden="true" /> PDF
                        </button>
                      )}
                      {p.attachment && (
                        <a href={p.attachment.url} target="_blank" rel="noopener noreferrer" className={ACTION} title={p.attachment.name}>
                          <Paperclip size={15} aria-hidden="true" /> {attachmentKind(p.attachment)} file
                        </a>
                      )}
                      <button type="button" onClick={() => handleRemove(p)} aria-label={`Remove the ${kind(type)} plan`}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-[10px] px-3 text-[14px] font-semibold text-slate-600 hover:bg-rose-50 hover:text-rose-600">
                        <Trash2 size={15} aria-hidden="true" /> Remove
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="text-[14px] text-slate-500">None given yet. Pick a template, then adjust it for this member.</p>
                    <button type="button" onClick={() => startAssign(type)} className={`mt-2 ${ACTION}`}>
                      <Plus size={15} aria-hidden="true" /> Give a {kind(type)} plan
                    </button>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}

      {draft && (
        <SheetDialog
          wide
          title={`${PLAN_LABEL[draft.type]} for ${memberName}`}
          subtitle="Changes here are for this member only; the template stays as it is."
          onRequestClose={() => void requestClose()}
          closeOnBackdrop={false}
          footer={
            <div className="space-y-3">
              {problem && <p role="alert" className="desk-note is-bad text-[14px] text-slate-900">{problem}</p>}
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <label className={`flex min-h-11 items-center gap-2.5 text-[14px] ${memberEmail ? 'text-slate-700' : 'text-slate-500'}`}>
                  <input type="checkbox" checked={draft.notify} disabled={!memberEmail} className="h-4 w-4 accent-brand-500"
                    onChange={(e) => update({ notify: e.target.checked })} />
                  <span>Email the member {memberEmail ? <span className="text-slate-500">({memberEmail})</span> : '(no email on file)'}</span>
                </label>
                <div className="flex flex-col-reverse gap-2 sm:flex-row">
                  <button type="button" onClick={() => void requestClose()} className="btn-outline min-h-11 px-5 text-[15px]">Cancel</button>
                  <button type="button" onClick={handleAssign} aria-disabled={saving} className="btn-primary min-h-11 px-5 text-[15px] aria-disabled:opacity-60">
                    {saving && <span className="btn-spinner" aria-hidden="true" />} {saving ? 'Saving…' : 'Give this plan'}
                  </button>
                </div>
              </div>
            </div>
          }
        >
          <fieldset disabled={saving} className="min-w-0 space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="min-w-0 sm:col-span-2">
                <label htmlFor={`${uid}-tpl`} className={LABEL}>Start from a template</label>
                <select id={`${uid}-tpl`} className="input-field min-h-11 w-full px-3 text-[15px]" value={draft.templateId || ''}
                  onChange={(e) => applyTemplate(e.target.value)} disabled={!templates}>
                  <option value="">{!templates ? 'Loading templates…' : typeTemplates.length ? 'Choose a template' : 'No templates yet (make them in Diet and workout)'}</option>
                  {typeTemplates.map((t) => <option key={t._id} value={t._id}>{t.name}{t.goal ? ` · ${t.goal}` : ''}</option>)}
                </select>
              </div>
              <div className="min-w-0">
                <label htmlFor={`${uid}-till`} className={LABEL}>Valid till</label>
                <input id={`${uid}-till`} type="date" className="input-field min-h-11 w-full px-3 font-numeral tabular-nums text-[15px]"
                  value={draft.validTill || ''} onChange={(e) => update({ validTill: e.target.value })} />
              </div>
            </div>
            <div className="border-t border-slate-200 pt-4">
              <PlanEditor value={draft} onChange={(next) => update(next)} lockType headingLevel={4} nameError={problem === PLAN_NAME_ERROR ? problem : undefined} />
            </div>
          </fieldset>
        </SheetDialog>
      )}
    </section>
  );
};

export default MemberPlansPanel;
