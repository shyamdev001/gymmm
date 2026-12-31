import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  getPermissionsConfig,
  saveRolePermissions,
  saveStaffPermissions,
  StaffMember,
  EffectivePermissions,
} from '../../utils/apiClient';
import {
  ACTION_PERMISSION_ITEMS,
  ActionPermissionKey,
  DEFAULT_ROLE_PERMISSIONS,
  SECTION_PERMISSION_ITEMS,
} from '../../utils/permissions';
import { uiConfirm } from '../../store/useDialogStore';
import { setLeaveGuard } from '../../store/leaveGuard';
import { firstName } from '../../utils/dashboardWork';

type Role = 'receptionist' | 'trainer';
type Mode = 'receptionist' | 'trainer' | 'staff';
type Load = 'loading' | 'ready' | 'error';

interface Config {
  defaults: Record<Role, EffectivePermissions>;
  rolePermissions: Record<Role, EffectivePermissions>;
  staff: StaffMember[];
}
interface Access { useCustom: boolean; perms: EffectivePermissions }
/** A draft always knows whose it is, so it can never be saved onto someone else. */
interface Draft extends Access { key: string }

const GROUPS = ['Operations', 'Finance & Reports', 'Store & Settings'] as const;

/** An action is pointless without the page it lives on. */
const NEEDS: Partial<Record<ActionPermissionKey, string>> = {
  deleteMembers: 'members',
  importMembers: 'members',
  exportMembersPdf: 'members',
  manageStoreProducts: 'store',
  deleteInquiries: 'inbox',
};
/** These pages show membership payments whatever "View revenue" says. */
const MONEY_PAGES = ['revenue', 'reports', 'expenses'];
/** Trainers see every member, not just their own, with any of these. */
const ALL_MEMBER_PAGES = ['dashboard', 'renewals', 'follow-ups', 'revenue', 'reports'];
/** The preview uses the names the sidebar shows. */
const NAV_LABEL: Record<string, string> = {
  dashboard: 'Dashboard', members: 'Members', plans: 'Diet & Workout', pt: 'Personal Training',
  store: 'Gym Store', 'store-revenue': 'Store Sales', settings: 'Settings',
};

const QUIET = 'min-h-11 text-[13.5px] rounded-[8px] px-2 font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40';
const INPUT = 'input-field h-11 w-full min-w-0 px-3 text-base sm:text-[14px] disabled:opacity-60';
const BOX = 'mt-0.5 h-[18px] w-[18px] shrink-0 cursor-pointer accent-[rgb(var(--brand-600))] disabled:cursor-default';

const roleOf = (p?: StaffMember): Role => (p?.role === 'trainer' ? 'trainer' : 'receptionist');
const roleWord = (r: Role) => (r === 'trainer' ? 'trainers' : 'receptionists');
const sectionLabel = (id: string) => SECTION_PERMISSION_ITEMS.find((s) => s.id === id)?.label || id;
const navLabel = (id: string) => NAV_LABEL[id] || sectionLabel(id);
const keyOf = (mode: Mode, staffId: string) => `${mode}|${mode === 'staff' ? staffId : ''}`;

const copy = (p: EffectivePermissions | undefined, role: Role): EffectivePermissions => ({
  sections: [...(p?.sections || [])],
  actions: { ...DEFAULT_ROLE_PERMISSIONS[role].actions, ...(p?.actions || {}) },
});

/** What this target has saved right now. */
const savedFor = (cfg: Config, mode: Mode, staffId: string): Access | null => {
  if (mode !== 'staff') return { useCustom: false, perms: copy(cfg.rolePermissions[mode] || DEFAULT_ROLE_PERMISSIONS[mode], mode) };
  const person = cfg.staff.find((s) => s.id === staffId && s.role !== 'owner');
  if (!person) return null;
  const role = roleOf(person);
  const custom = Boolean(person.permissions?.useCustom);
  return {
    useCustom: custom,
    perms: copy(custom ? (person.permissions as EffectivePermissions) : cfg.rolePermissions[role] || DEFAULT_ROLE_PERMISSIONS[role], role),
  };
};

const countChanges = (a: Access, b: Access) => {
  const sa = new Set(a.perms.sections);
  const sb = new Set(b.perms.sections);
  let n = SECTION_PERMISSION_ITEMS.filter((s) => sa.has(s.id) !== sb.has(s.id)).length;
  n += ACTION_PERMISSION_ITEMS.filter((x) => Boolean(a.perms.actions[x.key]) !== Boolean(b.perms.actions[x.key])).length;
  if (a.useCustom !== b.useCustom) n += 1;
  return n;
};

