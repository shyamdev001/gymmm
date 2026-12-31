import { useSEO } from '../hooks/useSEO';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import type { Html5Qrcode } from 'html5-qrcode'; // loaded on demand in startScanner
import {
  AlertTriangle, Camera, CheckCircle2, AlertCircle, Clock3, CreditCard, Fingerprint, ImageUp, KeyRound,
  LogOut, PauseCircle, Phone, QrCode, Receipt, RotateCw, ScanLine, Tag, WifiOff,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { API_BASE_URL } from '../config/urls';
import { applyCloudinaryTransform, formatDateDMY, getPlanLabel, istParts, realEmail } from '../utils/helpers';
import { compressImage } from '../utils/imageCompressor';
import MemberInstallBanner from './MemberInstallBanner';
import MemberPlansCard, { MEMBER_PLANS_CACHE_KEY } from './MemberPlansCard';
import MemberRenewalCard, { type RenewalSummary } from './MemberRenewalCard';
import MemberMeasurementsCard from './MemberMeasurementsCard';
import MemberBodyAnalyzerCard, { type LatestMetricsSnapshot } from './MemberBodyAnalyzerCard';
import MemberFingerprintCard from './MemberFingerprintCard';
import MemberMealScannerCard from './MemberMealScannerCard';
import { computeBodyAnalytics, type FitnessGoal } from '../utils/bodyAnalytics';
import MemberHabitsCard from './MemberHabitsCard';
import MemberReferCard from './MemberReferCard';
import MemberStoreCard from './MemberStoreCard';
import { apiFetch } from '../utils/apiFetch';
import { clearLegacyMemberStorage, flushPendingLogout, hasMemberSession, loginMember, logoutMember, restoreMemberSession } from './member/memberSession';
import { ChoosePinForm, ForgotPinFlow } from './member/MemberPinForms';
import { useBrand } from '../hooks/useBrand';
import { useFeatures } from '../hooks/useFeatures';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { useGalleryStore } from '../store/useGalleryStore';
import LivePass from './member/LivePass';
import VisitPunches from './member/VisitPunches';
import VisitsTab from './member/VisitsTab';
import MemberDock, { type MemberTab } from './member/MemberDock';
import { Avatar, FadeImg, Note, PinBoxes, Spinner, greeting, initials, realPhoto } from './member/parts';
import SheetDialog from './Admin/SheetDialog';
import {
  LIMITS, PHOTO_ACCEPT, addressError, emailError, focusFirstError, nameError, normalizePhone, phoneError, photoError,
  pinFormatError, serverFieldError, type FieldErrors,
} from '../utils/memberValidate';
import { typePhone } from '../utils/helpers';

const EDIT_FIELDS = ['photo', 'name', 'email', 'currentPin', 'gender', 'address'] as const;
type EditField = typeof EDIT_FIELDS[number];
const editFieldId = (k: EditField) => (k === 'currentPin' ? 'member-edit-pin' : k === 'gender' ? 'member-edit-gender-first' : `member-edit-${k}`);

interface MemberRenewal {
  plan: string;
  startDate: string;
  endDate: string;
  paymentMethod: string;
  renewedAt: string;
  previousPlan?: string;
  previousAmount?: number;
  newAmount: number;
}

interface MemberProfile {
  id: string;
  name: string;
  phone: string;
  email?: string;
  gender?: string;
  address?: string;
  photo?: string;
  plan: string;
  originalJoinDate?: string;
  startDate: string;
  endDate: string;
  daysLeft: number;
  paymentMethod?: string;
  paymentStatus: 'pending' | 'confirmed';
  subscriptionStatus?: string;
  subscriptionState: 'active' | 'expiring' | 'expired';
  isFrozen?: boolean;
  frozenAt?: string;
  freezeReason?: string;
  hasCustomPin: boolean;
  mustChangePin?: boolean;
  heightCm?: number | null;
  age?: number | null;
  fitnessGoal?: FitnessGoal;
  renewals?: MemberRenewal[];
  stats?: {
    totalDays: number;
    monthDays: number;
    checkedInToday: boolean;
    todayCheckInTime?: string;
  };
}


/** Personal data cached on this phone (plans, daily ticks): removed when a session ends. */
const clearMemberDeviceData = () => {
  try {
    localStorage.removeItem(MEMBER_PLANS_CACHE_KEY);
    Object.keys(localStorage)
      .filter((k) => /^member_(plan_checks|habits|protein_logged)_/.test(k))
      .forEach((k) => localStorage.removeItem(k));
  } catch { /* storage unavailable */ }
};

/** First day of the current month in India time (the gym's calendar), as a local Date */
const istMonthStart = () => { const t = istParts(new Date()); return new Date(t.year, t.month, 1); };
const monthKeyOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
/** The month this week's Monday falls in, when it is not this month (the week tiles need it) */
const weekStartMonth = () => {
  const t = istParts(new Date());
  const weekday = (new Date(Date.UTC(t.year, t.month, t.day)).getUTCDay() + 6) % 7;
  return t.day - weekday < 1 ? new Date(t.year, t.month - 1, 1) : null;
};

const clockTime = (iso?: string) =>
  iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }) : 'today';
