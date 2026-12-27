export type StaffRoleName = 'owner' | 'receptionist' | 'trainer';

export type ActionPermissionKey =
  | 'viewRevenue'
  | 'deleteMembers'
  | 'importMembers'
  | 'exportMembersPdf'
  | 'manageStoreProducts'
  | 'deleteInquiries';

export interface EffectivePermissions {
  sections: string[];
  actions: Record<ActionPermissionKey, boolean>;
}

export const SECTION_PERMISSION_ITEMS: Array<{
  id: string;
  label: string;
  group: 'Operations' | 'Finance & Reports' | 'Store & Settings';
}> = [
  { id: 'dashboard', label: 'Dashboard Overview', group: 'Operations' },
  { id: 'attendance', label: 'Attendance Desk', group: 'Operations' },
  { id: 'members', label: 'Members Directory', group: 'Operations' },
  { id: 'inbox', label: 'Inquiries & Leads', group: 'Operations' },
  { id: 'follow-ups', label: 'WhatsApp Follow-Ups', group: 'Operations' },
  { id: 'renewals', label: 'Renewals', group: 'Operations' },
  { id: 'plans', label: 'Diet & Workout Plans', group: 'Operations' },
  { id: 'pt', label: 'Personal Training (PT)', group: 'Operations' },
  { id: 'revenue', label: 'Revenue Analytics', group: 'Finance & Reports' },
  { id: 'reports', label: 'Reports', group: 'Finance & Reports' },
  { id: 'expenses', label: 'Expenses', group: 'Finance & Reports' },
  { id: 'verify-receipt', label: 'Verify Receipt', group: 'Finance & Reports' },
  { id: 'store', label: 'Gym Store Counter', group: 'Store & Settings' },
  { id: 'store-revenue', label: 'Store Sales Analytics', group: 'Store & Settings' },
  { id: 'website-assets', label: 'Media & Gallery', group: 'Store & Settings' },
  { id: 'settings', label: 'Settings & Pricing', group: 'Store & Settings' },
];

export const ACTION_PERMISSION_ITEMS: Array<{
  key: ActionPermissionKey;
  label: string;
  hint: string;
}> = [
  { key: 'viewRevenue', label: 'View Revenue & Financials', hint: 'Gross revenue card, charts, PT pricing & commission totals' },
  { key: 'deleteMembers', label: 'Delete Members', hint: 'Allow permanently deleting members from directory or profile' },
  { key: 'importMembers', label: 'Bulk CSV / Excel Import', hint: 'Allow importing member spreadsheets into the database' },
  { key: 'exportMembersPdf', label: 'Download Members PDF Report', hint: 'Allow exporting the full members list as PDF' },
  { key: 'manageStoreProducts', label: 'Manage Store Products & Categories', hint: 'Add, edit, or delete supplement products and stock' },
  { key: 'deleteInquiries', label: 'Delete Leads & Inquiries', hint: 'Allow permanently deleting entries from Inquiries & Leads' },
];

export const DEFAULT_ROLE_PERMISSIONS: Record<'receptionist' | 'trainer', EffectivePermissions> = {
  receptionist: {
    sections: ['dashboard', 'attendance', 'members', 'inbox', 'follow-ups', 'pt', 'renewals', 'plans', 'verify-receipt', 'store'],
    actions: {
      viewRevenue: false,
      deleteMembers: false,
      importMembers: false,
      exportMembersPdf: false,
      manageStoreProducts: false,
      deleteInquiries: false,
    },
  },
  trainer: {
    sections: ['attendance', 'members', 'plans', 'pt'],
    actions: {
      viewRevenue: false,
      deleteMembers: false,
      importMembers: false,
      exportMembersPdf: false,
      manageStoreProducts: false,
      deleteInquiries: false,
    },
  },
};
