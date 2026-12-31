// Single source of truth for configurable Role & Per-Staff Permissions.
// 'staff' and 'permissions' are reserved strictly for 'owner' so nobody can lock out owners.

const CONFIGURABLE_SECTIONS = [
  'dashboard',
  'attendance',
  'members',
  'inbox',
  'follow-ups',
  'renewals',
  'plans',
  'pt',
  'revenue',
  'reports',
  'expenses',
  'verify-receipt',
  'store',
  'store-revenue',
  'website-assets',
  'settings',
];

const ALL_ACTION_KEYS = [
  'viewRevenue',
  'deleteMembers',
  'importMembers',
  'exportMembersPdf',
  'manageStoreProducts',
  'deleteInquiries',
];

const DEFAULT_ROLE_PERMISSIONS = {
  owner: {
    sections: [...CONFIGURABLE_SECTIONS, 'staff', 'permissions'],
    actions: Object.fromEntries(ALL_ACTION_KEYS.map((k) => [k, true])),
  },
  receptionist: {
    sections: [
      'dashboard', 'attendance', 'members', 'inbox', 'follow-ups',
      'pt', 'renewals', 'plans', 'verify-receipt', 'store',
    ],
    actions: Object.fromEntries(ALL_ACTION_KEYS.map((k) => [k, false])),
  },
  trainer: {
    sections: ['attendance', 'members', 'plans', 'pt'],
    actions: Object.fromEntries(ALL_ACTION_KEYS.map((k) => [k, false])),
  },
};

const VALID_SECTION_SET = new Set(CONFIGURABLE_SECTIONS);

const sanitizePermissions = (input = {}, fallbackRole = 'receptionist') => {
  const base = DEFAULT_ROLE_PERMISSIONS[fallbackRole] || DEFAULT_ROLE_PERMISSIONS.receptionist;
  const rawSections = Array.isArray(input.sections) ? input.sections : base.sections;
  const sections = [...new Set(rawSections.filter((s) => VALID_SECTION_SET.has(s)))];
  const rawActions = (input.actions && typeof input.actions === 'object') ? input.actions : {};
  const actions = {};
  for (const k of ALL_ACTION_KEYS) {
    actions[k] = rawActions[k] !== undefined ? Boolean(rawActions[k]) : Boolean(base.actions[k]);
  }
  return { sections, actions };
};

const getRolePermissionsFromSettings = (settingsDoc) => {
  const saved = settingsDoc?.rolePermissions || {};
  return {
    receptionist: saved.receptionist?.sections
      ? sanitizePermissions(saved.receptionist, 'receptionist')
      : { ...DEFAULT_ROLE_PERMISSIONS.receptionist, actions: { ...DEFAULT_ROLE_PERMISSIONS.receptionist.actions } },
    trainer: saved.trainer?.sections
      ? sanitizePermissions(saved.trainer, 'trainer')
      : { ...DEFAULT_ROLE_PERMISSIONS.trainer, actions: { ...DEFAULT_ROLE_PERMISSIONS.trainer.actions } },
  };
};

const resolveEffectivePermissions = (staffDoc, settingsDoc) => {
  const role = ['receptionist', 'trainer'].includes(staffDoc?.role) ? staffDoc.role : 'owner';
  if (role === 'owner') {
    return {
      sections: [...DEFAULT_ROLE_PERMISSIONS.owner.sections],
      actions: { ...DEFAULT_ROLE_PERMISSIONS.owner.actions },
    };
  }
  if (staffDoc?.permissions?.useCustom) {
    return sanitizePermissions(staffDoc.permissions, role);
  }
  const defaults = getRolePermissionsFromSettings(settingsDoc);
  return defaults[role] || DEFAULT_ROLE_PERMISSIONS[role];
};

// Sections whose work covers every member. A trainer granted any of them works with all members
// (member list, diet and workout plans); otherwise only with the members assigned to them.
// The app's frontend keeps the same list (AdminPanel, TRAINER_ALL_MEMBER_SECTIONS).
const ALL_MEMBER_SECTIONS = ['dashboard', 'renewals', 'follow-ups', 'revenue', 'reports'];
const seesAllMembers = (sections) => Array.isArray(sections) && sections.some((s) => ALL_MEMBER_SECTIONS.includes(s));

module.exports = {
  ALL_MEMBER_SECTIONS,
  seesAllMembers,
  CONFIGURABLE_SECTIONS,
  ALL_ACTION_KEYS,
  DEFAULT_ROLE_PERMISSIONS,
  sanitizePermissions,
  getRolePermissionsFromSettings,
  resolveEffectivePermissions,
};

/**
 * The trainer id to filter by when this signed-in staff member is a trainer who may only see
 * the members assigned to them (no "all members" section); null for everyone else.
 */
module.exports.limitedTrainerId = (user) =>
  (user && user.staffRole === 'trainer' && !seesAllMembers(user.permissions?.sections || []) ? String(user.id) : null);