const visitDay = (ymd: string) => new Date(`${ymd}T12:00:00+05:30`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
const inr = (n: number) => `₹${Math.round(n || 0).toLocaleString('en-IN')}`;
const methodWord = (m?: string) => (!m ? 'Cash' : m === 'online' ? 'UPI' : m.charAt(0).toUpperCase() + m.slice(1));
const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`;

/** The pass QR lasts 90 s and is renewed at 45 s (server: checkinGuard); used until the server says */
const QR_DEFAULT = { refreshIn: 45, expiresIn: 90 };

const MemberPortal: React.FC = () => {
  const brand = useBrand();
  const features = useFeatures();
  const { isOnline } = useNetworkStatus();
  useSEO({ canonicalPath: '/member' });
  const [activeTab, setActiveTab] = useState<MemberTab>('home');
  const [latestMetrics, setLatestMetrics] = useState<LatestMetricsSnapshot | null>(null);
  // Auth state
  // Token and profile live in memory only. After a reload the httpOnly cookie brings the
  // session back (restoreMemberSession); nothing personal is kept in browser storage.
  const [token, setToken] = useState<string | null>(null);
  const [member, setMember] = useState<MemberProfile | null>(null);
  const [restoring, setRestoring] = useState<boolean>(() => hasMemberSession());
  // Signed in with a PIN from reception: the member must choose their own before going on
  const [pendingPin, setPendingPin] = useState<string | null>(null);
  // The server says a PIN change is still due (e.g. after a reload): the PIN from reception
  // is then not in memory and is asked for again
  const [forcePin, setForcePin] = useState(false);
  const [authView, setAuthView] = useState<'login' | 'forgot'>('login');
  const [showChangePin, setShowChangePin] = useState(false);
  const [pinSaving, setPinSaving] = useState(false);
  const pinSavingRef = useRef(false);
  const [startError, setStartError] = useState<'offline' | 'error' | null>(null);
  const [profileError, setProfileError] = useState(false);
  const changePinButtonRef = useRef<HTMLButtonElement>(null);
  // Renewing: the Renew button under the pass opens the plan sheet; the card reports price and state back
  const [renewRequest, setRenewRequest] = useState(0);
  const [renewal, setRenewal] = useState<RenewalSummary | null>(null);
  // A new photo waits for the front desk to approve it (told by the save answer)
  const [photoPending, setPhotoPending] = useState(false);

  // The gym's own photos (Gallery → Home): the first one is the pass background
  const homeMedia = useGalleryStore((s) => s.mediaByFolder['home']);
  const fetchMedia = useGalleryStore((s) => s.fetchMedia);
  const passPhoto = (() => {
    const first = (homeMedia || []).find((m) => m.type === 'image');
    return first ? applyCloudinaryTransform(first.url, 'w_900,c_limit,q_auto,f_auto') : null;
  })();

  // Token whose responses we still accept (responses for a signed-out member are dropped)
  const activeTokenRef = useRef<string | null>(null);

  const runRestore = useCallback(async () => {
    setStartError(null);
    setRestoring(true);
    const r = await restoreMemberSession();
    if (r.state === 'ok') {
      activeTokenRef.current = r.token;
      setForcePin(r.mustChangePin);
      setToken(r.token);
    } else if (r.state === 'signed-out') {
      clearMemberDeviceData();
    } else {
      setStartError(r.state);
    }
    setRestoring(false);
  }, []);

  // Opened from the kiosk's live code with the phone camera (/check-in?door=… sends here):
  // keep the code, tidy the address bar, and check in once signed in (if still fresh).
  const pendingDoorRef = useRef<string | null>(null);
  useEffect(() => {
    const door = new URLSearchParams(window.location.search).get('door');
    if (!door) return;
    pendingDoorRef.current = door; // the bare signed code: the server checks it
    window.history.replaceState(null, '', window.location.pathname);
  }, []);

  useEffect(() => {
    clearLegacyMemberStorage();
    if (hasMemberSession()) void runRestore();
    else void flushPendingLogout();
  }, [runRestore]);

  useEffect(() => { if (token) void fetchMedia('home'); }, [token, fetchMedia]);

  // Login inputs
  const [loginPhone, setLoginPhone] = useState('');
  const [loginPin, setLoginPin] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  // Stays under the form until they type again: a pop-up alone is gone before it is read
  const [loginError, setLoginError] = useState('');
  const [loginFieldErrors, setLoginFieldErrors] = useState<FieldErrors<'phone' | 'pin'>>({});

  // QR Scanner modal state
  const [isScanning, setIsScanning] = useState(false);
  const [isPunching, setIsPunching] = useState(false);

  // Calendar State
  const [calendarMonth, setCalendarMonth] = useState<Date>(istMonthStart);
  const [calendarError, setCalendarError] = useState(false);
  const [, setCacheTick] = useState(0); // re-render when a quiet month load lands in the cache
  const [monthlyAttendance, setMonthlyAttendance] = useState<Array<{ date: string; checkInTime: string }>>([]);
  const [isLoadingCalendar, setIsLoadingCalendar] = useState(false);
  const [isPhotoZoomed, setIsPhotoZoomed] = useState(false);

  // Edit Profile Modal (personal details & photo only; phone/plan are admin-only)
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPin, setEditPin] = useState('');
  // '' = not set: never preselect (and save) a gender the member didn't choose
  const [editGender, setEditGender] = useState<'Male' | 'Female' | 'Other' | ''>('');
  const [editAddress, setEditAddress] = useState('');
  const [editPhotoFile, setEditPhotoFile] = useState<File | null>(null);
  const [editPhotoPreview, setEditPhotoPreview] = useState<string | null>(null);
  const [isCompressingPhoto, setIsCompressingPhoto] = useState(false);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [editErrors, setEditErrors] = useState<FieldErrors<EditField>>({});
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  // Check-in screen: the member's live pass QR (signed, short-lived) with a countdown to the next one
  const [showPersonalQr, setShowPersonalQr] = useState(false);
  const [personalQrUrl, setPersonalQrUrl] = useState<string | null>(null);
  const [qrMeta, setQrMeta] = useState<{ at: number; refreshIn: number; expiresIn: number } | null>(null);
  const [qrNow, setQrNow] = useState(() => Date.now());
  const qrBusyRef = useRef(false);
  const qrLastTryRef = useRef(0);
  // Per-month attendance cache (cleared on logout/login) so switching months doesn't re-show the overlay
  const monthlyCacheRef = useRef<Record<string, Array<{ date: string; checkInTime: string }>>>({});
  const activeCalendarMonthRef = useRef<string>('');

  useEffect(() => { activeTokenRef.current = token; }, [token]);
  useEffect(() => {
    if (!token || !member || !pendingDoorRef.current) return;
    const door = pendingDoorRef.current;
    pendingDoorRef.current = null;
    void handlePunchWithQR(door, token);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, member]);

  // One place for "the server said 401": ignore answers for an older token (e.g. sent before a
  // PIN change), and before signing out try the login cookie once (another tab may have
  // rotated the token). Stable, so cards depending on it do not refetch on every render.
  const logoutRef = useRef<(opts?: { expired?: boolean }) => void>(() => {});
  const recoveringRef = useRef(false);
  const onUnauthorized = useCallback((requestToken?: string | null) => {
    if (pinSavingRef.current || recoveringRef.current || !activeTokenRef.current) return;
    if (requestToken !== undefined && requestToken !== activeTokenRef.current) return;
    recoveringRef.current = true;
    const startedWith = activeTokenRef.current;
    restoreMemberSession()
      .then((r) => {
        if (activeTokenRef.current !== startedWith) {
          // Signed out (or someone else signed in) meanwhile: ignore this answer, and if we
          // are signed out, clear the cookie it may have renewed
          if (activeTokenRef.current === null && r.state === 'ok') void logoutMember();
          return;
        }
        if (r.state === 'ok') {
          setForcePin(r.mustChangePin);
          if (r.token !== startedWith) {
            activeTokenRef.current = r.token;
            setToken(r.token);
            return;
          }
        } else if (r.state === 'signed-out') {
          logoutRef.current({ expired: true });
          return;
        }
        // Not recovered (offline, server error, or the same token): never leave a bare spinner
        setProfileError(true);
      })
      .finally(() => { recoveringRef.current = false; });
  }, []);
  const [isLoadingQr, setIsLoadingQr] = useState(false);

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const scanHandledRef = useRef(false);
  // Camera session guards: startingRef blocks a 2nd session during the async import/start
  // (double tap); sessionRef changes on every stop, so a start that resolves after Cancel or
  // logout releases its camera instead of leaking the MediaStream.
  const startingRef = useRef(false);
  const sessionRef = useRef(0);
  // Release the camera if the portal unmounts mid-scan
  useEffect(() => () => {
    sessionRef.current += 1;
    const scanner = scannerRef.current;
    scannerRef.current = null;
    if (scanner?.isScanning) scanner.stop().then(() => scanner.clear()).catch(() => {});
  }, []);

  // Fetch updated profile
  const fetchProfile = async (authToken: string) => {
    try {
      const res = await apiFetch(`${API_BASE_URL}/api/member/profile`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      const data = await res.json();
      if (authToken !== activeTokenRef.current) return; // member changed meanwhile
      if (res.ok && data.status === 'success') {
        setMember(data.member);
        setProfileError(false);
      } else if (res.status === 403 && data.code === 'PIN_CHANGE_REQUIRED') {
        setForcePin(true);
      } else if (res.status === 401) {
        onUnauthorized(authToken);
      } else {
        setProfileError(true);
      }
    } catch (err) {
      console.error('Failed to load profile:', err);
      if (authToken === activeTokenRef.current) setProfileError(true);
    }
  };

  // Fetch personal QR code
  const fetchPersonalQr = async (authToken: string, quiet = false) => {
    if (qrBusyRef.current) return;
    qrBusyRef.current = true;
    qrLastTryRef.current = Date.now();
    try {
      if (!quiet) setIsLoadingQr(true);
      const res = await apiFetch(`${API_BASE_URL}/api/member/my-qr`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      const data = await res.json();
      if (authToken !== activeTokenRef.current) return; // member changed meanwhile
      if (res.ok && data.status === 'success' && data.data?.qrDataUrl) {
        setPersonalQrUrl(data.data.qrDataUrl);
        const refreshIn = Number(data.data.refreshIn) > 0 ? Number(data.data.refreshIn) : QR_DEFAULT.refreshIn;
        const expiresIn = Number(data.data.expiresIn) > 0 ? Number(data.data.expiresIn) : QR_DEFAULT.expiresIn;
        const now = Date.now();
        setQrMeta({ at: now, refreshIn, expiresIn });
        setQrNow(now);
      } else if (quiet && res.ok === false && res.status !== 401) {
        setPersonalQrUrl(null); // an old pass must not stay on screen looking valid
      } else if (res.status === 401) {
        onUnauthorized(authToken);
      }
    } catch (err) {
      console.error('Failed to load member QR:', err);
    } finally {
      qrBusyRef.current = false;
      setIsLoadingQr(false);
    }
  };

  // The pass is a signed code that lasts 90 s: fetch a fresh one on open and again when the
  // countdown reaches the server's refresh time, so a screenshot sent to a friend has stopped
  // working a minute later. A hidden app waits, and the code is greyed out once it has expired.
  const handleOpenPersonalQr = () => {
    setPersonalQrUrl(null);
    setQrMeta(null);
    setShowPersonalQr(true);
  };
  useEffect(() => {
    if (!showPersonalQr || !token || !features.checkinKiosk) return;
    void fetchPersonalQr(token);
    const id = window.setInterval(() => setQrNow(Date.now()), 1000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showPersonalQr, token, features.checkinKiosk]);
  useEffect(() => {
    if (!showPersonalQr || !token || !qrMeta || document.hidden) return;
    const due = qrNow - qrMeta.at >= qrMeta.refreshIn * 1000;
    if (due && qrNow - qrLastTryRef.current >= 5000) void fetchPersonalQr(token, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qrNow]);

  // Fetch monthly attendance for calendar
  const fetchMonthlyAttendance = async (authToken: string, date: Date, force = false, quiet = false) => {
    const monthStr = monthKeyOf(date);
    if (!quiet) {
      activeCalendarMonthRef.current = monthStr;
      setCalendarError(false);
      const cached = !force ? monthlyCacheRef.current[monthStr] : undefined;
      if (cached) {
        setMonthlyAttendance(cached);
        setIsLoadingCalendar(false);
      } else if (!force) {
        setMonthlyAttendance([]); // never show the last month's visits under this month's name
        setIsLoadingCalendar(true);
      } else {
        setIsLoadingCalendar(true);
      }
    }

    try {
      const res = await apiFetch(`${API_BASE_URL}/api/member/attendance-calendar?month=${monthStr}`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      const data = await res.json();
      if (authToken !== activeTokenRef.current) return; // member changed meanwhile
      if (res.ok && data.status === 'success') {
        const records = data.attendance || [];
        monthlyCacheRef.current[monthStr] = records;
        setCacheTick((n) => n + 1);
        if (activeCalendarMonthRef.current === monthStr) {
          setMonthlyAttendance(records);
        }
      } else if (res.status === 401) {
        onUnauthorized(authToken);
      } else if (!quiet && activeCalendarMonthRef.current === monthStr) {
        setCalendarError(true);
      }
    } catch (err) {
      console.error('Failed to load attendance calendar:', err);
      if (!quiet && activeCalendarMonthRef.current === monthStr) setCalendarError(true);
    } finally {
      if (!quiet && activeCalendarMonthRef.current === monthStr) {
        setIsLoadingCalendar(false);
      }
    }
  };

  // Set by handleLogin: the login response already carries the full profile + stats,
  // so the token change it causes must not trigger a second /api/member/profile call.
  const skipProfileFetchRef = useRef(false);

  // Profile only depends on the token — month navigation must not re-fetch it
  useEffect(() => {
    if (!token) return;
    if (skipProfileFetchRef.current) {
      skipProfileFetchRef.current = false;
      return;
    }
    fetchProfile(token);
  }, [token]);

  useEffect(() => {
    if (token) fetchMonthlyAttendance(token, calendarMonth);
  }, [token, calendarMonth]);

  // The pass and the Visits numbers always need this month, whichever month is being viewed
  const currentMonthKey = monthKeyOf(istMonthStart());
  useEffect(() => {
    if (!token || monthKeyOf(calendarMonth) === currentMonthKey || monthlyCacheRef.current[currentMonthKey]) return;
    fetchMonthlyAttendance(token, istMonthStart(), false, true);
  }, [token, calendarMonth, currentMonthKey]);

  // The week tiles start on Monday: when that was last month, its visits are loaded quietly too
  const weekPrev = weekStartMonth();
  const weekPrevKey = weekPrev ? monthKeyOf(weekPrev) : null;
  useEffect(() => {
    if (!token || !weekPrevKey || monthlyCacheRef.current[weekPrevKey]) return;
    const [y, mo] = weekPrevKey.split('-').map(Number);
    fetchMonthlyAttendance(token, new Date(y, mo - 1, 1), false, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, weekPrevKey]);

  // The installed app is often resumed hours later: refresh the profile and this month's
  // visits when it comes back to the front (at most once every 30 s). The latest values are
  // read through a ref so the listener is added once per token.
  const resumeRefreshRef = useRef<() => void>(() => {});
  resumeRefreshRef.current = () => {
    if (!token) return;
    fetchProfile(token);
    fetchMonthlyAttendance(token, istMonthStart(), true, true); // quiet: no spinner, still updates the month on screen
  };
  useEffect(() => {
    if (!token) return;
    let last = Date.now();
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 30_000) return;
      last = Date.now();
      resumeRefreshRef.current();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [token]);

  /** After a check-in: reload this month, and the viewed month if it is this month */
  const refreshAfterCheckIn = (authToken: string) => {
    if (monthKeyOf(calendarMonth) === currentMonthKey) fetchMonthlyAttendance(authToken, calendarMonth, true);
    else fetchMonthlyAttendance(authToken, istMonthStart(), true, true);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoggingIn) return; // a double tap or Enter must not send two sign-ins
    const phone = normalizePhone(loginPhone);
    const found = { phone: phoneError(phone) || undefined, pin: pinFormatError(loginPin) || undefined };
    setLoginFieldErrors(found);
    setLoginError('');
    if (focusFirstError(['phone', 'pin'] as const, found, (k) => `member-login-${k}`)) return;
    setLoginPhone(phone);
    await signIn(phone, loginPin.trim());
  };

  const signIn = async (phone: string, pin: string) => {
    setLoginError(''); // also reached from the forgot-PIN flow, so an old error must not linger
    setIsLoggingIn(true);
    try {
      const data = await loginMember(phone, pin);
      if (!data.ok) {
        setLoginError(data.message || 'That didn’t work. Check your number and PIN, then try again.');
        return;
      }
      setLoginPin('');
      setAuthView('login');
      setStartError(null);
      setProfileError(false);
      setForcePin(false);
      clearMemberDeviceData(); // never show the previous member's cached plans
      setPendingPin(data.mustChangePin ? pin : null);

      toast.success(`Welcome, ${data.member.name}!`);
      // Only skip if the token actually changes (otherwise the effect never runs to clear the flag)
      skipProfileFetchRef.current = data.token !== token;
      clearMemberData(); // never carry a previous member's QR/calendar into this session
      activeTokenRef.current = data.token;
      setToken(data.token);
      setMember(data.member);
    } catch (err) {
      console.error('Login error:', err);
      setLoginError('Couldn’t reach the gym’s server. Check your internet, then try again.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  // Wipe everything tied to the signed-in member, so the next member signing in on this
  // device never sees the previous member's QR code or attendance calendar.
  const clearMemberData = () => {
    monthlyCacheRef.current = {};
    setPersonalQrUrl(null);
    setQrMeta(null);
    setShowPersonalQr(false);
    setMonthlyAttendance([]);
    setCalendarMonth(istMonthStart());
    setCalendarError(false);
    setIsEditingProfile(false);
    setEditPhotoFile(null);
    setEditPhotoPreview(null);
    setRenewal(null);
    setPhotoPending(false);
    setActiveTab('home');
  };

  const openEditProfile = () => {
    if (!member) return;
    setEditName(member.name || '');
    setEditEmail(realEmail(member.email));
    setEditPin('');
    setEditGender(
      member.gender === 'Male' || member.gender === 'Female' || member.gender === 'Other' ? member.gender : ''
    );
    setEditAddress(member.address || '');
    setEditPhotoFile(null);
    setEditPhotoPreview(realPhoto(member.photo));
    setEditErrors({});
    setIsEditingProfile(true);
  };

  const handleEditPhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const problem = photoError(file);
      if (problem) {
        setEditErrors((prev) => ({ ...prev, photo: problem }));
        return;
      }
      setIsCompressingPhoto(true);
      const compressed = await compressImage(file, { maxWidth: 400, maxHeight: 400, quality: 0.82 });
      setEditPhotoPreview(compressed.dataUrl);
      setEditPhotoFile(compressed.file);
      setEditErrors((prev) => ({ ...prev, photo: undefined }));
    } catch (err) {
      console.error('Profile photo compression failed:', err);
      setEditErrors((prev) => ({ ...prev, photo: 'We couldn’t use this photo. Please pick a JPG or PNG photo.' }));
    } finally {
      setIsCompressingPhoto(false);
      e.target.value = '';
    }
  };

  /** The profile form's problems, field by field (same rules as the server). */
  const checkEditFields = (only?: EditField): FieldErrors<EditField> => {
    const cleanEmail = editEmail.trim().toLowerCase();
    const savedEmail = realEmail(member?.email).toLowerCase();
    const keepNoEmail = !cleanEmail && !savedEmail;
    const emailChanging = !keepNoEmail && cleanEmail !== savedEmail;
    const all: FieldErrors<EditField> = {
      photo: editErrors.photo, // set when a photo was picked; cleared by a good one
      name: nameError(editName) || undefined,
      email: keepNoEmail ? undefined : emailError(cleanEmail) || undefined,
      currentPin: emailChanging ? (pinFormatError(editPin, 'PIN to change your email') || undefined) : undefined,
      address: addressError(editAddress, { min: 3 }) || undefined,
    };
    if (only) return { [only]: all[only] } as FieldErrors<EditField>;
    // a bad photo pick was not kept, so it does not stop saving the rest
    return { ...all, photo: undefined };
  };

  const blurEditField = (key: EditField, value: string) => () => {
    if (!value.trim() && !editErrors[key]) return;
    setEditErrors((prev) => ({ ...prev, ...checkEditFields(key) }));
  };
  const clearEditError = (key: EditField) => {
    if (editErrors[key]) setEditErrors((prev) => ({ ...prev, [key]: undefined }));
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || isSavingProfile || isCompressingPhoto) return; // the Save button is aria-disabled, so guard here

    const cleanName = editName.trim();
    const cleanEmail = editEmail.trim().toLowerCase();
    const cleanAddress = editAddress.trim();
    const savedEmail = realEmail(member?.email).toLowerCase();
    const keepNoEmail = !cleanEmail && !savedEmail; // phone-only members can save without adding one
    const emailChanging = !keepNoEmail && cleanEmail !== savedEmail;

    const found = checkEditFields();
    setEditErrors({ ...found, photo: editErrors.photo });
    if (focusFirstError(EDIT_FIELDS, found, editFieldId)) return;

    setIsSavingProfile(true);
    const requestToken = token;
    try {
      const formData = new FormData();
      formData.append('name', cleanName);
      if (!keepNoEmail) formData.append('email', cleanEmail);
      if (editGender) formData.append('gender', editGender);
      formData.append('address', cleanAddress);
      if (emailChanging) formData.append('currentPin', editPin);
      if (editPhotoFile) {
        formData.append('photo', editPhotoFile);
      }

      const res = await apiFetch(`${API_BASE_URL}/api/member/profile`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${requestToken}` },
        body: formData
      });
      const data = await res.json().catch(() => ({}));
      if (requestToken !== activeTokenRef.current) return;

      // A problem with one field (wrong PIN, email taken, …) is shown under that field
      const fieldProblem = serverFieldError(data, EDIT_FIELDS);
      if (fieldProblem && (res.status === 400 || res.status === 401 || res.status === 429)) {
        const fieldErrors = { [fieldProblem.field]: fieldProblem.message } as FieldErrors<EditField>;
        setEditErrors((prev) => ({ ...prev, ...fieldErrors }));
        focusFirstError(EDIT_FIELDS, fieldErrors, editFieldId);
        return;
      }
      if (res.status === 401) {
        onUnauthorized(requestToken);
        return;
      }
      if (!res.ok || data.status !== 'success' || !data.member) {
        toast.error(data.message || 'Failed to update profile');
        return;
      }

      setMember(data.member);
      setIsEditingProfile(false);
      setEditPhotoFile(null);
      if (data.photoPendingApproval) setPhotoPending(true);
      toast.success(data.photoPendingApproval ? 'Saved. Your new photo shows once the front desk approves it.' : 'Profile updated!');
    } catch (err) {
      console.error('Failed to update profile:', err);
      toast.error('Network error while saving profile. Please try again.');
    } finally {
      setIsSavingProfile(false);
    }
  };

  const goToTab = (t: MemberTab) => {
    setActiveTab(t);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  // This month's check-ins for the punch marks on the pass (undefined until loaded)
  // Only a successful load counts: a failed one must not show every day as missed
  const currentMonthRecords = monthlyCacheRef.current[currentMonthKey];
  const weekRecords = currentMonthRecords
    ? [...(weekPrevKey ? monthlyCacheRef.current[weekPrevKey] || [] : []), ...currentMonthRecords]
    : undefined;

  const handleLogout = (opts?: { expired?: boolean }) => {
    activeTokenRef.current = null; // drop any in-flight responses for the old member
    // Close the wall-QR scanner too (a 401 mid-scan used to leave it open on screen)
    stopScanner();
    clearMemberData();
    setToken(null);
    setMember(null);
    setPendingPin(null);
    setForcePin(false);
    setProfileError(false);
    setStartError(null);
    setShowChangePin(false);
    void logoutMember(); // clears the login cookie on the server (retried if offline)
    clearMemberDeviceData();
    if (opts?.expired) toast('Your session ended. Please sign in again.');
    else toast.success('Signed out');
  };
  logoutRef.current = handleLogout;

  const handlePinSaved = (newToken: string) => {
    if (!activeTokenRef.current) {
      // Signed out while the PIN was being saved: stay signed out (and clear the new cookie)
      void logoutMember();
      return;
    }
    skipProfileFetchRef.current = Boolean(member);
    activeTokenRef.current = newToken;
    setToken(newToken);
    setPendingPin(null);
    setForcePin(false);
    setShowChangePin(false);
    setMember((m) => (m ? { ...m, mustChangePin: false } : m));
  };
  const onPinBusy = (busy: boolean) => { pinSavingRef.current = busy; setPinSaving(busy); };

  // Change PIN box (SheetDialog handles Escape): focus goes back to its button, since the
  // PIN field's autoFocus means the dialog cannot see which button opened it
  useEffect(() => {
    if (!showChangePin) return;
    const opener = changePinButtonRef.current;
    return () => { opener?.focus(); };
  }, [showChangePin]);

  // Start in-app camera scanner for Gym Wall QR
  const startScanner = async () => {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      toast.error('Camera needs a secure (https) connection. Please open the app via https.');
      return;
    }
    if (scannerRef.current || startingRef.current) return; // already starting/running
    startingRef.current = true;
    const mySession = ++sessionRef.current;
    const isStale = () => mySession !== sessionRef.current;
    scanHandledRef.current = false;
    setIsScanning(true);
    setTimeout(async () => {
      try {
        if (isStale()) return; // cancelled before the camera was requested
        const { Html5Qrcode } = await import('html5-qrcode');
        if (isStale()) return;
        const scanner = new Html5Qrcode('member-qr-reader');
        scannerRef.current = scanner;

        await scanner.start(
          { facingMode: 'environment' },
          {
            fps: 10,
            qrbox: { width: 250, height: 250 },
            aspectRatio: 1.0
          },
          async (decodedText) => {
            // The decode callback fires on every frame; only punch once per scan
            if (scanHandledRef.current) return;
            scanHandledRef.current = true;
            await stopScanner();
            handlePunchWithQR(decodedText.trim());
          },
          () => {}
        );
        // Cancel / logout happened while the camera was still starting: release it
        if (isStale()) {
          try { if (scanner.isScanning) await scanner.stop(); scanner.clear(); } catch { /* ignore */ }
          if (scannerRef.current === scanner) scannerRef.current = null;
        }
      } catch (err) {
        if (isStale()) return;
        console.error('Camera start error:', err);
        toast.error('Could not access camera. Please allow camera permissions.');
        try { scannerRef.current?.clear(); } catch { /* not started */ }
        scannerRef.current = null;
        setIsScanning(false);
      } finally {
        startingRef.current = false;
      }
    }, 200);
  };

  const stopScanner = async () => {
    sessionRef.current += 1; // invalidates a start still in flight
    const scanner = scannerRef.current;
    scannerRef.current = null;
    setIsScanning(false);
    try {
      if (scanner) {
        if (scanner.isScanning) await scanner.stop();
        scanner.clear();
      }
    } catch (err) {
      console.error('Stop scanner error:', err);
    }
  };

  const handlePunchWithQR = async (qrSecret: string, authToken: string | null = token) => {
    if (!authToken) return;
    setIsPunching(true);

    try {
      // Where the phone is, when it can say (quick, never blocks): the gym may check it
      const where = await new Promise<Record<string, number>>((resolve) => {
        if (!navigator.geolocation) return resolve({});
        navigator.geolocation.getCurrentPosition(
          (p) => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy }),
          () => resolve({}),
          { enableHighAccuracy: true, timeout: 8000, maximumAge: 15000 }
        );
      });
      const res = await apiFetch(`${API_BASE_URL}/api/member/scan-checkin`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`
        },
        body: JSON.stringify({ qrSecret, ...where })
      });

      const data = await res.json();
      if (!res.ok) {
        toast.error(data.message || 'Check-in failed');
        return;
      }

      if (data.alreadyCheckedIn) {
        toast(data.message);
      } else {
        toast.success(data.message);
      }
      setShowPersonalQr(false);

      fetchProfile(authToken);
      refreshAfterCheckIn(authToken);
    } catch (err) {
      console.error('Punch error:', err);
      toast.error('Check-in network error');
    } finally {
      setIsPunching(false);
    }
  };

  /* ───────────────────────── pieces shared by the screens ───────────────────────── */

  /** Gym logo (or its initials in the gym's colour) and name, for the sign-in and error screens */
  const brandMark = (
    <div className="flex flex-col items-center text-center">
      {brand.logoUrl ? (
        <span className="grid h-14 w-14 place-items-center overflow-hidden rounded-[16px] border border-[rgb(var(--surface-200))] bg-white shadow-[var(--sh-sm)]">
          <FadeImg src={brand.logoUrl} alt="" className="h-11 w-11 object-contain" />
        </span>
      ) : (
        <span aria-hidden="true" className="grid h-14 w-14 place-items-center rounded-[16px] bg-brand-500 text-[18px] font-bold text-brand-contrast">{initials(brand.name)}</span>
      )}
      <p className="mt-3 text-[17px] font-semibold tracking-[-.01em] text-slate-900">{brand.name}</p>
    </div>
  );
  const quietButton = 'press inline-flex min-h-11 w-full items-center justify-center rounded-[10px] text-[14px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50';
  const centred = (children: React.ReactNode) => (
    <div className="m-shell flex flex-1 flex-col justify-center px-5 py-10 enter"><div className="mx-auto w-full max-w-[380px]">{children}</div></div>
  );

  /** The home screen's shape while the membership loads (never a bare spinner) */
  const homeSkeleton = (label: string) => (
    <div role="status" className="m-shell flex-1 px-4 pt-5">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="space-y-4">
        <div className="flex items-center justify-between">
          <div className="space-y-2"><div className="skeleton h-3.5 w-24" /><div className="skeleton h-6 w-36" /></div>
          <div className="skeleton h-11 w-11 !rounded-full" />
        </div>
        <div className="skeleton h-[212px] !rounded-[20px]" />
        <div className="flex gap-2.5"><div className="skeleton h-12 flex-1 !rounded-[12px]" /><div className="skeleton h-12 flex-1 !rounded-[12px]" /></div>
        <div className="m-card space-y-3">
          <div className="skeleton h-4 w-24" />
          <div className="grid grid-cols-7 gap-1.5">{Array.from({ length: 7 }, (_, i) => <div key={i} className="skeleton h-10 !rounded-[10px]" />)}</div>
        </div>
        <div className="m-card space-y-3"><div className="skeleton h-4 w-28" /><div className="skeleton h-10" /><div className="skeleton h-10" /></div>
      </div>
    </div>
  );

  const signOutButton = (
    <button type="button" onClick={() => handleLogout()} className={quietButton}>Sign out</button>
  );

  /* ───────────────────────── the signed-in app ───────────────────────── */

  const renderApp = (m: MemberProfile) => {
    const frozen = Boolean(m.isFrozen);
    const expired = m.subscriptionState === 'expired';
    const checkedIn = Boolean(m.stats?.checkedInToday);
    const canRenew = features.memberRenewal && !renewal?.pending && !(renewal?.frozen);
    const firstName = m.name.split(' ')[0] || m.name;
    // How the member checks in from this phone: the wall code (camera), or their own pass at the kiosk
    const canShowPass = features.checkinKiosk;
    const canScan = features.checkinQr;
    const busy = isPunching || isScanning;
    const openCheckIn = () => {
      if (busy) return;
      if (canShowPass) handleOpenPersonalQr();
      else void startScanner();
    };
    const recent = [...(m.renewals || [])].reverse();
    const allRecords = Object.values(monthlyCacheRef.current).flat();
    const lastVisit = allRecords.length ? [...allRecords].sort((a, b) => b.date.localeCompare(a.date))[0] : null;
    const habitTargets = computeBodyAnalytics({
      weightKg: latestMetrics?.weightKg,
      heightCm: m.heightCm,
      age: m.age,
      gender: m.gender,
      goal: m.fitnessGoal || 'maintain',
      monthlyDays: m.stats?.monthDays || 0,
    });
    const callDesk = brand.phone ? (
      <a href={telHref(brand.phone)} className="btn-secondary press min-h-11 px-4"><Phone size={16} aria-hidden="true" /> Call the front desk</a>
    ) : null;
    const statusChip = frozen ? <span className="chip chip-warn">On hold</span>
      : expired ? <span className="chip chip-bad">Ended</span>
      : m.subscriptionState === 'expiring' ? <span className="chip chip-warn">Ending soon</span>
      : <span className="chip chip-ok">Active</span>;

    return (
      <div className="m-shell flex flex-1 flex-col px-4 pb-[calc(6.5rem+env(safe-area-inset-bottom))] pt-4">
        {!isOnline && (
          <Note role="status" tone="mute" icon={<WifiOff size={18} aria-hidden="true" />} title="You’re offline" className="mb-4">
            This is your pass from when you were last online. Checking in needs the internet.
          </Note>
        )}

        {/* ================= HOME ================= */}
        <div className={activeTab === 'home' ? 'space-y-4 enter' : 'hidden'}>
          <header className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[13px] text-slate-500">{greeting()}</p>
              <h1 className="truncate text-[22px] font-bold leading-tight tracking-[-.02em] text-slate-900">{firstName}</h1>
            </div>
            <button type="button" onClick={() => goToTab('profile')} aria-label="Open your profile" className="press shrink-0 rounded-full">
              <Avatar name={m.name} photo={m.photo} size={44} />
            </button>
          </header>

          <LivePass
            name={m.name}
            planLabel={getPlanLabel(m.plan)}
            memberId={m.id}
            daysLeft={m.daysLeft}
            endDate={m.endDate}
            startDate={m.startDate}
            state={m.subscriptionState}
            isFrozen={m.isFrozen}
            frozenAt={m.frozenAt}
            gymName={brand.name}
            photoUrl={passPhoto}
            renewPrice={features.memberRenewal && !frozen ? renewal?.renewPrice ?? null : null}
          />

          {/* The two things people open the app for: get in, and keep the plan going */}
          {!frozen && (
            <div className="flex gap-2.5">
              {expired ? (
                canRenew && (
                  <button type="button" onClick={() => setRenewRequest((n) => n + 1)} className="btn-primary press min-h-12 flex-1 rounded-[12px] text-[15px]">Renew now</button>
                )
              ) : (
                <>
                  {checkedIn ? (
                    <p className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-[12px] bg-[rgb(var(--c-emerald-50))] px-3 text-[14.5px] font-semibold text-[rgb(var(--c-emerald-700))]">
                      <CheckCircle2 size={18} aria-hidden="true" />
                      Checked in at <span className="tabular-nums">{clockTime(m.stats?.todayCheckInTime)}</span>
                    </p>
                  ) : (canShowPass || canScan) && (
                    <button type="button" onClick={openCheckIn} aria-disabled={busy}
                      className="btn-primary press min-h-12 flex-1 rounded-[12px] text-[15px] aria-disabled:opacity-80">
                      {busy ? <><Spinner /> Checking you in…</> : <><QrCode size={18} aria-hidden="true" /> {canScan ? 'Check in' : 'Show my code'}</>}
                    </button>
                  )}
                  {canRenew && (
                    <button type="button" onClick={() => setRenewRequest((n) => n + 1)} className="btn-secondary press min-h-12 flex-1 rounded-[12px] text-[15px]">
                      {m.daysLeft <= 7 ? 'Renew now' : 'Renew plan'}
                    </button>
                  )}
                </>
              )}
            </div>
          )}

          {/* What needs doing, said once, with the next step */}
          {frozen ? (
            <Note tone="warn" icon={<PauseCircle size={18} aria-hidden="true" />} title="Your membership is on hold" action={callDesk}>
              <p>Paused{m.frozenAt ? ` since ${formatDateDMY(m.frozenAt)}` : ''}. The days you miss are added back when it restarts. Ask the front desk to restart it.</p>
              {m.freezeReason && <p className="mt-1 text-[13px] text-slate-500">Reason: {m.freezeReason}</p>}
            </Note>
          ) : expired ? (
            <Note tone="bad" icon={<AlertCircle size={18} aria-hidden="true" />} title="Your membership has ended" action={!features.memberRenewal ? callDesk : null}>
              <p>{features.memberRenewal
                ? `Renew to keep coming in${renewal?.cheapest ? `. Plans from ${inr(renewal.cheapest)}` : ''}. Your visits and progress stay saved.`
                : 'Please renew at the front desk.'}</p>
            </Note>
          ) : m.daysLeft <= 7 ? (
            <Note tone="warn" icon={<Clock3 size={18} aria-hidden="true" />}
              title={m.daysLeft <= 0 ? 'Your plan ends today' : `Your plan ends in ${m.daysLeft} ${m.daysLeft === 1 ? 'day' : 'days'}`}>
              <p>{features.memberRenewal
                ? renewal?.pending ? 'Your renewal is waiting below.' : `Renew now so your visits carry on${renewal?.cheapest ? `. Plans from ${inr(renewal.cheapest)}${renewal.offer ? ', with an offer on' : ''}` : ''}.`
                : 'Please renew at the front desk.'}</p>
            </Note>
          ) : null}

          {m.paymentStatus !== 'confirmed' && !renewal?.pending && (
            <Note tone="info" icon={<CreditCard size={18} aria-hidden="true" />} title="Payment being confirmed">
              <p>The gym is checking your last payment. If you haven’t paid yet, pay at the front desk.</p>
            </Note>
          )}

          {/* A waiting renewal (and the plan sheet the Renew button opens) */}
          {token && features.memberRenewal && (
            <MemberRenewalCard
              token={token}
              daysLeft={m.daysLeft}
              onUnauthorized={onUnauthorized}
              onSubmitted={() => fetchProfile(token)}
              openRequest={renewRequest}
              onSummary={setRenewal}
            />
          )}

          {canRenew && !expired && renewal?.offer && (
            <section aria-labelledby="offer-h" className="m-card flex items-center gap-3">
              <span className="m-ico is-brand"><Tag size={18} aria-hidden="true" /></span>
              <div className="min-w-0 flex-1">
                <h2 id="offer-h" className="text-[15px] font-semibold text-slate-900">{renewal.offer.name}</h2>
                <p className="text-[13px] text-slate-500">Save {inr(renewal.offer.saving)} on the {renewal.offer.label} plan</p>
              </div>
              <button type="button" onClick={() => setRenewRequest((n) => n + 1)} className="btn-outline press min-h-11 shrink-0 px-3.5">See plans</button>
            </section>
          )}

          <VisitPunches
            records={weekRecords}
            monthDays={m.stats?.monthDays || 0}
            checkedInToday={checkedIn}
            onOpen={() => goToTab('attendance')}
          />

          {/* Phone fingerprint check-in (passkey, optional gym GPS) */}
          {token && features.checkinFingerprint && !frozen && !expired && (
            <MemberFingerprintCard
              token={token}
              checkedInToday={checkedIn}
              onUnauthorized={onUnauthorized}
              onCheckedIn={(checkInTime, alreadyCheckedIn) => {
                setMember((prev) => {
                  if (!prev) return prev;
                  return {
                    ...prev,
                    stats: {
                      ...prev.stats,
                      checkedInToday: true,
                      todayCheckInTime: checkInTime,
                      monthDays: (prev.stats?.monthDays || 0) + (alreadyCheckedIn ? 0 : 1),
                      totalDays: (prev.stats?.totalDays || 0) + (alreadyCheckedIn ? 0 : 1),
                    },
                  };
                });
                refreshAfterCheckIn(token);
              }}
            />
          )}

          {recent.length > 0 && (
            <section aria-labelledby="payments-h" className="m-card">
              <div className="m-head">
                <h2 id="payments-h">Payments</h2>
                <button type="button" onClick={() => goToTab('profile')} className="m-link">All payments</button>
              </div>
              <ul aria-label="Recent payments" className="m-rows mt-2">
                {recent.slice(0, 3).map((r, i) => (
                  <li key={`${r.renewedAt}-${i}`} className="flex items-center gap-3 py-2.5">
                    <span className="m-ico"><Receipt size={17} aria-hidden="true" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] font-medium text-slate-900">{getPlanLabel(r.plan)} plan</span>
                      <span className="block text-[12.5px] tabular-nums text-slate-500">{formatDateDMY(r.renewedAt || r.startDate)} · {methodWord(r.paymentMethod)}</span>
                    </span>
                    <b className="font-numeral shrink-0 text-[15px] text-slate-900">{inr(r.newAmount)}</b>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Daily habits (water and protein) */}
          <MemberHabitsCard
            waterTarget={habitTargets.waterGlasses}
            proteinGrams={latestMetrics?.weightKg ? habitTargets.proteinGrams : undefined}
          />
        </div>

        {/* ================= FITNESS (PLANS & PROGRESS) ================= */}
        <div className={activeTab === 'fitness' ? 'space-y-4 enter' : 'hidden'}>
          <h1 className="text-[24px] font-bold tracking-[-.02em] text-slate-900">Fitness</h1>
          {/* BMI, Body Composition Suite & AI Coach */}
          {token && (
            <MemberBodyAnalyzerCard
              token={token}
              heightCm={m.heightCm}
              age={m.age}
              gender={m.gender}
              fitnessGoal={m.fitnessGoal || 'maintain'}
              monthlyDays={m.stats?.monthDays || 0}
              latestMetrics={latestMetrics}
              onUnauthorized={onUnauthorized}
              showCoach={features.aiCoach}
              onProfileUpdated={(patch) => {
                setMember((prev) => (prev ? { ...prev, ...patch } : prev));
              }}
            />
          )}

          {/* AI Meal & Protein Scanner */}
          {token && features.aiCoach && (
            <MemberMealScannerCard token={token} proteinTargetGrams={habitTargets.proteinGrams} onUnauthorized={onUnauthorized} />
          )}

          {/* Diet & Workout plan assigned by the gym */}
          {token && features.plans && <MemberPlansCard token={token} onUnauthorized={onUnauthorized} />}

          {/* Body Measurements & Fitness Progress Log */}
          {token && (
            <MemberMeasurementsCard
              token={token}
              onUnauthorized={onUnauthorized}
              onMetricsUpdated={setLatestMetrics}
            />
          )}
        </div>

        {/* ================= VISITS ================= */}
        <div className={activeTab === 'attendance' ? 'enter' : 'hidden'}>
          <VisitsTab
            month={calendarMonth}
            onMonth={setCalendarMonth}
            records={monthlyAttendance}
            loading={isLoadingCalendar}
            totalDays={m.stats?.totalDays || 0}
            currentMonthRecords={currentMonthRecords}
            error={calendarError}
            onRetry={() => { if (token) fetchMonthlyAttendance(token, calendarMonth, true); }}
          />
        </div>

        {/* ================= ME ================= */}
        <div className={activeTab === 'profile' ? 'space-y-4 enter' : 'hidden'}>
          <section className="m-card flex items-center gap-3.5" aria-label="You">
            {realPhoto(m.photo) ? (
              <button type="button" onClick={() => setIsPhotoZoomed(true)} aria-label="See your photo larger" className="press shrink-0 rounded-full">
                <Avatar name={m.name} photo={m.photo} size={56} />
              </button>
            ) : (
              <Avatar name={m.name} size={56} className="shrink-0" />
            )}
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-[17px] font-bold tracking-[-.015em] text-slate-900">{m.name}</h2>
              <p className="mt-1 flex flex-wrap items-center gap-2 text-[13.5px] text-slate-500">
                {statusChip}
                <span>{getPlanLabel(m.plan)}</span>
              </p>
            </div>
            <button type="button" onClick={openEditProfile} className="btn-outline press min-h-11 shrink-0 px-3.5">Edit details</button>
          </section>

          {photoPending && (
            <Note role="status" tone="info" icon={<ImageUp size={18} aria-hidden="true" />} title="New photo waiting for approval">
              <p>The front desk checks new photos. Until then they see your old one at check-in.</p>
            </Note>
          )}

          <section aria-labelledby="membership-h" className="m-card m-card-flush">
            <h2 id="membership-h" className="m-title px-4 pb-1 pt-4">Your membership</h2>
            <dl className="m-rows text-[14px]">
              {([
                ['Plan', getPlanLabel(m.plan)],
                ['Started', formatDateDMY(m.startDate)],
                [expired ? 'Ended' : 'Ends', formatDateDMY(m.endDate)],
                ['Payment', <>
                  <span className="capitalize">{m.paymentMethod || 'cash'}</span>
                  {' · '}
                  {m.paymentStatus === 'confirmed' ? 'paid' : <span className="font-medium text-amber-600">being checked</span>}
                </>],
                ['Mobile number', <span className="tabular-nums">{m.phone || '—'}</span>],
                ['Email', realEmail(m.email) || '—'],
                ['Gender', m.gender || '—'],
                ['Address', m.address || '—'],
              ] as Array<[string, React.ReactNode]>).map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4 px-4 py-3">
                  <dt className="shrink-0 text-slate-500">{k}</dt>
                  <dd className="min-w-0 break-words text-right font-medium text-slate-900">{v}</dd>
                </div>
              ))}
            </dl>
            <p className="border-t border-[rgb(var(--surface-200))] bg-[rgb(var(--surface-50))] px-4 py-3 text-[12.5px] text-slate-500">Your mobile number and plan can only be changed at the front desk.</p>
          </section>

          {m.renewals && m.renewals.length > 0 && (
            <section aria-labelledby="renewals-h" className="m-card m-card-flush">
              <h2 id="renewals-h" className="m-title px-4 pb-1 pt-4">Renewal history</h2>
              <ul aria-label="Renewal history" className="m-rows">
                {recent.map((r, idx) => (
                  <li key={`${r.renewedAt}-${idx}`} className="flex items-center justify-between gap-4 px-4 py-3">
                    <div className="min-w-0">
                      <p className="text-[14px] font-medium text-slate-900">{getPlanLabel(r.plan)}</p>
                      <p className="text-[12.5px] tabular-nums text-slate-500">{formatDateDMY(r.startDate)} – {formatDateDMY(r.endDate)} · {methodWord(r.paymentMethod)}</p>
                    </div>
                    <p className="font-numeral shrink-0 text-[15px] text-slate-900">₹{(r.newAmount || 0).toLocaleString('en-IN')}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Store credit and orders */}
          {token && features.store && <MemberStoreCard token={token} onUnauthorized={onUnauthorized} />}

          <section aria-labelledby="door-h" className="m-card m-card-flush">
            <h2 id="door-h" className="m-title px-4 pb-1 pt-4">Check-in and PIN</h2>
            <dl className="m-rows">
              {features.checkinKiosk && <>
                <div className="m-row">
                  <span className="m-ico"><KeyRound size={18} aria-hidden="true" /></span>
                  <div className="min-w-0 flex-1">
                    <dt className="text-[14px] font-medium text-slate-900">Kiosk code</dt>
                    <dd className="text-[12.5px] text-slate-500">Type it at the entrance kiosk. It isn’t your app PIN.</dd>
                  </div>
                  <dd className="font-numeral text-[19px] tracking-[.16em] text-slate-900">{m.phone ? m.phone.slice(-4) : '••••'}</dd>
                </div>
                <div className="m-row">
                  <span className="m-ico"><QrCode size={18} aria-hidden="true" /></span>
                  <div className="min-w-0 flex-1">
                    <dt className="text-[14px] font-medium text-slate-900">My QR code</dt>
                    <dd className="text-[12.5px] text-slate-500">Show it to the entrance camera.</dd>
                  </div>
                  <dd><button type="button" onClick={handleOpenPersonalQr} className="btn-outline press min-h-11 px-4">Show</button></dd>
                </div>
              </>}
              <div className="m-row">
                <span className="m-ico"><Fingerprint size={18} aria-hidden="true" /></span>
                <div className="min-w-0 flex-1">
                  <dt className="text-[14px] font-medium text-slate-900">App PIN</dt>
                  <dd className="text-[12.5px] text-slate-500">Your private six digits for this app.</dd>
                </div>
                <dd><button ref={changePinButtonRef} type="button" onClick={() => setShowChangePin(true)} className="btn-outline press min-h-11 px-4">Change</button></dd>
              </div>
            </dl>
          </section>
          {showChangePin && (
            <SheetDialog title="Change your PIN" subtitle="Other phones signed in to your account will be signed out." onRequestClose={() => { if (!pinSavingRef.current) setShowChangePin(false); }}>
              <ChoosePinForm
                token={token as string}
                phone={m.phone}
                onCancel={() => setShowChangePin(false)}
                onBusyChange={onPinBusy}
                onSaved={(newToken) => {
                  handlePinSaved(newToken);
                  toast.success('Your new PIN is saved. Other phones are signed out.');
                }}
              />
            </SheetDialog>
          )}

          {/* Refer a friend (WhatsApp share) */}
          <MemberReferCard memberName={m.name} />

          <button type="button" onClick={() => handleLogout()} className="btn-outline press min-h-12 w-full text-[rgb(var(--c-rose-600))]">
            <LogOut size={17} aria-hidden="true" /> Sign out
          </button>
          {brand.phone && (
            <p className="pb-2 text-center text-[12.5px] text-slate-500">
              Need help? <a href={telHref(brand.phone)} className="font-semibold text-brand-700">Call {brand.name}</a>
            </p>
          )}
        </div>

        {/* Bottom tab bar */}
        <MemberDock
          tab={activeTab}
          onTab={goToTab}
          attention={expired ? 'late' : m.daysLeft <= 7 || m.paymentStatus !== 'confirmed' ? 'soon' : null}
        />

        {/* ================= CHECK-IN SCREEN ================= */}
        {showPersonalQr && (() => {
          const refreshIn = qrMeta?.refreshIn ?? QR_DEFAULT.refreshIn;
          const elapsed = qrMeta ? Math.max(0, qrNow - qrMeta.at) : 0;
          const secs = Math.max(0, Math.ceil(refreshIn - elapsed / 1000));
          const stale = Boolean(qrMeta && elapsed > qrMeta.expiresIn * 1000);
          const R = 8;
          const C = 2 * Math.PI * R;
          const blocked = frozen || expired;
          return (
            <SheetDialog title="Check in" subtitle={blocked ? undefined : 'Hold this up to the kiosk camera, or let the front desk scan it.'}
              onRequestClose={() => setShowPersonalQr(false)}
              footer={<button type="button" onClick={() => setShowPersonalQr(false)} className="btn-outline press min-h-11 w-full">Done</button>}>
              <div className="space-y-4">
                {frozen ? (
                  <Note tone="warn" icon={<PauseCircle size={18} aria-hidden="true" />} title="Your membership is on hold" action={callDesk}>
                    <p>The pass works again once the front desk restarts your membership.</p>
                  </Note>
                ) : expired ? (
                  <Note tone="bad" icon={<AlertCircle size={18} aria-hidden="true" />} title="Your membership has ended"
                    action={canRenew ? <button type="button" onClick={() => { setShowPersonalQr(false); setRenewRequest((n) => n + 1); }} className="btn-primary press min-h-11 px-4">See plans</button> : callDesk}>
                    <p>{renewal?.pending ? 'Your renewal is waiting for payment. The pass works once the gym switches it on.' : 'Renew to use your pass again.'}</p>
                  </Note>
                ) : null}

                {photoPending && !blocked && (
                  <Note tone="info" icon={<ImageUp size={18} aria-hidden="true" />} title="Your new photo is waiting for approval">
                    <p>Until the front desk approves it, they see your old photo when you check in.</p>
                  </Note>
                )}

                {!blocked && canShowPass && (
                  <div className="pt-1 text-center">
                    <div className={`m-qr ${stale ? 'is-stale' : ''}`}>
                      {isLoadingQr && !personalQrUrl ? (
                        <div role="status" className="skeleton h-full w-full !rounded-[10px]"><span className="sr-only">Making your QR code…</span></div>
                      ) : personalQrUrl ? (
                        <img src={personalQrUrl} alt={`QR code for ${m.name}`} />
                      ) : (
                        <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 px-4">
                          <AlertTriangle size={22} className="text-amber-600" aria-hidden="true" />
                          <p className="text-[14px] text-slate-700">Couldn’t make your QR code.</p>
                          <button type="button" onClick={() => token && fetchPersonalQr(token)} className="btn-outline press min-h-11 px-4"><RotateCw size={15} aria-hidden="true" /> Try again</button>
                        </div>
                      )}
                      {stale && personalQrUrl && (
                        <div className="absolute inset-0 grid place-items-center">
                          <button type="button" onClick={() => token && fetchPersonalQr(token)} className="btn-primary press min-h-11 px-4"><RotateCw size={15} aria-hidden="true" /> Get a new code</button>
                        </div>
                      )}
                    </div>
                    <p className="mt-3 text-[15px] font-semibold text-slate-900">{m.name}</p>
                    <p className="text-[12.5px] tabular-nums text-slate-500">No. {m.id.slice(-6).toUpperCase()} · {getPlanLabel(m.plan)}</p>
                    {personalQrUrl && qrMeta && !stale && (
                      <p className="mt-3 inline-flex items-center gap-2 text-[13px] tabular-nums text-slate-500" aria-live="off">
                        <svg className="m-ring h-[18px] w-[18px]" viewBox="0 0 20 20" aria-hidden="true">
                          <circle cx="10" cy="10" r={R} stroke="rgb(var(--surface-200))" />
                          <circle className="m-ring-arc" cx="10" cy="10" r={R} stroke="rgb(var(--ink))" strokeLinecap="round"
                            strokeDasharray={C} strokeDashoffset={C * (1 - secs / refreshIn)} transform="rotate(-90 10 10)" />
                        </svg>
                        New code in {secs}s
                      </p>
                    )}
                    {m.phone && (
                      <p className="mt-2 text-[13px] text-slate-500">
                        Or type <b className="font-numeral tracking-[.12em] text-slate-900">{m.phone.slice(-4)}</b> at the kiosk
                      </p>
                    )}
                  </div>
                )}

                {!blocked && canScan && (
                  <button type="button" onClick={() => { if (!busy) void startScanner(); }} aria-disabled={busy}
                    className={`${canShowPass ? 'btn-outline' : 'btn-primary'} press min-h-12 w-full aria-disabled:opacity-70`}>
                    {busy ? <><Spinner /> Checking you in…</> : <><ScanLine size={18} aria-hidden="true" /> Scan the gym’s code instead</>}
                  </button>
                )}

                {checkedIn ? (
                  <Note role="status" tone="ok" icon={<CheckCircle2 size={18} aria-hidden="true" />} title="You’re in for today">
                    <p>Checked in today at {clockTime(m.stats?.todayCheckInTime)}. Have a good session.</p>
                  </Note>
                ) : lastVisit ? (
                  <p className="flex items-center justify-center gap-2 text-[13px] text-slate-500">
                    <CheckCircle2 size={15} className="text-emerald-600" aria-hidden="true" />
                    Last visit {visitDay(lastVisit.date)} at {clockTime(lastVisit.checkInTime)}
                  </p>
                ) : null}
              </div>
            </SheetDialog>
          );
        })()}
      </div>
    );
  };

  return (
    <div className="m-app m-frame flex min-h-screen flex-col">
      <MemberInstallBanner hasBottomNav={Boolean(token && member)} />
      {restoring ? (
        homeSkeleton('Signing you in…')
      ) : startError ? (
        centred(<>
          {brandMark}
          <Note role="alert" tone={startError === 'offline' ? 'mute' : 'bad'} className="mt-8"
            icon={startError === 'offline' ? <WifiOff size={18} aria-hidden="true" /> : <AlertCircle size={18} aria-hidden="true" />}
            title={<h1 className="text-[16px] font-semibold">{startError === 'offline' ? 'You’re offline' : 'The gym’s server isn’t answering'}</h1>}>
            <p>{startError === 'offline' ? 'Check your internet, then try again.' : 'Give it a moment, then try again.'}</p>
          </Note>
          <button type="button" onClick={() => void runRestore()} className="btn-primary press mt-5 min-h-12 w-full"><RotateCw size={16} aria-hidden="true" /> Retry</button>
          <div className="mt-2">{signOutButton}</div>
        </>)
      ) : !token ? (
        centred(<>
          {brandMark}
          <p className="mt-1 text-center text-[14px] text-slate-500">{authView === 'forgot' ? 'Set a new PIN with a code from your email' : 'Sign in to your membership'}</p>
          <div className="m-card mt-6 !p-5">
            {authView === 'forgot' ? (
              <ForgotPinFlow
                initialPhone={loginPhone}
                onCancel={() => setAuthView('login')}
                onDone={(phone, pin) => {
                  setAuthView('login');
                  setLoginPhone(phone);
                  toast.success('PIN saved. Signing you in…');
                  void signIn(phone, pin);
                }}
              />
            ) : (
            <form onSubmit={handleLogin} className="space-y-5" noValidate>
              <div>
                <label htmlFor="member-login-phone" className="mb-1.5 block text-[13.5px] font-semibold text-slate-800">Mobile number</label>
                <input
                  id="member-login-phone"
                  autoComplete="tel"
                  type="tel"
                  inputMode="tel"
                  maxLength={LIMITS.phoneInput}
                  value={loginPhone}
                  // "+91 98765 43210" / "098765 43210" are fine: cleaned to 10 digits when you leave the field
                  onChange={(e) => {
                    setLoginPhone(typePhone(e.target.value));
                    setLoginError('');
                    if (loginFieldErrors.phone) setLoginFieldErrors((prev) => ({ ...prev, phone: undefined }));
                  }}
                  onBlur={() => {
                    const clean = normalizePhone(loginPhone);
                    if (/^\d{10}$/.test(clean)) setLoginPhone(clean);
                    if (loginPhone.trim()) setLoginFieldErrors((prev) => ({ ...prev, phone: phoneError(clean) || undefined }));
                  }}
                  placeholder="10-digit mobile number"
                  aria-invalid={loginFieldErrors.phone ? true : undefined}
                  aria-describedby={loginFieldErrors.phone ? 'member-login-phone-error' : undefined}
                  className="input-field min-h-12 text-[16px] tabular-nums"
                  required
                />
                {loginFieldErrors.phone && <p id="member-login-phone-error" className="mt-1.5 text-[13px] text-oxblood">{loginFieldErrors.phone}</p>}
              </div>
              <div>
                <label htmlFor="member-login-pin" className="mb-1.5 block text-[13.5px] font-semibold text-slate-800">Login PIN</label>
                <PinBoxes
                  id="member-login-pin"
                  autoComplete="current-password"
                  length={LIMITS.pin}
                  value={loginPin}
                  onValue={(v) => {
                    setLoginPin(v);
                    setLoginError('');
                    if (loginFieldErrors.pin) setLoginFieldErrors((prev) => ({ ...prev, pin: undefined }));
                  }}
                  onBlur={() => { if (loginPin) setLoginFieldErrors((prev) => ({ ...prev, pin: pinFormatError(loginPin) || undefined })); }}
                  invalid={Boolean(loginFieldErrors.pin)}
                  aria-describedby={loginFieldErrors.pin ? 'member-login-pin-error' : loginError ? 'member-login-error' : undefined}
                  required
                />
                {loginFieldErrors.pin && <p id="member-login-pin-error" className="mt-1.5 text-[13px] text-oxblood">{loginFieldErrors.pin}</p>}
              </div>
              {loginError && (
                <p id="member-login-error" role="alert" className="rounded-[10px] bg-[rgb(var(--c-rose-50))] px-3 py-2.5 text-[14px] text-[rgb(var(--c-rose-700))]">{loginError}</p>
              )}
              <button type="submit" aria-disabled={isLoggingIn} className="btn-primary press min-h-12 w-full text-[15px] aria-disabled:opacity-80">
                {isLoggingIn ? <><Spinner /> Signing in…</> : 'Sign in'}
              </button>
              <button type="button" onClick={() => setAuthView('forgot')} className={`${quietButton} !font-semibold !text-brand-700`}>
                First time here, or forgot your PIN?
              </button>
            </form>
            )}
          </div>
          {brand.phone && (
            <p className="mt-5 text-center text-[13px] text-slate-500">
              Trouble signing in? <a href={telHref(brand.phone)} className="font-semibold text-slate-800 underline-offset-4 hover:underline">Call the front desk</a>
            </p>
          )}
        </>)
      ) : pendingPin !== null || forcePin ? (
        centred(<>
          {brandMark}
          <div className="m-card mt-6 !p-5">
            <h1 className="text-[20px] font-bold tracking-[-.015em] text-slate-900">Choose your own PIN</h1>
            <p className="mb-5 mt-1 text-[14px] text-slate-600">
              Hi {member?.name?.split(' ')[0] || 'there'}. The PIN from reception was for your first sign-in only.
              {pendingPin === null && ' Enter it once more, then choose your own.'}
            </p>
            <ChoosePinForm
              token={token}
              phone={member?.phone}
              currentPin={pendingPin ?? undefined}
              onBusyChange={onPinBusy}
              onSaved={(newToken) => {
                handlePinSaved(newToken);
                toast.success('Your PIN is saved');
              }}
            />
          </div>
          <button type="button" disabled={pinSaving} onClick={() => handleLogout()} className={`${quietButton} mt-2`}>Sign out</button>
        </>)
      ) : !member ? (
        profileError ? (
          centred(<>
            {brandMark}
            <Note role="alert" tone="bad" className="mt-8" icon={<AlertCircle size={18} aria-hidden="true" />}
              title={<h1 className="text-[16px] font-semibold">Couldn’t load your membership</h1>}>
              <p>Check your internet, then try again.</p>
            </Note>
            <button type="button" onClick={() => { setProfileError(false); fetchProfile(token); }} className="btn-primary press mt-5 min-h-12 w-full"><RotateCw size={16} aria-hidden="true" /> Retry</button>
            <div className="mt-2">{signOutButton}</div>
          </>)
        ) : (
          homeSkeleton('Loading your membership…')
        )
      ) : (
        renderApp(member)
      )}

      {/* Photo, larger */}
      {isPhotoZoomed && member?.photo && (
        <SheetDialog title="Your photo" onRequestClose={() => setIsPhotoZoomed(false)}>
          <img src={member.photo} alt={member.name} className="mx-auto max-h-[70dvh] w-auto max-w-full rounded-[14px] object-contain" />
        </SheetDialog>
      )}

      {/* Edit details (phone and plan stay with the front desk) */}
      {isEditingProfile && member && (
        <SheetDialog
          title="Edit your details"
          onRequestClose={() => { if (!isSavingProfile) setIsEditingProfile(false); }}
          footer={
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => { if (!isSavingProfile) setIsEditingProfile(false); }} aria-disabled={isSavingProfile} className="btn-outline press min-h-11 px-4 aria-disabled:opacity-60">Cancel</button>
              <button type="submit" form="member-edit-form" aria-disabled={isSavingProfile || isCompressingPhoto} className="btn-primary press min-h-11 px-5 aria-disabled:opacity-70">
                {isSavingProfile ? <><Spinner /> Saving…</> : 'Save'}
              </button>
            </div>
          }
        >
          <form id="member-edit-form" onSubmit={handleSaveProfile} noValidate className="m-app space-y-5">
            <div className="flex items-center gap-4">
              <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-full bg-brand-500/10">
                {editPhotoPreview ? (
                  <img src={editPhotoPreview} alt="" className="h-full w-full object-cover" />
                ) : (
                  <span aria-hidden="true" className="flex h-full w-full items-center justify-center text-[22px] font-bold text-brand-700">{initials(editName || member.name)}</span>
                )}
                {isCompressingPhoto && <span className="absolute inset-0 flex items-center justify-center bg-black/45 text-white"><Spinner /></span>}
              </div>
              <button type="button" onClick={() => { if (!isSavingProfile && !isCompressingPhoto) photoInputRef.current?.click(); }} aria-disabled={isSavingProfile || isCompressingPhoto}
                className="btn-outline press min-h-11 px-4 aria-disabled:opacity-60">
                <Camera size={16} aria-hidden="true" /> {isCompressingPhoto ? 'Preparing photo…' : editPhotoPreview ? 'Change photo' : 'Add a photo'}
              </button>
              <input ref={photoInputRef} type="file" accept={PHOTO_ACCEPT} onChange={handleEditPhotoSelect} className="hidden" tabIndex={-1} aria-hidden="true" />
            </div>
            {editErrors.photo && <p id="member-edit-photo-error" role="alert" className="-mt-2 text-[13px] text-oxblood">{editErrors.photo}</p>}

            <div>
              <label htmlFor="member-edit-name" className="mb-1.5 block text-[13.5px] font-semibold text-slate-800">Name<span aria-hidden="true" className="text-oxblood"> *</span></label>
              <input id="member-edit-name" type="text" autoComplete="name" autoCapitalize="words" required maxLength={LIMITS.name} value={editName}
                onChange={(e) => { setEditName(e.target.value); clearEditError('name'); }} onBlur={blurEditField('name', editName)} readOnly={isSavingProfile}
                aria-invalid={editErrors.name ? true : undefined} aria-describedby={editErrors.name ? 'member-edit-name-error' : undefined} className="input-field min-h-12" />
              {editErrors.name && <p id="member-edit-name-error" className="mt-1 text-[13px] text-oxblood">{editErrors.name}</p>}
            </div>
            <div>
              <label htmlFor="member-edit-email" className="mb-1.5 block text-[13.5px] font-semibold text-slate-800">Email{realEmail(member.email) && <span aria-hidden="true" className="text-oxblood"> *</span>}</label>
              <input id="member-edit-email" type="email" autoComplete="email" inputMode="email" autoCapitalize="none" spellCheck={false} required={Boolean(realEmail(member.email))} maxLength={LIMITS.email} value={editEmail}
                onChange={(e) => { setEditEmail(e.target.value); clearEditError('email'); }} onBlur={blurEditField('email', editEmail)} readOnly={isSavingProfile}
                aria-invalid={editErrors.email ? true : undefined} aria-describedby={editErrors.email ? 'member-edit-email-error' : undefined} className="input-field min-h-12" />
              {editErrors.email && <p id="member-edit-email-error" className="mt-1 text-[13px] text-oxblood">{editErrors.email}</p>}
            </div>
            {editEmail.trim() !== '' && editEmail.trim().toLowerCase() !== realEmail(member.email).toLowerCase() && (
              <div>
                <label htmlFor="member-edit-pin" className="mb-1.5 block text-[13.5px] font-semibold text-slate-800">Your app PIN</label>
                <input id="member-edit-pin" type="password" inputMode="numeric" pattern="[0-9]*" autoComplete="current-password" required maxLength={LIMITS.pin} value={editPin}
                  onChange={(e) => { setEditPin(e.target.value.replace(/\D/g, '').slice(0, LIMITS.pin)); clearEditError('currentPin'); }}
                  onBlur={blurEditField('currentPin', editPin)} readOnly={isSavingProfile}
                  aria-invalid={editErrors.currentPin ? true : undefined}
                  aria-describedby={editErrors.currentPin ? 'member-edit-pin-error member-edit-pin-hint' : 'member-edit-pin-hint'} className="input-field min-h-12 tracking-[.3em]" />
                <p id="member-edit-pin-hint" className="mt-1 text-[12.5px] text-slate-500">Needed to change your email.</p>
                {editErrors.currentPin && <p id="member-edit-pin-error" className="mt-1 text-[13px] text-oxblood">{editErrors.currentPin}</p>}
              </div>
            )}
            <fieldset>
              <legend className="mb-1.5 text-[13.5px] font-semibold text-slate-800">Gender</legend>
              <div className="flex gap-2">
                {(['Male', 'Female', 'Other'] as const).map((option, oi) => (
                  <label key={option} className={`m-choice ${editGender === option ? 'is-on' : ''}`}>
                    <input id={oi === 0 ? 'member-edit-gender-first' : undefined} type="radio" name="member-edit-gender" value={option} checked={editGender === option} onChange={() => setEditGender(option)} disabled={isSavingProfile} className="sr-only" />
                    {option}
                  </label>
                ))}
              </div>
            </fieldset>
            <div>
              <label htmlFor="member-edit-address" className="mb-1.5 block text-[13.5px] font-semibold text-slate-800">Address<span aria-hidden="true" className="text-oxblood"> *</span></label>
              <textarea id="member-edit-address" rows={2} autoComplete="street-address" required maxLength={LIMITS.address} value={editAddress}
                onChange={(e) => { setEditAddress(e.target.value); clearEditError('address'); }} onBlur={blurEditField('address', editAddress)} readOnly={isSavingProfile}
                aria-invalid={editErrors.address ? true : undefined} aria-describedby={editErrors.address ? 'member-edit-address-error' : undefined} className="input-field resize-none py-2.5" />
              {editErrors.address && <p id="member-edit-address-error" className="mt-1 text-[13px] text-oxblood">{editErrors.address}</p>}
            </div>
            <p className="text-[12.5px] text-slate-500">Mobile number <span className="tabular-nums text-slate-700">{member.phone}</span> and your plan are changed at the front desk.</p>
          </form>
        </SheetDialog>
      )}

      {/* Wall-code scanner */}
      {isScanning && (
        <SheetDialog title="Scan the check-in code" subtitle="Point your camera at the live code on the gym’s check-in screen." onRequestClose={() => void stopScanner()}
          footer={<button type="button" onClick={() => void stopScanner()} className="btn-outline press min-h-11 w-full">Cancel</button>}>
          <div className="flex min-h-[260px] items-center justify-center overflow-hidden rounded-[14px] border border-[rgb(var(--surface-200))] bg-[rgb(var(--surface-900))]">
            <div id="member-qr-reader" className="w-full" />
          </div>
        </SheetDialog>
      )}
    </div>
  );
};

export default MemberPortal;
