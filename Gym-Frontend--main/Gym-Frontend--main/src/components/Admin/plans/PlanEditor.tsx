import React, { useEffect, useId, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { ChevronUp, ChevronDown, X } from 'lucide-react';
import {
  PlanContent, PlanSection, DEFAULT_SECTIONS, ATTACHMENT_ACCEPT, ATTACHMENT_MAX_BYTES,
  uploadPlanAttachment, formatBytes, attachmentKind,
} from '../../../utils/planApi';
import { parsePlanText } from '../../../utils/planTextParser';
import { uiConfirm } from '../../../store/useDialogStore';
import SheetDialog from '../SheetDialog';

interface PlanEditorProps {
  value: PlanContent;
  onChange: (next: PlanContent) => void;
  /** Hide the diet/workout switch (e.g. when editing an existing plan) */
  lockType?: boolean;
  /** Heading level for "Meals"/"Workout days" (4 inside the member's assign window) */
  headingLevel?: 2 | 4;
  /** A message about the plan name (from validatePlan): shown under it, and the name is focused */
  nameError?: string;
}

export const PLAN_NAME_ERROR = 'Give the plan a name.';

const input = 'input-field min-h-11 text-[14px]';
const LABEL = 'desk-label';
const LINK = 'inline-flex min-h-10 items-center rounded-[8px] px-2 -mx-2 font-semibold text-brand-700 hover:bg-brand-500/10';
const ICON_BTN = 'inline-flex h-11 w-11 items-center justify-center text-slate-500 hover:text-slate-900 aria-disabled:opacity-30';

/** Read a picked file as text (FileReader fallback for older browsers) */
const readText = (file: File): Promise<string> =>
  typeof file.text === 'function'
    ? file.text()
    : new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result || '')); r.onerror = () => reject(r.error); r.readAsText(file); });

/**
 * Editor for a diet / workout plan: name, goal and summary, then meals (or days), each with
 * a title, optional time, a list of items and a note. A file can be attached instead of, or
 * as well as, typed meals; text pasted from WhatsApp/Word can be split into meals.
 */