const PermissionsSection: React.FC = () => {
  const uid = useId();
  const [cfg, setCfg] = useState<Config | null>(null);
  const [load, setLoad] = useState<Load>('loading');
  const [mode, setMode] = useState<Mode>('receptionist');
  const [staffId, setStaffId] = useState('');
  const [draftState, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<{ key: string; text: string } | null>(null);
  const [savedKey, setSavedKey] = useState('');
  const seq = useRef(0);
  const saveRef = useRef<HTMLButtonElement>(null);
  /** The custom set someone had before flipping to "Same as", per person. */
  const customStash = useRef(new Map<string, EffectivePermissions>());

  const people = useMemo(() => (cfg?.staff || []).filter((s) => s.role !== 'owner'), [cfg]);
  const person = mode === 'staff' ? people.find((s) => s.id === staffId) : undefined;
  const targetKey = keyOf(mode, staffId);
  const saved = cfg ? savedFor(cfg, mode, staffId) : null;
  const draft = draftState && draftState.key === targetKey ? draftState : null;
  const changes = draft && saved ? countChanges(draft, saved) : 0;
  const dirty = changes > 0;
  const error = saveError?.key === targetKey ? saveError.text : '';
  const justSaved = savedKey === targetKey && !dirty;

  const fetchConfig = useCallback(async () => {
    const id = ++seq.current;
    setLoad((prev) => (prev === 'ready' ? prev : 'loading'));
    try {
      const res = await getPermissionsConfig();
      if (id !== seq.current) return null;
      const next = res.data as Config;
      if (!next?.rolePermissions || !Array.isArray(next.staff)) throw new Error('Unexpected reply');
      setCfg(next);
      setLoad('ready');
      return next;
    } catch {
      if (id === seq.current) setLoad((prev) => (prev === 'ready' ? prev : 'error'));
      return null;
    }
  }, []);

  useEffect(() => { fetchConfig(); }, [fetchConfig]);

  // Keep the chosen person valid: first one at the start, or after they're removed
  useEffect(() => {
    if (people.length && !people.some((p) => p.id === staffId)) setStaffId(people[0].id);
  }, [people, staffId]);

  // Each target starts from what it has saved
  useEffect(() => {
    if (!cfg || draftState?.key === targetKey) return;
    const s = savedFor(cfg, mode, staffId);
    if (s) setDraft({ ...s, key: targetKey });
  }, [cfg, mode, staffId, targetKey, draftState?.key]);

  const askDiscard = useCallback(() => uiConfirm({
    title: 'Discard your changes?',
    message: `${changes} ${changes === 1 ? 'change' : 'changes'} to staff access ${changes === 1 ? "hasn't" : "haven't"} been saved.`,
    confirmLabel: 'Discard',
    tone: 'danger',
  }), [changes]);

  // Reload/close warning, and the same question when leaving through the sidebar
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    const removeGuard = setLeaveGuard(askDiscard);
    return () => { window.removeEventListener('beforeunload', warn); removeGuard(); };
  }, [dirty, askDiscard]);

  const switchTo = async (nextMode: Mode, nextStaff: string) => {
    if (saving || (nextMode === mode && nextStaff === staffId)) return;
    if (dirty && !(await askDiscard())) return;
    setDraft(null); // a discarded draft never comes back
    setMode(nextMode);
    setStaffId(nextStaff);
  };

  const edit = (fn: (d: Draft) => Draft) => {
    setDraft((d) => (d && d.key === targetKey ? fn(d) : d));
    setSaveError(null);
    setSavedKey('');
  };
  const toggleSection = (id: string) => edit((d) => ({
    ...d,
    perms: { ...d.perms, sections: d.perms.sections.includes(id) ? d.perms.sections.filter((s) => s !== id) : [...d.perms.sections, id] },
  }));
  const toggleAction = (key: ActionPermissionKey) => edit((d) => ({ ...d, perms: { ...d.perms, actions: { ...d.perms.actions, [key]: !d.perms.actions[key] } } }));

  const setCustom = (custom: boolean) => {
    if (!cfg || !person) return;
    const role = roleOf(person);
    const savedCustom = person.permissions?.useCustom ? copy(person.permissions as EffectivePermissions, role) : null;
    edit((d) => {
      if (custom === d.useCustom) return d;
      if (!custom) {
        customStash.current.set(person.id, d.perms);
        return { ...d, useCustom: false, perms: copy(cfg.rolePermissions[role] || DEFAULT_ROLE_PERMISSIONS[role], role) };
      }
      // Back to custom: bring back their own set rather than the role's
      return { ...d, useCustom: true, perms: customStash.current.get(person.id) || savedCustom || d.perms };
    });
  };

  const resetToBuiltIn = () => {
    if (!cfg || mode === 'staff') return;
    edit((d) => ({ ...d, perms: copy(cfg.defaults[mode] || DEFAULT_ROLE_PERMISSIONS[mode], mode) }));
  };

  const undo = () => {
    if (saved) setDraft({ ...saved, key: targetKey });
    setSaveError(null);
    saveRef.current?.focus();
  };

  const save = async () => {
    if (!draft || saving || !dirty) return;
    const sent = draft;
    const sentMode = mode;
    const sentStaff = staffId;
    const ownSet = sentMode !== 'staff' || sent.useCustom; // "Same as role" saves no set of its own
    if (ownSet && sent.perms.sections.length === 0) {
      setSaveError({ key: sent.key, text: 'Give them at least one page. To stop someone signing in, turn their account off under Staff & Roles.' });
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      if (sentMode === 'staff') {
        await saveStaffPermissions(sentStaff, sent.useCustom, sent.perms.sections, sent.perms.actions);
        if (!sent.useCustom) customStash.current.delete(sentStaff);
      } else {
        await saveRolePermissions(sentMode, sent.perms.sections, sent.perms.actions);
      }
      // Take the saved version from the server (it may tidy what was sent)
      const next = await fetchConfig();
      const s = next ? savedFor(next, sentMode, sentStaff) : null;
      if (s) {
        setDraft((d) => (d?.key === sent.key ? { ...s, key: sent.key } : d));
      } else {
        // Reload failed: record what was just saved so it doesn't read as unsaved
        setCfg((c) => {
          if (!c) return c;
          if (sentMode !== 'staff') return { ...c, rolePermissions: { ...c.rolePermissions, [sentMode]: sent.perms } };
          return {
            ...c,
            staff: c.staff.map((p) => (p.id === sentStaff
              ? { ...p, permissions: { useCustom: sent.useCustom, sections: sent.perms.sections, actions: sent.perms.actions } }
              : p)),
          };
        });
      }
      setSavedKey(sent.key);
    } catch (e) {
      setSaveError({ key: sent.key, text: e instanceof Error && e.message ? e.message : "Couldn't save staff access." });
    } finally {
      setSaving(false);
    }
  };

  const personName = person ? firstName(person.name || person.email) : 'this person';
  const editRole: Role = mode === 'staff' ? roleOf(person) : mode;
  const who = mode === 'staff' ? personName : roleWord(mode);
  const locked = mode === 'staff' && !draft?.useCustom;
  const sections = draft?.perms.sections || [];
  const menu = SECTION_PERMISSION_ITEMS.filter((s) => sections.includes(s.id));
  const allowed = ACTION_PERMISSION_ITEMS.filter((a) => draft?.perms.actions[a.key]);
  const missing = allowed.filter((a) => NEEDS[a.key] && !sections.includes(NEEDS[a.key]!));
  const moneyPages = MONEY_PAGES.filter((id) => sections.includes(id));
  const lockedNoteId = `${uid}-locked`;

  return (
    <div className="enter pb-4">
      <header className="space-y-1">
        <h1 tabIndex={-1} className="text-[22px] font-semibold text-slate-900 outline-none">Staff access</h1>
        <p className="max-w-2xl text-[13.5px] text-slate-500">
          Choose which pages receptionists and trainers can open, and which sensitive things they can do. Owners always have full access.
        </p>
      </header>

      <div className="desk-tabs mt-5" role="group" aria-label="Whose access">
        {([['receptionist', 'Receptionists'], ['trainer', 'Trainers'], ['staff', 'One staff member']] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={mode === id}
            disabled={saving && mode !== id}
            onClick={() => switchTo(id, staffId)}
            className="focus-visible:-outline-offset-2 disabled:opacity-40"
          >
            {label}
          </button>
        ))}
      </div>

      {load === 'loading' ? (
        <div role="status" className="mt-6 space-y-3">
          <span className="sr-only">Loading staff access</span>
          {[0, 1, 2, 3].map((i) => <span key={i} aria-hidden="true" className="skeleton block h-11" />)}
        </div>
      ) : load === 'error' || !cfg ? (
        <div className="desk-card empty mt-6">
          <p className="text-[15px] font-semibold text-slate-900">Couldn't load staff access.</p>
          <p className="mx-auto mt-1 max-w-sm text-[13px] text-slate-500">Nothing was changed. Check the connection, then try again.</p>
          <button type="button" onClick={fetchConfig} className="btn-outline press mt-3 min-h-11 px-4 text-[14px]">Try again</button>
        </div>
      ) : mode === 'staff' && people.length === 0 ? (
        <div className="desk-card empty mt-6">
          <p className="text-[15px] font-semibold text-slate-900">No receptionist or trainer accounts yet.</p>
          <p className="mx-auto mt-1 max-w-sm text-[13px] text-slate-500">Add one under Staff &amp; Roles, then give them their own access here.</p>
        </div>
      ) : !draft ? null : (
        <>
          {mode === 'staff' && person && (
            <div className="desk-card mt-5 flex flex-col gap-4 p-4 sm:flex-row sm:flex-wrap sm:items-end sm:gap-8">
              <div className="sm:w-80">
                <label htmlFor={`${uid}-person`} className="desk-label">Staff member</label>
                <select id={`${uid}-person`} className={INPUT} value={staffId} disabled={saving} onChange={(e) => switchTo('staff', e.target.value)}>
                  {people.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name || s.email}, {s.role === 'trainer' ? 'trainer' : 'receptionist'}
                      {s.permissions?.useCustom ? ', custom access' : ''}{s.isActive === false ? ', account off' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <fieldset disabled={saving}>
                <legend className="desk-label">Their access</legend>
                <div className="segmented max-w-full">
                  {([false, true] as const).map((custom, i) => (
                    <label key={String(custom)} className={`inline-flex min-h-10 cursor-pointer items-center rounded-[8px] px-4 text-[13.5px] transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-brand-600 ${i ? '' : ''} ${
                      draft.useCustom === custom ? 'bg-white font-semibold text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                    }`}>
                      <input type="radio" name={`${uid}-custom`} checked={draft.useCustom === custom} onChange={() => setCustom(custom)} className="sr-only" />
                      {custom ? `Custom for ${personName}` : `Same as ${roleWord(roleOf(person))}`}
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>
          )}

          <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_17rem]">
            <div className="min-w-0 space-y-5">
              {locked && person && (
                <p id={lockedNoteId} className="desk-note text-[13.5px]">
                  {personName} has the same access as all {roleWord(roleOf(person))}, shown below.
                  Choose <span className="text-slate-900">Custom for {personName}</span> to change it for them only.
                </p>
              )}

              <fieldset disabled={locked || saving} aria-describedby={locked ? lockedNoteId : undefined} className="desk-card min-w-0 p-5">
                <legend className="float-left w-full text-[15px] font-semibold text-slate-900">Pages they can open</legend>
                <div className="clear-both space-y-5 pt-4">
                  {GROUPS.map((grp, gi) => (
                    <div key={grp} role="group" aria-labelledby={`${uid}-g${gi}`}>
                      <p id={`${uid}-g${gi}`} className="mb-1 text-[13px] font-semibold text-slate-500">{grp}</p>
                      <ul className="grid gap-x-8 sm:grid-cols-2 xl:grid-cols-3">
                        {SECTION_PERMISSION_ITEMS.filter((s) => s.group === grp).map((sec) => {
                          const on = sections.includes(sec.id);
                          return (
                            <li key={sec.id}>
                              <label className={`flex min-h-11 items-start gap-3 py-2.5 text-[14px] ${locked ? '' : 'cursor-pointer'}`}>
                                <input type="checkbox" className={BOX} checked={on} onChange={() => toggleSection(sec.id)} />
                                <span className={on ? 'text-slate-900' : 'text-slate-500'}>{sec.label}</span>
                              </label>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
                </div>
                {editRole === 'trainer' && (
                  <p className="mt-3 text-[13px] text-slate-500">
                    {sections.some((id) => ALL_MEMBER_PAGES.includes(id))
                      ? 'With these pages, trainers see every member, not only the ones assigned to them.'
                      : 'Trainers see only the members assigned to them. Dashboard, Renewals, WhatsApp Follow-Ups, Revenue or Reports opens up all members.'}
                    {' '}Some actions on these pages stay with owners and receptionists.
                  </p>
                )}
              </fieldset>

              <fieldset disabled={locked || saving} aria-describedby={locked ? lockedNoteId : undefined} className="desk-card min-w-0 p-5">
                <legend className="float-left w-full text-[15px] font-semibold text-slate-900">Sensitive things they can do</legend>
                <ul className="clear-both mt-2 divide-y divide-slate-100">
                  {ACTION_PERMISSION_ITEMS.map((act) => {
                    const on = Boolean(draft.perms.actions[act.key]);
                    const need = NEEDS[act.key];
                    const blocked = Boolean(on && need && !sections.includes(need));
                    return (
                      <li key={act.key}>
                        <label className={`flex min-h-11 items-start gap-3 py-3 ${locked ? '' : 'cursor-pointer'}`}>
                          <input type="checkbox" className={BOX} checked={on} onChange={() => toggleAction(act.key)} />
                          <span className="min-w-0">
                            <span className={`block text-[14px] ${on ? 'text-slate-900' : 'text-slate-600'}`}>{act.label}</span>
                            <span className="mt-0.5 block text-[13px] text-slate-500">
                              {act.hint}
                              {blocked && <span className="block text-amber-700">{act.label} needs {sectionLabel(need!)}, which is off.</span>}
                            </span>
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </fieldset>
            </div>

            {/* The effect of every tick: their sidebar, live */}
            <aside aria-labelledby={`${uid}-menu`} className="desk-card p-5 lg:sticky lg:top-6 lg:self-start">
              <h2 id={`${uid}-menu`} className="text-[15px] font-semibold text-slate-900">Their menu</h2>
              <p className="mt-0.5 text-[13px] text-slate-500">
                What {who} will see: <span className="font-mono text-slate-700">{menu.length}</span> of <span className="font-mono">{SECTION_PERMISSION_ITEMS.length}</span> pages
              </p>
              {menu.length === 0 ? (
                <p className="desk-note is-bad mt-3 text-[13.5px]">No pages ticked. Pick at least one before saving.</p>
              ) : (
                <ol aria-label="Their menu" className="mt-3 space-y-0.5">
                  {menu.map((s) => (
                    <li key={s.id} className="flex items-center gap-2 rounded-[8px] px-2 py-1.5 text-[14px] text-slate-800"><span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-brand-500" />{navLabel(s.id)}</li>
                  ))}
                </ol>
              )}
              <p className="mt-4 text-[13px] text-slate-500">
                {allowed.length === 0
                  ? 'No sensitive actions.'
                  : <>Also allowed: <span className="text-slate-700">{allowed.map((a) => a.label.toLowerCase()).join(', ')}</span>.</>}
              </p>
              {moneyPages.length > 0 && (
                <p className="mt-2 text-[13px] text-amber-700">
                  {moneyPages.map(navLabel).join(', ').replace(/, ([^,]*)$/, ' and $1')} {moneyPages.length === 1 ? 'shows' : 'show'} membership payments, even without View Revenue.
                </p>
              )}
              {missing.length > 0 && (
                <p className="mt-2 text-[13px] text-amber-700">
                  {missing.length === 1 ? '1 allowed action has' : `${missing.length} allowed actions have`} no page to use it on.
                </p>
              )}
            </aside>
          </div>

          {/* Save bar: stays in view while there's something to save */}
          <div className={`desk-savebar flex-wrap ${dirty || error ? '' : '!shadow-none'}`}>
            {(dirty || error) && <span className="desk-savebar-dot" aria-hidden="true" />}
            {error ? (
              <p role="alert" className="mr-auto text-[13px] text-rose-600">{error}</p>
            ) : (
              <p className="mr-auto text-[13px]" aria-live="polite">
                {dirty
                  ? <span className="text-slate-600"><b className="font-semibold text-slate-900">{changes}</b> {changes === 1 ? 'change' : 'changes'} not saved</span>
                  : justSaved
                    ? <span className="text-emerald-600">Saved. {mode === 'staff' ? personName : roleWord(mode).replace(/^./, (c) => c.toUpperCase())} get it the next time a page loads.</span>
                    : <span className="text-slate-500">All saved</span>}
              </p>
            )}
            {mode !== 'staff' && (
              <button type="button" onClick={resetToBuiltIn} disabled={saving} className={QUIET}>Reset to built-in defaults</button>
            )}
            {dirty && <button type="button" onClick={undo} disabled={saving} className={QUIET}>Undo changes</button>}
            <button ref={saveRef} type="button" onClick={save} aria-disabled={saving || !dirty} className="btn-primary inline-flex !min-h-10 items-center gap-2 px-4 aria-disabled:opacity-50">
              {saving && <span className="btn-spinner" aria-hidden="true" />}
              {saving ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        </>
      )}
    </div>
  );
};

export default PermissionsSection;
