import { API_BASE_URL } from '../config/urls';
import { apiFetch } from './apiFetch';
import { useAuthStore, isSessionConfirmed } from '../store/useAuthStore';

interface ApiOptions extends RequestInit {
  requireAuth?: boolean;
}

export interface MembershipEntry {
  type: 'join' | 'renewal';
  date: string;
  duration: string;
  amount: number;
  paymentMode: string;
  plan: string;
  paymentStatus: string;
  transactionId?: string;
  /** When the money was collected (newer entries). Use revenueDate() to read. */
  paidAt?: string;
  notes?: string;
  userId: string;
}


const isJson = (res: Response) => (res.headers.get('content-type') || '').toLowerCase().includes('application/json');

/** Plain-language text for a failed request whose body is not our JSON (host error pages). */
const hostErrorMessage = (status: number) =>
  status === 413 ? 'That file is too large to upload.'
    : status === 429 ? 'Too many requests. Please wait a moment and try again.'
      : status >= 500 ? 'The server is not responding right now. Please try again in a minute.'
        : 'Something went wrong with that request. Please try again.';

/**
 * Error responses that are not JSON (a host's HTML 502 page, a proxy error) are turned into
 * our usual { status, message } JSON, so every caller's `await res.json()` gets a readable
 * message instead of crashing with "Unexpected token <".
 */
const normalizeErrorBody = (response: Response): Response => {
  if (response.ok || isJson(response)) return response;
  const message = hostErrorMessage(response.status);
  return new Response(JSON.stringify({ status: 'error', success: false, message, error: message }), {
    status: response.status,
    statusText: response.statusText,
    headers: { 'content-type': 'application/json' },
  });
};

/**
 * API client with automatic token handling and error management
 */
export const apiClient = async (
  endpoint: string,
  options: ApiOptions = {}
): Promise<Response> => {
  const { requireAuth = true, headers = {}, ...restOptions } = options;

  // Token from memory (a reload clears it; the httpOnly cookie then carries the session)
  const { token, sessionEpoch } = useAuthStore.getState();

  const requestHeaders: Record<string, string> = {
    ...(headers as Record<string, string>),
  };

  // Only set application/json if body is not FormData
  if (options.body && !(options.body instanceof FormData)) {
    requestHeaders['Content-Type'] = 'application/json';
  }

  if (requireAuth && token) {
    requestHeaders['Authorization'] = `Bearer ${token}`;
  }

  // apiFetch adds the timeout and the GET-only failover to the fallback backend
  let response: Response;
  try {
    response = await apiFetch(`${API_BASE_URL}${endpoint}`, {
      ...restOptions,
      headers: requestHeaders,
      credentials: 'include',
    });
  } catch (err: any) {
    if (err?.name === 'AbortError' || err?.name === 'RequestTimeoutError') throw err;
    throw new Error(
      typeof navigator !== 'undefined' && navigator.onLine === false
        ? 'You are offline. Check your internet connection and try again.'
        : 'Cannot reach the server. Check your internet connection and try again.'
    );
  }

  // 402: the gym's SaaS subscription is locked (real app JSON 402 only, not a Vercel edge 402 page).
  if (response.status === 402 && isJson(response)) {
    window.dispatchEvent(new Event('billing:locked'));
  }

  // 401 on a signed-in request: the session ended. Do NOT reload the page (that threw away
  // whatever staff were typing): ask them to sign in again over the current screen.
  if (response.status === 401 && requireAuth) {
    const auth = useAuthStore.getState();
    if (auth.sessionEpoch !== sessionEpoch) {
      // Sent before a sign-in / sign-out: says nothing about the current session
    } else if (!isSessionConfirmed()) {
      // Right after start-up the session is not confirmed yet: let the start-up check decide
      // (stale session -> login page) instead of popping the box with a blank email
      if (auth.isAuthenticated && !auth.isVerifying) void auth.verifyToken();
    } else if (auth.isAuthenticated && !auth.sessionExpired) {
      auth.expireSession();
      window.dispatchEvent(new Event('auth:expired'));
    }
  }

  return normalizeErrorBody(response);
};


/**
 * Verify authentication token
 */
export const verifyAuth = async (): Promise<boolean> => {
  try {
    const response = await apiClient('/api/auth/verify', {
      method: 'GET',
    });

    return response.ok;
  } catch (error) {
    return false;
  }
};

