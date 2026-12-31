/**
 * Member app session. The member's token is kept in memory only; the server also sets it as
 * an httpOnly cookie, which brings the session back after a reload (GET /api/member/session).
 * Browser storage holds only a non-secret "signed in" marker.
 */
import { API_BASE_URL } from '../../config/urls';
import { apiFetch } from '../../utils/apiFetch';
import { cleanIndianPhone } from '../../utils/helpers';

const MARKER = 'member_session';

export const hasMemberSession = (): boolean => {
  try { return localStorage.getItem(MARKER) === '1'; } catch { return false; }
};
const setMarker = (on: boolean) => {
  try {
    if (on) localStorage.setItem(MARKER, '1');
    else localStorage.removeItem(MARKER);
  } catch { /* private mode */ }
};

/** The old app stored the token and the whole profile (address, phone, history). Remove them. */
export const clearLegacyMemberStorage = () => {
  try {
    localStorage.removeItem('star_gym_member_token');
    localStorage.removeItem('star_gym_member_data');
  } catch { /* ignore */ }
};

const post = (path: string, body: unknown, token?: string) =>
  apiFetch(`${API_BASE_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    credentials: 'include',
    body: JSON.stringify(body),
  });

const readJson = async (res: Response): Promise<any> => res.json().catch(() => ({}));

/** A failure may name the field it is about (the server's 400/401 `field`, e.g. 'newPin'). */
export type Result<T = object> = ({ ok: true } & T) | { ok: false; message: string; field?: string };

const fail = (data: any, fallback: string): { ok: false; message: string; field?: string } => ({
  ok: false,
  message: (data && data.message) || fallback,
  ...(data && typeof data.field === 'string' ? { field: data.field } : {}),
});

export const loginMember = async (phone: string, pin: string): Promise<Result<{ token: string; mustChangePin: boolean; member: any }>> => {
  try {
    const res = await post('/api/member/login', { phone: cleanIndianPhone(phone), pin: pin.trim() });
    const data = await readJson(res);
    if (!res.ok || !data.token) return fail(data, 'Could not sign in. Please try again.');
    setMarker(true);
    clearPendingLogout();
    return { ok: true, token: data.token, mustChangePin: Boolean(data.mustChangePin), member: data.member };
  } catch {
    return { ok: false, message: 'Cannot reach the gym server. Check your internet and try again.' };
  }
};

export type RestoreResult =
  | { state: 'ok'; token: string; mustChangePin: boolean }
  | { state: 'signed-out' }
  | { state: 'offline' }
  | { state: 'error' };

export const restoreMemberSession = async (): Promise<RestoreResult> => {
  if (!hasMemberSession()) return { state: 'signed-out' };
  try {
    const res = await apiFetch(`${API_BASE_URL}/api/member/session`, { method: 'GET', credentials: 'include' });
    if (res.status === 401 || res.status === 403) {
      setMarker(false);
      return { state: 'signed-out' };
    }
    const data = await readJson(res);
    if (res.ok && data.token) return { state: 'ok', token: data.token, mustChangePin: Boolean(data.mustChangePin) };
    return { state: 'error' };
  } catch {
    return { state: 'offline' };
  }
};

const LOGOUT_PENDING = 'member_logout_pending';

/** Sign out here and on the server (clears the login cookie). If offline, retried on next start. */
export const logoutMember = async () => {
  setMarker(false);
  try {
    const res = await post('/api/member/logout', {});
    if (!res.ok) throw new Error(String(res.status));
    try { localStorage.removeItem(LOGOUT_PENDING); } catch { /* ignore */ }
  } catch {
    try { localStorage.setItem(LOGOUT_PENDING, '1'); } catch { /* ignore */ }
  }
};

/** Finish a sign-out that could not reach the server last time (not while someone is signed in). */
export const flushPendingLogout = async () => {
  let pending = false;
  try { pending = localStorage.getItem(LOGOUT_PENDING) === '1'; } catch { /* ignore */ }
  if (!pending || hasMemberSession()) return;
  try {
    const res = await post('/api/member/logout', {});
    if (res.ok) localStorage.removeItem(LOGOUT_PENDING);
  } catch { /* try again next time */ }
};

/** Signing in again replaces any half-finished sign-out. */
const clearPendingLogout = () => { try { localStorage.removeItem(LOGOUT_PENDING); } catch { /* ignore */ } };

export const requestPinCode = async (phone: string): Promise<Result<{ message: string }>> => {
  try {
    const res = await post('/api/member/pin/request-code', { phone });
    const data = await readJson(res);
    return res.ok ? { ok: true, message: data.message || 'Code sent.' } : fail(data, 'Could not send a code. Please try again.');
  } catch {
    return { ok: false, message: 'Cannot reach the gym server. Check your internet and try again.' };
  }
};

export const resetPin = async (phone: string, code: string, newPin: string): Promise<Result> => {
  try {
    const res = await post('/api/member/pin/reset', { phone, code, newPin });
    const data = await readJson(res);
    return res.ok ? { ok: true } : fail(data, 'Could not set the PIN. Please try again.');
  } catch {
    return { ok: false, message: 'Cannot reach the gym server. Check your internet and try again.' };
  }
};

export const changePin = async (token: string, currentPin: string, newPin: string): Promise<Result<{ token: string }>> => {
  try {
    const res = await post('/api/member/pin/change', { currentPin, newPin }, token);
    const data = await readJson(res);
    return res.ok && data.token ? { ok: true, token: data.token } : fail(data, 'Could not save the PIN. Please try again.');
  } catch {
    return { ok: false, message: 'Cannot reach the gym server. Check your internet and try again.' };
  }
};
