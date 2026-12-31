import { create } from 'zustand';
import { API_BASE_URL } from '../config/urls';
import { apiFetch } from '../utils/apiFetch';
import { ActionPermissionKey, DEFAULT_ROLE_PERMISSIONS, EffectivePermissions } from '../utils/permissions';

export type StaffRole = 'owner' | 'receptionist' | 'trainer';
const ROLE_SET = new Set(['owner', 'receptionist', 'trainer']);
export interface StaffInfo {
    id: string;
    name: string;
    email?: string;
    role: StaffRole;
    permissions?: EffectivePermissions;
}

interface AuthState {
    /** Kept in memory only (never in browser storage). After a reload the httpOnly cookie signs us in. */
    token: string | null;
    /** The server said the session ended: ask to sign in again over the current screen. */
    sessionExpired: boolean;
    /** Who is signed in. The server enforces permissions; this only shows / hides UI. */
    staff: StaffInfo | null;
    isAuthenticated: boolean;
    isVerifying: boolean;
    /** Goes up on every sign-in and sign-out: answers from an older session are ignored. */
    sessionEpoch: number;
    login: (token: string, staff?: StaffInfo | null) => void;
    setStaff: (staff: StaffInfo | null) => void;
    logout: () => void;
    expireSession: () => void;
    verifyToken: () => Promise<boolean>;
}

/**
 * Centralized auth store — single source of truth for admin authentication.
 *
 * The login token is NOT written to localStorage/sessionStorage, where any injected script
 * could read it. It lives in memory for this tab; the server also sets it as an httpOnly
 * cookie, which keeps staff signed in across reloads and app restarts. Only a non-secret
 * "signed in" marker is stored, so the app knows to check the cookie on start.
 */
const SESSION_KEY = 'admin_session';
const hasSessionMarker = (): boolean => {
    try { return localStorage.getItem(SESSION_KEY) === '1'; } catch { return false; }
};
const setSessionMarker = (on: boolean) => {
    try {
        if (on) localStorage.setItem(SESSION_KEY, '1');
        else localStorage.removeItem(SESSION_KEY);
    } catch { /* private mode */ }
};
/** One-time move off the old storage: use a token the previous app saved, then delete it. */
const takeLegacyToken = (): string | null => {
    try {
        const legacy = localStorage.getItem('token') || sessionStorage.getItem('token');
        localStorage.removeItem('token');
        sessionStorage.removeItem('token');
        if (legacy) setSessionMarker(true);
        return legacy;
    } catch {
        return null;
    }
};
const bootToken = takeLegacyToken();
// True once this tab has a confirmed session (signed in here, or verified). A 401 after that
// means the session ended mid-work: show the sign-in box instead of leaving the screen.
let confirmedThisTab = false;
/** True once this tab has seen the session work (a 401 before that is a stale start-up session). */
export const isSessionConfirmed = () => confirmedThisTab;

const STAFF_KEY = 'staff';
const getStoredStaff = (): StaffInfo | null => {
    try {
        const raw = JSON.parse(localStorage.getItem(STAFF_KEY) || 'null');
        return raw && ROLE_SET.has(raw.role) ? raw : null;
    } catch {
        return null;
    }
};
const storeStaff = (staff: StaffInfo | null) => {
    try {
        if (staff) localStorage.setItem(STAFF_KEY, JSON.stringify(staff));
        else localStorage.removeItem(STAFF_KEY);
    } catch { /* ignore */ }
};