/**
 * Settings API methods
 */
export interface Settings {
  planPricing: {
    '1month': number;
    '2month': number;
    '3month': number;
    '6month': number;
    'yearly': number;
    [key: string]: number; // Allow dynamic plans
  };
  gymInfo: {
    /** Per-gym switches (config/features.ts); unset means on */
    features?: Partial<Record<import('../config/features').FeatureKey, boolean>>;
    /** Where fingerprint check-in is allowed from (Settings › Features) */
    geofence?: { enabled?: boolean; latitude?: number | null; longitude?: number | null; radiusMeters?: number };
    name: string;
    address: string;
    phone: string;
    email: string;
    website: string;
    businessHours: string;
    gymFoundedDate?: string;
    /** The year the gym opened, as the gym states it; null until set */
    foundedYear?: number | null;
    // White-label branding
    shortName?: string;
    tagline?: string;
    city?: string;
    logoUrl?: string;
    theme?: {
      primaryHex?: string;
      surface?: 'slate' | 'zinc' | 'stone';
      source?: 'preset' | 'logo' | 'custom';
    };
    ownerName?: string;
    aboutStory?: string;
    socialLinks?: {
      instagram?: string;
      facebook?: string;
      youtube?: string;
      whatsapp?: string;
    };
    footer: {
      openingHours: {
        days: string;
        morningHours: string;
        eveningHours: string;
      };
      paymentMethods: string;
      contactEmail: string;
      contactPhone: string;
    };
  };
  paymentSettings?: {
    upiVpa: string;
    upiPayeeName: string;
  };
  emailSettings: {
    enabled: boolean;
    fromEmail: string;
    fromName: string;
  };
  notificationSettings: {
    emailNotifications: boolean;
    whatsappNotifications: boolean;
    renewalReminders: boolean;
    expiryReminders: boolean;
  };
  systemPreferences: {
    currency: string;
    currencySymbol: string;
    dateFormat: string;
    timezone: string;
  };
  offers?: {
    name: string;
    description: string;
    discountType: 'percentage' | 'fixed';
    discountValue: number;
    applicablePlans: string[];
    isActive: boolean;
    validUntil?: string;
  }[];
  /** Immutable audit log of every plan price change */
  priceHistory?: PriceHistoryEntry[];
}

export interface PriceHistoryEntry {
  _id?: string;
  changedAt: string; // ISO date string
  // Not required by the schema, and an empty Map is left out when saved
  previousPrices?: Record<string, number>;
  newPrices?: Record<string, number>;
  changes: {
    plan: string;
    from: number;
    to: number | null; // null = plan removed
  }[];
}

export const getSettings = async (): Promise<Settings> => {
  const response = await apiClient('/api/settings', {
    method: 'GET',
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || 'Failed to fetch settings');
  }

  const data = await response.json();
  return data.data;
};

export const updateSettings = async (settings: Partial<Settings>): Promise<Settings> => {
  const response = await apiClient('/api/settings', {
    method: 'PUT',
    body: JSON.stringify(settings),
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || 'Failed to update settings');
  }

  const data = await response.json();
  return data.data;
};

// Public method to get plan pricing (no auth required)
export const getPlanPricing = async (): Promise<Settings['planPricing']> => {
  const response = await apiClient('/api/settings/pricing', {
    method: 'GET',
    requireAuth: false,
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || 'Failed to fetch plan pricing');
  }

  const data = await response.json();
  return data.data.planPricing;
};

// Public method to get gym info (no auth required)
export const getGymInfo = async (): Promise<Settings['gymInfo']> => {
  const response = await apiClient('/api/settings/gym-info', {
    method: 'GET',
    requireAuth: false,
    // Ask the server each time (the store keeps its own 5-minute copy): a browser-cached answer
    // could undo a switch the owner just flipped
    cache: 'no-cache',
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || 'Failed to fetch gym info');
  }

  const data = await response.json();
  return data.data.gymInfo;
};

// Public method to get active offers (no auth required)
export const getActiveOffers = async (): Promise<Settings['offers']> => {
  const response = await apiClient('/api/settings/offers', {
    method: 'GET',
    requireAuth: false,
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || 'Failed to fetch offers');
  }

  const data = await response.json();
  return data.data.offers;
};