const PlanEditor: React.FC<PlanEditorProps> = ({ value, onChange, lockType, headingLevel = 2, nameError }) => {
  const id = useId();
  useEffect(() => { if (nameError) document.getElementById(`${id}-name`)?.focus(); }, [nameError, id]);
  // Async work (uploads, file reads) must apply to the plan as it is THEN, not as it was when
  // it started, and must do nothing once the editor has closed.
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const update = (patch: (cur: PlanContent) => Partial<PlanContent>) => {
    if (!alive.current) return;
    const cur = latest.current.value;
    latest.current.onChange({ ...cur, ...patch(cur) });
  };
  // Focus to move once the next render is on screen (index-keyed rows keep their DOM position)
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    if (!focusNext.current) return;
    const el = document.getElementById(focusNext.current);
    focusNext.current = null;
    el?.focus();
  });
  const Heading = headingLevel === 4 ? 'h4' : 'h2';
  const isDiet = value.type === 'diet';
  const unit = isDiet ? 'meal' : 'day';
  const set = (patch: Partial<PlanContent>) => onChange({ ...value, ...patch });
  const fileRef = useRef<HTMLInputElement>(null);
  const txtRef = useRef<HTMLInputElement>(null);
  const importBox = useRef<HTMLTextAreaElement>(null);
  const [uploading, setUploading] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');

  const typed = (p: PlanContent) => p.sections.some((s) => s.items.some((i) => i.trim()));

  /** Fill the meals/days from plain text (replaces the current ones) */
  const applyText = async (text: string) => {
    const parsed = parsePlanText(text, value.type);
    if (!parsed.sections.length) {
      toast.error(`Couldn’t find any ${unit}s in that text. Put each ${unit} on its own line ending with “:”.`);
      return false;
    }
    if (typed(latest.current.value)) {
      const ok = await uiConfirm({
        title: `Replace the ${unit}s you typed?`,
        message: `The ${unit}s already filled in will be replaced by the ${parsed.sections.length} from the text.`,
        confirmLabel: 'Replace',
      });
      if (!ok) return false;
    }
    update((cur) => ({ sections: parsed.sections, notes: cur.notes?.trim() ? cur.notes : parsed.notes }));
    toast.success(`Added ${parsed.sections.length} ${unit}${parsed.sections.length === 1 ? '' : 's'}. Check them below.`);
    return true;
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    // Same list as the server (middleware/docUpload.js)
    if (!ATTACHMENT_ACCEPT.split(',').some((ext) => file.name.toLowerCase().endsWith(ext))) {
      toast.error('Upload a PDF, Word, text file or a JPG, PNG or WebP photo.');
      return;
    }
    if (file.size > ATTACHMENT_MAX_BYTES) {
      toast.error('That file is larger than 4 MB. Upload a smaller one.');
      return;
    }
    try {
      setUploading(true);
      const att = await uploadPlanAttachment(file);
      if (!alive.current) return;
      update(() => ({ attachment: att }));
      toast.success('File attached.');
      // A .txt can also become editable meals: offer it right away
      if (/\.txt$/i.test(file.name)) {
        const text = await readText(file).catch(() => '');
        const parsed = text.trim() ? parsePlanText(text, latest.current.value.type) : null;
        if (parsed?.sections.length && alive.current) {
          const replacing = typed(latest.current.value);
          const ok = await uiConfirm({
            title: `Also fill in the ${unit}s from this file?`,
            message: replacing
              ? `This replaces the ${unit}s you already typed with the ${parsed.sections.length} from the file.`
              : `Members can then read the ${unit}s in the app as well as open the file.`,
            confirmLabel: replacing ? 'Replace' : `Fill in ${unit}s`,
          });
          if (ok) update((cur) => ({ sections: parsed.sections, notes: cur.notes?.trim() ? cur.notes : parsed.notes }));
        }
      }
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : 'Upload failed. Try again.');
    } finally {
      if (alive.current) setUploading(false);
    }
  };

  const handleTxtPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/\.txt$/i.test(file.name) && file.type !== 'text/plain') { toast.error('Pick a .txt file, or paste the text instead.'); return; }
    if (file.size > 512 * 1024) { toast.error('That text file is too large.'); return; }
    try { setImportText(await readText(file)); } catch { toast.error('Couldn’t read that file. Paste the text instead.'); }
  };

  const setSection = (i: number, patch: Partial<PlanSection>) =>
    set({ sections: value.sections.map((s, idx) => (idx === i ? { ...s, ...patch } : s)) });
  const moveSection = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= value.sections.length) return;
    const next = [...value.sections];
    [next[i], next[j]] = [next[j], next[i]];
    set({ sections: next });
    const edge = j === 0 || j === value.sections.length - 1;
    focusNext.current = `${id}-${edge ? (dir < 0 ? 'down' : 'up') : (dir < 0 ? 'up' : 'down')}-${j}`;
  };
  const addSection = () => {
    set({ sections: [...value.sections, { title: isDiet ? 'New meal' : `Day ${value.sections.length + 1}`, time: '', items: [''] }] });
    focusNext.current = `${id}-sec-${value.sections.length}`;
  };
  const removeSection = (i: number) => {
    set({ sections: value.sections.filter((_, idx) => idx !== i) });
    focusNext.current = value.sections.length > 1 ? `${id}-sec-${Math.max(0, i - 1)}` : `${id}-add`;
  };
  const switchType = async (t: PlanContent['type']) => {
    if (t === value.type) return;
    if (typed(value) && !(await uiConfirm({ title: `Switch to a ${t} plan?`, message: `The ${unit}s you typed will be cleared.`, confirmLabel: 'Switch', tone: 'danger' }))) return;
    update(() => ({ type: t, sections: DEFAULT_SECTIONS[t].map((s) => ({ ...s, items: [...s.items] })) }));
  };
  const preview = importText.trim() ? parsePlanText(importText, value.type) : null;

  return (
    <div className="space-y-5">
      {!lockType && (
        <div className="segmented self-start" role="group" aria-label="Kind of plan">
          {(['diet', 'workout'] as const).map((t) => (
            <button key={t} type="button" aria-pressed={value.type === t} onClick={() => switchType(t)}
              >
              {t === 'diet' ? 'Diet' : 'Workout'}
            </button>
          ))}
        </div>
      )}

      <div className="desk-card overflow-hidden">
      <div className="desk-card-head"><h3>Plan details</h3><p>Members see the name and goal at the top of their plan.</p></div>
      <div className="grid grid-cols-1 gap-4 p-5 md:grid-cols-3">
        <div>
          <label htmlFor={`${id}-name`} className={LABEL}>Plan name</label>
          <input id={`${id}-name`} className={input} value={value.name} maxLength={100} onChange={(e) => set({ name: e.target.value })}
            aria-invalid={nameError ? true : undefined} aria-describedby={nameError ? `${id}-name-err` : undefined}
            placeholder={isDiet ? 'Fat loss · Veg' : 'Beginner 4-day split'} />
          {nameError && <p id={`${id}-name-err`} className="desk-error">{nameError}</p>}
        </div>
        <div>
          <label htmlFor={`${id}-goal`} className={LABEL}>Goal <span className="font-normal text-slate-500">(optional)</span></label>
          <input id={`${id}-goal`} className={input} value={value.goal || ''} maxLength={100} onChange={(e) => set({ goal: e.target.value })} placeholder="Fat loss" />
        </div>
        <div>
          <label htmlFor={`${id}-sum`} className={LABEL}>{isDiet ? 'Calories and protein' : 'How often'} <span className="font-normal text-slate-500">(optional)</span></label>
          <input id={`${id}-sum`} className={input} value={value.summary || ''} maxLength={200} onChange={(e) => set({ summary: e.target.value })}
            placeholder={isDiet ? '1800 kcal · 120 g protein' : '4 days a week · 60 min'} />
        </div>
      </div>
      </div>

      {/* Two quick ways in: a file members can open, or text split into meals/days */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="desk-card space-y-1 p-5">
          <p className="text-[14.5px] font-semibold text-slate-900">Attach a file</p>
          <p className="text-[13px] text-slate-500">PDF, Word, text or a photo, up to 4 MB. Members can open it in the app.</p>
          {value.attachment ? (
            <div className="mt-2 flex flex-wrap items-center gap-x-3 rounded-[10px] border border-slate-200 bg-slate-50 px-3 py-1.5 text-[14px]">
              <span className="truncate text-slate-900" title={value.attachment.name}>{value.attachment.name}</span>
              <span className="text-[13px] text-slate-500">{attachmentKind(value.attachment)}{value.attachment.size ? ` · ${formatBytes(value.attachment.size)}` : ''}</span>
              <a href={value.attachment.url} target="_blank" rel="noopener noreferrer" className={LINK}>Open</a>
              <button type="button" onClick={() => set({ attachment: null })} className={`${LINK} !text-slate-500 hover:!text-rose-600`}>Remove file</button>
            </div>
          ) : (
            <button type="button" onClick={() => { if (!uploading) fileRef.current?.click(); }} aria-disabled={uploading} className="btn-outline press mt-2 inline-flex min-h-11 items-center gap-2 px-4 aria-disabled:opacity-60">
              {uploading && <span className="btn-spinner" aria-hidden="true" />} {uploading ? 'Uploading…' : 'Choose a file'}
            </button>
          )}
          <input ref={fileRef} type="file" accept={ATTACHMENT_ACCEPT} className="hidden" onChange={handleUpload} tabIndex={-1} aria-hidden="true" />
        </div>
        <div className="desk-card space-y-1 p-5">
          <p className="text-[14.5px] font-semibold text-slate-900">Paste text</p>
          <p className="text-[13px] text-slate-500">Paste a plan from WhatsApp or Word. It’s split into {unit}s for you.</p>
          <button type="button" onClick={() => setImportOpen(true)} className="btn-outline press mt-2 min-h-11 px-4">Paste text</button>
        </div>
      </div>

      <section aria-labelledby={`${id}-secs`} className="space-y-4">
        <Heading id={`${id}-secs`} className="text-[16px] font-semibold text-slate-900">
          {isDiet ? 'Meals' : 'Workout days'}
          {value.attachment && <span className="ml-2 text-[13px] font-normal text-slate-500">optional when a file is attached</span>}
        </Heading>

        <ol className="space-y-3">
          {value.sections.map((sec, i) => {
            const name = sec.title.trim() || `this ${unit}`;
            return (
              <li key={i} className="desk-card space-y-2 p-4 sm:p-5">
                <div className="flex flex-wrap items-end gap-2">
                  <div className="min-w-[10rem] flex-1">
                    <label htmlFor={`${id}-sec-${i}`} className="sr-only">{isDiet ? `Meal ${i + 1} name` : `Day ${i + 1} name`}</label>
                    <input id={`${id}-sec-${i}`} className={`${input} font-semibold`} value={sec.title} maxLength={80}
                      onChange={(e) => setSection(i, { title: e.target.value })} placeholder={isDiet ? 'Breakfast' : 'Day 1 · Legs'} />
                  </div>
                  {isDiet && (
                    <div className="w-28">
                      <label htmlFor={`${id}-time-${i}`} className="sr-only">Time for {name}</label>
                      <input id={`${id}-time-${i}`} className={input} value={sec.time || ''} maxLength={40}
                        onChange={(e) => setSection(i, { time: e.target.value })} placeholder="Time" />
                    </div>
                  )}
                  <div className="flex">
                    <button id={`${id}-up-${i}`} type="button" onClick={() => moveSection(i, -1)} aria-disabled={i === 0} className={ICON_BTN} aria-label={`Move ${name} up`}><ChevronUp size={18} aria-hidden="true" /></button>
                    <button id={`${id}-down-${i}`} type="button" onClick={() => moveSection(i, 1)} aria-disabled={i === value.sections.length - 1} className={ICON_BTN} aria-label={`Move ${name} down`}><ChevronDown size={18} aria-hidden="true" /></button>
                    <button type="button" onClick={() => removeSection(i)} className={`${ICON_BTN} hover:!text-rose-600`} aria-label={`Remove ${name}`}><X size={18} aria-hidden="true" /></button>
                  </div>
                </div>

                <ul className="space-y-2">
                  {sec.items.map((item, k) => (
                    <li key={k} className="flex items-center gap-1">
                      <input
                        id={`${id}-item-${i}-${k}`}
                        aria-label={`Item ${k + 1} in ${name}`}
                        className={input}
                        value={item}
                        maxLength={300}
                        onChange={(e) => setSection(i, { items: sec.items.map((it, idx) => (idx === k ? e.target.value : it)) })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') { // Enter adds the next item below
                            e.preventDefault();
                            const items = [...sec.items];
                            items.splice(k + 1, 0, '');
                            setSection(i, { items });
                            focusNext.current = `${id}-item-${i}-${k + 1}`;
                          }
                        }}
                        placeholder={isDiet ? '2 boiled eggs + 1 brown bread' : 'Bench press, 4 × 10'}
                      />
                      <button type="button" className={ICON_BTN} aria-label={`Remove item ${k + 1} from ${name}`}
                        onClick={() => {
                          setSection(i, { items: sec.items.length > 1 ? sec.items.filter((_, idx) => idx !== k) : [''] });
                          focusNext.current = `${id}-item-${i}-${Math.max(0, Math.min(k, sec.items.length - 2))}`;
                        }}>
                        <X size={16} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <button type="button" className={LINK} onClick={() => {
                    setSection(i, { items: [...sec.items, ''] });
                    focusNext.current = `${id}-item-${i}-${sec.items.length}`;
                  }}>Add an item</button>
                  <div className="min-w-[12rem] flex-1">
                    <label htmlFor={`${id}-note-${i}`} className="sr-only">Note for {name}</label>
                    <input id={`${id}-note-${i}`} className={`${input} text-[13.5px]`} value={sec.notes || ''} maxLength={500}
                      onChange={(e) => setSection(i, { notes: e.target.value })} placeholder={`Note for ${name} (optional)`} />
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
        <button id={`${id}-add`} type="button" onClick={addSection} className="btn-outline min-h-11 px-4">Add a {isDiet ? 'meal' : 'workout day'}</button>
      </section>

      <div>
        <label htmlFor={`${id}-notes`} className={LABEL}>General notes for the member <span className="font-normal text-slate-500">(optional)</span></label>
        <textarea id={`${id}-notes`} className="input-field resize-none text-[14px]" rows={3} maxLength={1500} value={value.notes || ''}
          onChange={(e) => set({ notes: e.target.value })}
          placeholder={isDiet ? 'Drink 3–4 L of water a day. Avoid sugar and fried food.' : 'Rest 60–90 s between sets. Stretch after every session.'} />
      </div>

      {importOpen && (
        <SheetDialog
          wide
          title={`Paste a ${isDiet ? 'diet' : 'workout'}`}
          subtitle={`Put each ${unit} on its own line ending with “:”, then one item per line.`}
          onRequestClose={() => setImportOpen(false)}
          initialFocusRef={importBox}
          footer={
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => setImportOpen(false)} className="btn-outline min-h-11 px-4">Cancel</button>
              <button type="button" aria-disabled={!preview?.sections.length} className="btn-primary min-h-11 px-5 aria-disabled:opacity-60"
                onClick={async () => { if (!preview?.sections.length) return; if (await applyText(importText)) { setImportOpen(false); setImportText(''); } }}>
                {preview?.sections.length ? `Add ${preview.sections.length} ${unit}${preview.sections.length === 1 ? '' : 's'}` : `Add ${unit}s`}
              </button>
            </div>
          }
        >
          <div className="space-y-3">
            <label htmlFor={`${id}-paste`} className="sr-only">Plan text</label>
            <textarea id={`${id}-paste`} ref={importBox} value={importText} onChange={(e) => setImportText(e.target.value)} rows={12}
              placeholder={isDiet
                ? 'Breakfast (8:30 AM):\n- 2 boiled eggs + 1 brown bread\n- Green tea\n\nLunch (1:30 PM):\n- 2 roti, 1 bowl dal, salad'
                : 'Day 1 - Chest & Triceps:\n- Bench press 4 x 10\n- Incline dumbbell press 3 x 12\n\nDay 2 - Back:\n- Lat pulldown 4 x 10'}
              className="input-field w-full px-3 py-2 text-[14px] leading-relaxed" />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p aria-live="polite" className="text-[13px] text-slate-500">
                {preview ? (preview.sections.length ? `Found ${preview.sections.length} ${unit}${preview.sections.length === 1 ? '' : 's'}: ${preview.sections.map((x) => x.title).join(', ').slice(0, 160)}` : `No ${unit}s found yet.`) : ''}
              </p>
              <button type="button" onClick={() => txtRef.current?.click()} className={LINK}>Or choose a .txt file</button>
              <input ref={txtRef} type="file" accept=".txt,text/plain" className="hidden" onChange={handleTxtPick} tabIndex={-1} aria-hidden="true" />
            </div>
          </div>
        </SheetDialog>
      )}
    </div>
  );
};

/** Client-side check mirroring the server rules; returns an error message or null */
export const validatePlan = (p: PlanContent): string | null => {
  if (!p.name.trim()) return PLAN_NAME_ERROR;
  const filled = p.sections.filter((s) => s.items.some((i) => i.trim()) || (s.notes || '').trim());
  if (!p.attachment && filled.length === 0) {
    return p.type === 'diet' ? 'Add at least one meal, paste text, or attach a file.' : 'Add at least one workout day, paste text, or attach a file.';
  }
  if (p.sections.some((s) => !s.title.trim() && (s.items.some((i) => i.trim()) || (s.notes || '').trim()))) return `Every ${p.type === 'diet' ? 'meal' : 'day'} with items needs a name.`;
  return null;
};

export default PlanEditor;