export const useAuthStore = create<AuthState>()((set, get) => ({
    token: bootToken,
    staff: getStoredStaff(),
    // Optimistic: a stored marker means the cookie probably still works (verified in background)
    isAuthenticated: Boolean(bootToken) || hasSessionMarker(),
    isVerifying: false,
    sessionExpired: false,
    sessionEpoch: 0,

    login: (token: string, staff?: StaffInfo | null) => {
        confirmedThisTab = true;
        setSessionMarker(true);
        storeStaff(staff || null);
        set((st) => ({ token, staff: staff || null, isAuthenticated: true, sessionExpired: false, sessionEpoch: st.sessionEpoch + 1 }));
    },

    expireSession: () => {
        // Keep isAuthenticated and staff so the current screen (and anything typed) stays put
        set({ token: null, sessionExpired: true });
    },

    setStaff: (staff: StaffInfo | null) => {
        storeStaff(staff);
        set({ staff });
    },

    logout: () => {
        confirmedThisTab = false;
        setSessionMarker(false);
        storeStaff(null);
        set((st) => ({ token: null, staff: null, isAuthenticated: false, sessionExpired: false, sessionEpoch: st.sessionEpoch + 1 }));
    },

    verifyToken: async () => {
        const { token, sessionEpoch } = get();
        if (!token && !hasSessionMarker()) {
            set({ isAuthenticated: false });
            return false;
        }

        set({ isVerifying: true });

        try {
            const response = await apiFetch(`${API_BASE_URL}/api/auth/verify`, {
                method: 'GET',
                // The cookie carries the session; the in-memory token is a fallback for browsers
                // that block cross-site cookies
                headers: token ? { 'Authorization': `Bearer ${token}` } : {},
                credentials: 'include',
            });

            // Signed in or out meanwhile: this answer belongs to the old session
            if (get().sessionEpoch !== sessionEpoch) {
                set({ isVerifying: false });
                return false;
            }

            const data = response.ok ? await response.json().catch(() => null) : null;
            if (response.ok && data?.status !== 'success') {
                // e.g. the site's own index.html answering /api: not a session, but not a sign-out
                set({ isVerifying: false });
                return false;
            }

            if (response.ok) {
                const s = data?.staff;
                const current = get().staff;
                if (s && current && String(s.id) !== current.id) {
                    // The cookie now belongs to someone else (signed in from another tab): never
                    // show their data on this person's screen. Ask to sign in again.
                    set({ isVerifying: false, token: null, sessionExpired: true });
                    return false;
                }
                if (s && ROLE_SET.has(s.role)) {
                    const staff: StaffInfo = {
                        id: String(s.id),
                        name: s.name || '',
                        // /verify does not send the email: keep the one from sign-in
                        ...(current?.email ? { email: current.email } : {}),
                        role: s.role,
                        ...(s.permissions ? { permissions: s.permissions } : {}),
                    };
                    storeStaff(staff);
                    set({ staff });
                }
                confirmedThisTab = true;
                // Same person signed back in (e.g. in another tab): close the sign-in box
                set({ isAuthenticated: true, isVerifying: false, sessionExpired: false });
                return true;
            } else if (response.status === 401 && confirmedThisTab) {
                set({ isVerifying: false });
                get().expireSession();
                return false;
            } else if (response.status === 401) {
                // Stale session found on start — clean up and go to sign-in
                setSessionMarker(false);
                storeStaff(null);
                set({ token: null, staff: null, isAuthenticated: false, isVerifying: false, sessionExpired: false });
                return false;
            } else {
                // Server trouble (5xx, host down) is not a sign-out: keep the session
                set({ isVerifying: false });
                return false;
            }
        } catch (error) {
            console.error('Auth verification error:', error);
            // Network error — don't log out, keep existing state
            set({ isVerifying: false });
            return false;
        }
    },
}));

/** Owner unless we know this is other staff (the server is the real gatekeeper). */
export const useIsOwner = () => useAuthStore((st) => !st.staff || st.staff.role === 'owner');

/** Sections a receptionist can open by default. */
export const RECEPTIONIST_SECTIONS = new Set(DEFAULT_ROLE_PERMISSIONS.receptionist.sections);
/** Trainers: attendance desk, their assigned members, diet & workout plans, PT sessions by default. */
export const TRAINER_SECTIONS = new Set(DEFAULT_ROLE_PERMISSIONS.trainer.sections);

