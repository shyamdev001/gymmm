import { apiClient } from './apiClient';
import { apiFetch } from './apiFetch';
import { API_BASE_URL } from '../config/urls';

export type PlanType = 'diet' | 'workout';

export interface PlanSection {
  title: string;
  time?: string;
  items: string[];
  notes?: string;
}

export interface PlanAttachment {
  url: string;
  publicId?: string;
  resourceType?: 'image' | 'raw';
  name: string;
  mimeType?: string;
  size?: number;
}

export interface PlanContent {
  type: PlanType;
  name: string;
  goal?: string;
  summary?: string;
  sections: PlanSection[];
  notes?: string;
  /** Uploaded PDF / TXT / Word / image (optional; a plan can be a file, typed meals, or both) */
  attachment?: PlanAttachment | null;
}

export const ATTACHMENT_ACCEPT = '.pdf,.txt,.doc,.docx,.jpg,.jpeg,.png,.webp';
export const ATTACHMENT_MAX_BYTES = 4 * 1024 * 1024;

export const formatBytes = (n = 0) =>
  n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

/** Short file-type label for an attachment chip */
export const attachmentKind = (a: PlanAttachment) => {
  const ext = (a.name.split('.').pop() || '').toUpperCase();
  return ext.length <= 4 ? ext : 'FILE';
};

export interface PlanTemplate extends PlanContent {
  _id: string;
  updatedAt?: string;
}

export interface MemberPlan extends PlanContent {
  _id: string;
  assignedAt: string;
  validTill?: string | null;
  isActive?: boolean;
  updatedAt?: string;
}

export const PLAN_LABEL: Record<PlanType, string> = { diet: 'Diet Plan', workout: 'Workout Plan' };

export const DISCLAIMER: Record<PlanType, string> = {
  diet: 'General fitness nutrition guidance only. Consult a doctor or registered dietitian if you have a medical condition, allergy, or are pregnant.',
  workout: 'General fitness guidance only. Warm up properly, use correct form, and consult a doctor before starting if you have any injury or medical condition.',
};

/** Starting sections when creating a new template from scratch */
export const DEFAULT_SECTIONS: Record<PlanType, PlanSection[]> = {
  diet: [
    { title: 'Early Morning', time: '6:30 AM', items: [''] },
    { title: 'Breakfast', time: '8:30 AM', items: [''] },
    { title: 'Mid Morning', time: '11:00 AM', items: [''] },
    { title: 'Lunch', time: '1:30 PM', items: [''] },
    { title: 'Evening Snack', time: '5:00 PM', items: [''] },
    { title: 'Dinner', time: '8:30 PM', items: [''] },
  ],
  workout: [
    { title: 'Day 1 · Chest & Triceps', items: [''] },
    { title: 'Day 2 · Back & Biceps', items: [''] },
    { title: 'Day 3 · Legs', items: [''] },
    { title: 'Day 4 · Shoulders & Abs', items: [''] },
  ],
};

const json = async <T,>(res: Response, fallback: string): Promise<T> => {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || fallback);
  return data.data as T;
};

/** Strip empty rows (and fully empty sections) before sending */
export const cleanContent = (p: PlanContent): PlanContent => ({
  ...p,
  attachment: p.attachment || null,
  sections: p.sections
    .map((s) => ({ ...s, items: s.items.map((i) => i.trim()).filter(Boolean) }))
    .filter((s) => s.title.trim() && (s.items.length > 0 || (s.notes || '').trim())),
});

export const uploadPlanAttachment = async (file: File): Promise<PlanAttachment> => {
  if (file.size > ATTACHMENT_MAX_BYTES) throw new Error('File is larger than 4 MB. Please compress it or upload a smaller file.');
  const fd = new FormData();
  fd.append('file', file);
  return json<PlanAttachment>(await apiClient('/api/plans/upload', { method: 'POST', body: fd }), 'Upload failed');
};

// ---------------- Admin ----------------
export const listPlanTemplates = async (type?: PlanType) =>
  json<PlanTemplate[]>(await apiClient(`/api/plans/templates${type ? `?type=${type}` : ''}`, { method: 'GET' }), 'Failed to load templates');

export const savePlanTemplate = async (tpl: PlanContent & { _id?: string }) =>
  json<PlanTemplate>(
    await apiClient(tpl._id ? `/api/plans/templates/${tpl._id}` : '/api/plans/templates', {
      method: tpl._id ? 'PUT' : 'POST',
      body: JSON.stringify(cleanContent(tpl)),
      headers: { 'Content-Type': 'application/json' },
    }),
    'Failed to save template'
  );

export const deletePlanTemplate = async (id: string) =>
  json<unknown>(await apiClient(`/api/plans/templates/${id}`, { method: 'DELETE' }), 'Failed to delete template');

export const getMemberPlansAdmin = async (userId: string) =>
  json<{ active: MemberPlan[]; history: MemberPlan[] }>(await apiClient(`/api/plans/member/${userId}`, { method: 'GET' }), 'Failed to load plans');

export const assignMemberPlan = async (
  userId: string,
  plan: PlanContent & { templateId?: string; validTill?: string; notify?: boolean }
) =>
  json<MemberPlan>(
    await apiClient(`/api/plans/member/${userId}`, {
      method: 'POST',
      body: JSON.stringify({ ...cleanContent(plan), templateId: plan.templateId, validTill: plan.validTill || null, notify: !!plan.notify }),
      headers: { 'Content-Type': 'application/json' },
    }),
    'Failed to assign plan'
  );

export const removeMemberPlan = async (planId: string) =>
  json<unknown>(await apiClient(`/api/plans/${planId}`, { method: 'DELETE' }), 'Failed to remove plan');

const saveBlob = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
};

export const downloadPlanPdfAdmin = async (planId: string, filename: string) => {
  const res = await apiClient(`/api/plans/${planId}/pdf`, { method: 'GET' });
  if (!res.ok) throw new Error('Failed to download PDF');
  saveBlob(await res.blob(), filename);
};

// ---------------- Member app ----------------
export class MemberAuthError extends Error {}

export const getMyPlans = async (token: string): Promise<MemberPlan[]> => {
  const res = await apiFetch(`${API_BASE_URL}/api/member/plans`, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 401) throw new MemberAuthError('Session expired');
  return json<MemberPlan[]>(res, 'Failed to load your plans');
};

export const downloadMyPlanPdf = async (token: string, type: PlanType) => {
  const res = await apiFetch(`${API_BASE_URL}/api/member/plans/${type}/pdf`, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 401) throw new MemberAuthError('Session expired');
  if (!res.ok) throw new Error('Failed to download PDF');
  saveBlob(await res.blob(), `my-${type}-plan.pdf`);
};