export interface Expense {
  _id?: string;
  title: string;
  amount: number;
  category: 'Rent' | 'Utilities' | 'Salaries' | 'Maintenance' | 'Equipment' | 'Marketing' | 'Other';
  date: string;
  paymentMethod: 'Cash' | 'Online';
  description?: string;
}

export const getExpenses = async (month?: number, year?: number): Promise<Expense[]> => {
  let url = '/api/expenses';
  const queryParams = [];
  if (month !== undefined) queryParams.push(`month=${month}`);
  if (year !== undefined) queryParams.push(`year=${year}`);

  if (queryParams.length > 0) {
    url += `?${queryParams.join('&')}`;
  }

  const response = await apiClient(url, {
    method: 'GET',
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || 'Failed to fetch expenses');
  }

  const data = await response.json();
  return data.data.expenses;
};

export const addExpense = async (expense: Omit<Expense, '_id'>): Promise<Expense> => {
  const response = await apiClient('/api/expenses', {
    method: 'POST',
    body: JSON.stringify(expense),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    // Keeps the server's `field`, so the form can show the message next to it
    throw fieldErrorFrom(error, 'Failed to add expense');
  }

  const data = await response.json();
  return data.data.expense;
};

export const deleteExpense = async (id: string): Promise<void> => {
  const response = await apiClient(`/api/expenses/${id}`, {
    method: 'DELETE',
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || 'Failed to delete expense');
  }
};

export type InquiryStatus = 'unread' | 'read' | 'replied' | 'joined' | 'closed';
export type InquirySource = 'website' | 'walk-in' | 'phone' | 'instagram' | 'referral' | 'other';

export interface ContactInquiry {
  _id: string;
  name: string;
  email: string;
  phone: string;
  subject: string;
  message: string;
  status: InquiryStatus;
  source?: InquirySource;
  adminNote?: string;
  followUpAt?: string | null;
  createdAt: string;
}

export interface InquiryCounts {
  all: number;
  unread: number;
  read: number;
  replied: number;
  joined: number;
  closed: number;
  followUpDue: number;
}

export const submitContactForm = async (contactData: Omit<ContactInquiry, '_id' | 'status' | 'createdAt'>): Promise<void> => {
  const response = await apiClient('/api/contact', {
    method: 'POST',
    requireAuth: false,
    body: JSON.stringify(contactData),
  });

  const data = await response.json();
  if (!data.success) throw new Error(data.error);
};

const contactJson = async <T,>(response: Response, fallback: string) => {
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) throw new Error(data.error || fallback);
  return data as { data: T; counts?: InquiryCounts };
};

export const getContactInquiries = async (
  params: { status?: string; source?: string; q?: string } = {}
): Promise<{ items: ContactInquiry[]; counts: InquiryCounts | null }> => {
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => { if (v) qs.set(k, v); });
  const res = await contactJson<ContactInquiry[]>(
    await apiClient(`/api/contact${qs.toString() ? `?${qs}` : ''}`, { method: 'GET' }),
    'Failed to load inquiries'
  );
  return { items: res.data, counts: res.counts || null };
};

export const getInquirySummary = async (): Promise<InquiryCounts> =>
  (await contactJson<InquiryCounts>(await apiClient('/api/contact/summary', { method: 'GET' }), 'Failed to load summary')).data;

export const updateInquiry = async (
  id: string,
  patch: { status?: InquiryStatus; adminNote?: string; followUpAt?: string | null }
): Promise<ContactInquiry> =>
  (await contactJson<ContactInquiry>(
    await apiClient(`/api/contact/${id}`, { method: 'PUT', body: JSON.stringify(patch) }),
    'Failed to update inquiry'
  )).data;

export const deleteInquiry = async (id: string): Promise<void> => {
  await contactJson<unknown>(await apiClient(`/api/contact/${id}`, { method: 'DELETE' }), 'Failed to delete inquiry');
};

export const createLead = async (lead: {
  name: string; phone?: string; email?: string; source: InquirySource;
  subject?: string; message?: string; adminNote?: string; followUpAt?: string;
}): Promise<ContactInquiry> =>
  (await contactJson<ContactInquiry>(
    await apiClient('/api/contact/leads', { method: 'POST', body: JSON.stringify(lead) }),
    'Failed to add lead'
  )).data;

export interface GalleryItem {
  _id: string;
  url: string;
  publicId: string;
  type: 'image' | 'video';
  folder: string;
  uploadedAt: string;
}