const resolveSectionsFor = (roleOrStaff: StaffRole | StaffInfo | null | undefined): Set<string> | null => {
    if (!roleOrStaff) return null; // owner / legacy session without staff payload
    const role = typeof roleOrStaff === 'string' ? roleOrStaff : roleOrStaff.role;
    if (role === 'owner') return null; // full access
    const perms = typeof roleOrStaff === 'object' ? roleOrStaff.permissions : undefined;
    if (perms && Array.isArray(perms.sections)) return new Set(perms.sections);
    return role === 'receptionist' ? RECEPTIONIST_SECTIONS : TRAINER_SECTIONS;
};

export const canOpenSection = (roleOrStaff: StaffRole | StaffInfo | null | undefined, section: string): boolean => {
    const allowed = resolveSectionsFor(roleOrStaff);
    return allowed === null ? true : allowed.has(section);
};

export const hasPermissionAction = (staff: StaffInfo | null | undefined, action: ActionPermissionKey): boolean => {
    if (!staff || staff.role === 'owner') return true;
    return Boolean(staff.permissions?.actions?.[action]);
};

export const useHasAction = (action: ActionPermissionKey) =>
    useAuthStore((st) => hasPermissionAction(st.staff, action));

/**
 * Member and desk actions, with the sections the server asks for (routes/userRoutes.js,
 * receiptRoutes.js, attendanceRoutes.js). Any one of the listed sections is enough.
 */
export type StaffTask =
    | 'addMember' | 'editMember' | 'renewMember' | 'approvePayment' | 'rejectRenewal'
    | 'freezeMember' | 'remindMember' | 'memberReceipts' | 'assignTrainer' | 'memberPin'
    | 'reviewPhotos' | 'removeCheckIn';
const TASK_SECTIONS: Record<StaffTask, string[]> = {
    addMember: ['members'],
    editMember: ['members'],
    renewMember: ['renewals', 'members'],
    approvePayment: ['members', 'renewals'],
    rejectRenewal: ['renewals'],
    freezeMember: ['members'],
    remindMember: ['members', 'renewals', 'follow-ups'],
    memberReceipts: ['members', 'renewals', 'store', 'revenue', 'reports', 'verify-receipt'],
    assignTrainer: ['members', 'pt'],
    memberPin: ['members'],
    reviewPhotos: ['attendance', 'members'],
    removeCheckIn: ['attendance'],
};
/**
 * Trainers only reach a short allow-list on the server (middleware/auth.js TRAINER_ALLOW and
 * TRAINER_SECTION_ALLOW): of these actions, only renew and reject-renewal, with Renewals granted.
 */
const TRAINER_TASK_SECTIONS: Partial<Record<StaffTask, string[]>> = {
    renewMember: ['renewals'],
    rejectRenewal: ['renewals'],
};

/** UI hint only: whether the server would accept this action from this staff member. */
export const canDoTask = (staff: StaffInfo | null | undefined, task: StaffTask): boolean => {
    const allowed = resolveSectionsFor(staff);
    if (allowed === null) return true;
    const needs = staff?.role === 'trainer' ? TRAINER_TASK_SECTIONS[task] || [] : TASK_SECTIONS[task];
    return needs.some((s) => allowed.has(s));
};

export const useCanDo = (task: StaffTask) => useAuthStore((st) => canDoTask(st.staff, task));

/** First screen after login based on granted sections. */
/** isOn: lets the caller skip pages the gym has switched off */
export const homeSection = (roleOrStaff: StaffRole | StaffInfo | null | undefined, isOn: (section: string) => boolean = () => true): string => {
    const allowed = resolveSectionsFor(roleOrStaff);
    if (allowed === null) return 'dashboard';
    const order = ['dashboard', 'attendance', 'members', 'pt', 'plans', 'inbox', 'follow-ups', 'renewals', 'store'];
    return order.find((s) => allowed.has(s) && isOn(s)) || Array.from(allowed).find(isOn) || 'attendance';
};