export const getAllMedia = async (folder: string = 'all'): Promise<GalleryItem[]> => {
  const queryParams = folder !== 'all' ? `?folder=${folder}` : '';
  const response = await apiClient(`/api/gallery${queryParams}`, {
    method: 'GET',
    requireAuth: false,
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || 'Failed to fetch media');
  }

  const data = await response.json();
  return data.data;
};

export const uploadMedia = async (file: File, folder: string = 'gym-website-assets'): Promise<GalleryItem> => {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('folder', folder);

  const response = await apiClient('/api/gallery/upload', {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || 'Failed to upload media');
  }

  const data = await response.json();
  return data.data;
};

export const deleteMedia = async (id: string): Promise<void> => {
  const response = await apiClient(`/api/gallery/${id}`, {
    method: 'DELETE',
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || 'Failed to delete media');
  }
};

import { EffectivePermissions, StaffRoleName } from './permissions';
import { fieldErrorFrom } from './validate';
export type { EffectivePermissions, StaffRoleName };

export interface StaffPermissionOverride {
  useCustom: boolean;
  sections: string[];
  actions: Record<string, boolean>;
}

export interface StaffMember {
  id: string; name?: string; email: string; role: StaffRoleName;
  isActive: boolean; lastLoginAt?: string; createdAt?: string;
  permissions?: StaffPermissionOverride;
}
const staffJson = async <T,>(response: Response, fallback: string): Promise<T> => {
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.success === false) throw new Error(data.error || data.message || fallback);
  return data as T;
};
export const listStaff = async () =>
  staffJson<{ data: StaffMember[]; me?: string }>(await apiClient('/api/staff', { method: 'GET' }), 'Failed to load staff');
export const createStaff = async (body: { name: string; email: string; password: string; role: StaffRoleName }) =>
  staffJson<{ data: StaffMember }>(await apiClient('/api/staff', { method: 'POST', body: JSON.stringify(body) }), 'Failed to add staff');
export const updateStaff = async (id: string, body: Partial<{ name: string; role: StaffRoleName; isActive: boolean; password: string }>) => {
  const res = await staffJson<{ data: StaffMember; token?: string }>(await apiClient(`/api/staff/${id}`, { method: 'PATCH', body: JSON.stringify(body) }), 'Failed to update staff');
  // Changing your own password ends your other sessions; the server sends this one a new token
  // (and a new cookie), so carry on with it instead of being signed out
  if (typeof res.token === 'string' && res.token) useAuthStore.setState({ token: res.token });
  return res;
};
export const deleteStaff = async (id: string) =>
  staffJson<unknown>(await apiClient(`/api/staff/${id}`, { method: 'DELETE' }), 'Failed to delete staff');

export const getPermissionsConfig = async () =>
  staffJson<{
    data: {
      defaults: Record<'receptionist' | 'trainer', EffectivePermissions>;
      rolePermissions: Record<'receptionist' | 'trainer', EffectivePermissions>;
      staff: StaffMember[];
    };
  }>(await apiClient('/api/staff/permissions', { method: 'GET' }), 'Failed to load permissions');

export const saveRolePermissions = async (role: 'receptionist' | 'trainer', sections: string[], actions: Record<string, boolean>) =>
  staffJson<{ data: { role: string; permissions: EffectivePermissions } }>(
    await apiClient('/api/staff/permissions', {
      method: 'PUT',
      body: JSON.stringify({ targetType: 'role', role, sections, actions }),
    }),
    'Failed to save role permissions'
  );

export const saveStaffPermissions = async (staffId: string, useCustom: boolean, sections: string[], actions: Record<string, boolean>) =>
  staffJson<{ data: StaffMember }>(
    await apiClient('/api/staff/permissions', {
      method: 'PUT',
      body: JSON.stringify({ targetType: 'staff', staffId, useCustom, sections, actions }),
    }),
    'Failed to save staff permissions'
  );

export const listTrainers = async () =>
  staffJson<{ data: { id: string; name: string }[] }>(await apiClient('/api/staff/trainers', { method: 'GET' }), 'Failed to load trainers');
export const assignTrainer = async (userId: string, trainerId: string | null) =>
  staffJson<unknown>(await apiClient(`/api/users/${userId}/trainer`, { method: 'PATCH', body: JSON.stringify({ trainerId }) }), 'Failed to assign trainer');
