import { useSEO } from '../hooks/useSEO';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import type { Html5Qrcode } from 'html5-qrcode'; // loaded on demand in startScanner
import { Camera, LogOut } from 'lucide-react';
import toast from 'react-hot-toast';
import { API_BASE_URL } from '../config/urls';
import { formatDateDMY, getPlanLabel, istParts, realEmail } from '../utils/helpers';
import { compressImage } from '../utils/imageCompressor';
import MemberInstallBanner from './MemberInstallBanner';
import MemberPlansCard, { MEMBER_PLANS_CACHE_KEY } from './MemberPlansCard';
import MemberRenewalCard from './MemberRenewalCard';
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
import LivePass from './member/LivePass';
import VisitPunches from './member/VisitPunches';
import VisitsTab from './member/VisitsTab';
import MemberDock, { type MemberTab } from './member/MemberDock';
import SheetDialog from './Admin/SheetDialog';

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

const MemberPortal: React.FC = () => {
  const brand = useBrand();
  const features = useFeatures();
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

  useEffect(() => {
    clearLegacyMemberStorage();
    if (hasMemberSession()) void runRestore();
    else void flushPendingLogout();
  }, [runRestore]);

  // Login inputs
  const [loginPhone, setLoginPhone] = useState('');
  const [loginPin, setLoginPin] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  // Stays under the form until they type again: a pop-up alone is gone before it is read
  const [loginError, setLoginError] = useState('');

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
  const [editGender, setEditGender] = useState<'Male' | 'Female' | 'Other'>('Male');
  const [editAddress, setEditAddress] = useState('');
  const [editPhotoFile, setEditPhotoFile] = useState<File | null>(null);
  const [editPhotoPreview, setEditPhotoPreview] = useState<string | null>(null);
  const [isCompressingPhoto, setIsCompressingPhoto] = useState(false);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  // Personal Member QR Code Modal
  const [showPersonalQr, setShowPersonalQr] = useState(false);
  const [personalQrUrl, setPersonalQrUrl] = useState<string | null>(null);
  // Per-month attendance cache (cleared on logout/login) so switching months doesn't re-show the overlay
  const monthlyCacheRef = useRef<Record<string, Array<{ date: string; checkInTime: string }>>>({});
  const activeCalendarMonthRef = useRef<string>('');

  useEffect(() => { activeTokenRef.current = token; }, [token]);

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
  const fetchPersonalQr = async (authToken: string) => {
    try {
      setIsLoadingQr(true);
      const res = await apiFetch(`${API_BASE_URL}/api/member/my-qr`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      const data = await res.json();
      if (authToken !== activeTokenRef.current) return; // member changed meanwhile
      if (res.ok && data.status === 'success' && data.data?.qrDataUrl) {
        setPersonalQrUrl(data.data.qrDataUrl);
      } else if (res.status === 401) {
        onUnauthorized(authToken);
      }
    } catch (err) {
      console.error('Failed to load member QR:', err);
    } finally {
      setIsLoadingQr(false);
    }
  };

  const handleOpenPersonalQr = () => {
    setShowPersonalQr(true);
    if (!personalQrUrl && token) {
      fetchPersonalQr(token);
    }
  };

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

  /** After a check-in: reload this month, and the viewed month if it is this month */
  const refreshAfterCheckIn = (authToken: string) => {
    if (monthKeyOf(calendarMonth) === currentMonthKey) fetchMonthlyAttendance(authToken, calendarMonth, true);
    else fetchMonthlyAttendance(authToken, istMonthStart(), true, true);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoggingIn) return; // a double tap or Enter must not send two sign-ins
    if (!loginPhone || loginPhone.length < 10) {
      setLoginError('Please enter your 10-digit mobile number.');
      return;
    }
    if (!/^\d{6}$/.test(loginPin)) {
      setLoginError('Please enter your 6-digit PIN.');
      return;
    }
    setLoginError('');
    await signIn(loginPhone.trim(), loginPin.trim());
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
    setShowPersonalQr(false);
    setMonthlyAttendance([]);
    setCalendarMonth(istMonthStart());
    setCalendarError(false);
    setIsEditingProfile(false);
    setEditPhotoFile(null);
    setEditPhotoPreview(null);
    setActiveTab('home');
  };

  const openEditProfile = () => {
    if (!member) return;
    setEditName(member.name || '');
    setEditEmail(realEmail(member.email));
    setEditPin('');
    setEditGender(
      member.gender === 'Female' || member.gender === 'Other' ? member.gender : 'Male'
    );
    setEditAddress(member.address || '');
    setEditPhotoFile(null);
    setEditPhotoPreview(
      member.photo && !member.photo.includes('default-avatar') ? member.photo : null
    );
    setIsEditingProfile(true);
  };

  const handleEditPhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      if (file.size > 20 * 1024 * 1024) {
        toast.error('Image is too large (max 20 MB).');
        return;
      }
      setIsCompressingPhoto(true);
      const compressed = await compressImage(file, { maxWidth: 400, maxHeight: 400, quality: 0.82 });
      setEditPhotoPreview(compressed.dataUrl);
      setEditPhotoFile(compressed.file);
    } catch (err) {
      console.error('Profile photo compression failed:', err);
      toast.error('Could not process this image. Please pick a JPG or PNG photo.');
    } finally {
      setIsCompressingPhoto(false);
      e.target.value = '';
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || isSavingProfile || isCompressingPhoto) return; // the Save button is aria-disabled, so guard here

    const cleanName = editName.trim();
    const cleanEmail = editEmail.trim().toLowerCase();
    const cleanAddress = editAddress.trim();

    if (!cleanName) {
      toast.error('Please enter your name');
      return;
    }
    const savedEmail = realEmail(member?.email).toLowerCase();
    const keepNoEmail = !cleanEmail && !savedEmail; // phone-only members can save without adding one
    if (!keepNoEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      toast.error('Please enter a valid email address');
      return;
    }
    if (!cleanAddress) {
      toast.error('Please enter your address');
      return;
    }

    const emailChanging = !keepNoEmail && cleanEmail !== savedEmail;
    if (emailChanging && !/^\d{6}$/.test(editPin)) {
      toast.error('Enter your 6-digit PIN to change your email');
      return;
    }

    setIsSavingProfile(true);
    const requestToken = token;
    try {
      const formData = new FormData();
      formData.append('name', cleanName);
      if (!keepNoEmail) formData.append('email', cleanEmail);
      formData.append('gender', editGender);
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

      if (data.field === 'currentPin') {
        toast.error(data.message || 'Your PIN is not right');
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
      toast.success('Profile updated!');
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

  const handlePunchWithQR = async (qrSecret: string) => {
    if (!token) return;
    setIsPunching(true);

    try {
      const res = await apiFetch(`${API_BASE_URL}/api/member/scan-checkin`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ qrSecret })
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

      fetchProfile(token);
      refreshAfterCheckIn(token);
    } catch (err) {
      console.error('Punch error:', err);
      toast.error('Check-in network error');
    } finally {
      setIsPunching(false);
    }
  };

  return (
    <div
      className="flex min-h-screen flex-col"
    >
      <MemberInstallBanner hasBottomNav={Boolean(token && member)} />
      {restoring ? (
        <div className="flex flex-1 items-center justify-center" role="status">
          <span className="sr-only">Signing you in…</span>
          <span aria-hidden="true" className="h-7 w-7 animate-spin rounded-full border-2 border-foil border-t-transparent" />
        </div>
      ) : startError ? (
        <div className="flex flex-1 flex-col justify-center px-5 py-12"><div className="mx-auto w-full max-w-sm">
            <p className="text-center text-[15px] font-semibold tracking-[-.01em] text-slate-900">{brand.name}</p>
            <div role="alert" className="mt-8 space-y-2 border-l-2 border-oxblood pl-4">
              <h1 className="text-[19px] font-semibold text-slate-900">{startError === 'offline' ? 'You’re offline' : 'The gym’s server isn’t answering'}</h1>
              <p className="text-[14px] text-slate-600">{startError === 'offline' ? 'Check your internet, then try again.' : 'Give it a moment, then try again.'}</p>
            </div>
            <button type="button" onClick={() => void runRestore()} className="btn-primary mt-6 min-h-12 w-full">Retry</button>
            <button type="button" onClick={() => handleLogout()} className="mt-2 inline-flex min-h-11 w-full items-center justify-center text-[14px] text-slate-500 underline-offset-4 hover:underline">Sign out</button></div></div>
      ) : !token ? (
        <div className="knit flex flex-1 flex-col justify-center px-5 py-12"><div className="hangtag stitch mx-auto w-full max-w-sm px-6 pb-7 pt-14">
            <span aria-hidden="true" className="hangtag-grommet" />
            <div className="text-center">
              {brand.logoUrl ? <img src={brand.logoUrl} alt="" className="mx-auto mb-4 h-12 w-12 object-contain" /> : null}
              <h1 className="font-display text-[48px] !font-[580] leading-[.92] [font-stretch:72%] text-slate-900">{brand.name}</h1>
              <p className="mt-1 text-[14px] text-slate-500">Sign in to your membership</p>
            </div>
            <span aria-hidden="true" className="reflective wide reflect-in -mx-6 mt-7" /><div className="pt-6">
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
                    autoComplete="tel-national"
                    type="tel"
                    inputMode="numeric"
                    value={loginPhone}
                    // Normalize as typed/pasted: "+91 98765 43210" / "098765 43210" -> last 10 digits
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, '');
                      setLoginPhone(digits.length > 10 ? digits.slice(-10) : digits);
                      setLoginError('');
                    }}
                    placeholder="10 digits"
                    className="input-field min-h-12 font-mono text-[16px]"
                    required
                  />
                </div>
                <div>
                  <label htmlFor="member-login-pin" className="mb-1.5 block text-[13.5px] font-semibold text-slate-800">Login PIN</label>
                  <input
                    type="password"
                    inputMode="numeric"
                    autoComplete="current-password"
                    maxLength={6}
                    value={loginPin}
                    onChange={(e) => { setLoginPin(e.target.value.replace(/\D/g, '').slice(0, 6)); setLoginError(''); }}
                    placeholder="6 digits"
                    id="member-login-pin"
                    className="input-field min-h-12 font-mono text-[18px] tracking-[.3em] placeholder:tracking-normal"
                    required
                  />
                </div>
                {loginError && (
                  <p id="member-login-error" role="alert" className="border-l-2 border-oxblood pl-3 text-[14px] text-slate-800">{loginError}</p>
                )}
                <button type="submit" aria-disabled={isLoggingIn} className="btn-primary min-h-12 w-full text-[15px] aria-disabled:opacity-70">
                  {isLoggingIn ? <><span aria-hidden="true" className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> Signing in…</> : 'Sign in'}
                </button>
                <button type="button" onClick={() => setAuthView('forgot')} className="inline-flex min-h-11 w-full items-center justify-center text-[14px] font-semibold text-foil underline-offset-4 hover:underline">
                  First time here, or forgot your PIN?
                </button>
              </form>
              )}
            </div></div></div>
      ) : pendingPin !== null || forcePin ? (
        <div className="flex flex-1 flex-col justify-center px-5 py-12"><div className="mx-auto w-full max-w-sm">
            <p className="text-center text-[15px] font-semibold tracking-[-.01em] text-slate-900">{brand.name}</p>
            <h1 className="mt-8 text-[21px] font-semibold text-slate-900">Choose your own PIN</h1>
            <p className="mt-1 mb-6 text-[14px] text-slate-600">
              Hi {member?.name?.split(' ')[0] || 'there'}. The PIN from reception was for your first sign-in only.
              {pendingPin === null && ' Enter it once more, then choose your own.'}
            </p>
            <ChoosePinForm
              token={token}
              currentPin={pendingPin ?? undefined}
              onBusyChange={onPinBusy}
              onSaved={(newToken) => {
                handlePinSaved(newToken);
                toast.success('Your PIN is saved');
              }}
            />
            <button type="button" disabled={pinSaving} onClick={() => handleLogout()} className="mt-2 inline-flex min-h-11 w-full items-center justify-center text-[14px] text-slate-500 underline-offset-4 hover:underline disabled:opacity-50">Sign out</button></div></div>
      ) : !member ? (
        profileError ? (
          <div className="flex flex-1 flex-col justify-center px-5 py-12"><div className="mx-auto w-full max-w-sm">
              <p className="text-center text-[15px] font-semibold tracking-[-.01em] text-slate-900">{brand.name}</p>
              <div role="alert" className="mt-8 space-y-2 border-l-2 border-oxblood pl-4">
                <h1 className="text-[19px] font-semibold text-slate-900">Couldn’t load your membership</h1>
                <p className="text-[14px] text-slate-600">Check your internet, then try again.</p>
              </div>
              <button type="button" onClick={() => { setProfileError(false); fetchProfile(token); }} className="btn-primary mt-6 min-h-12 w-full">Retry</button>
              <button type="button" onClick={() => handleLogout()} className="mt-2 inline-flex min-h-11 w-full items-center justify-center text-[14px] text-slate-500 underline-offset-4 hover:underline">Sign out</button></div></div>
        ) : (
          <div className="flex flex-1 items-center justify-center" role="status">
            <span className="sr-only">Loading your membership…</span>
            <span aria-hidden="true" className="h-7 w-7 animate-spin rounded-full border-2 border-foil border-t-transparent" />
          </div>
        )
      ) : (
        /* ================= PREMIUM MEMBER DASHBOARD ================= */
        <div className="mx-auto flex w-full max-w-md flex-1 flex-col px-4 pb-[calc(9.5rem+env(safe-area-inset-bottom))] pt-3">
          <div className="space-y-5">
            <header className="flex items-center justify-between">
              <p className="text-[15px] font-semibold tracking-[-.01em] text-slate-900">{brand.name}</p>
              <button type="button" onClick={() => handleLogout()} aria-label="Sign out" className="-mr-2 inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 hover:text-slate-900">
                <LogOut size={18} aria-hidden="true" />
              </button>
            </header>

            {/* ================= TAB 1: THE PASS ================= */}
            <div className={activeTab === 'home' ? 'space-y-8 animate-tabFade' : 'hidden'}>
              <LivePass
                name={member.name}
                planLabel={getPlanLabel(member.plan)}
                memberId={member.id}
                daysLeft={member.daysLeft}
                endDate={member.endDate}
                state={member.subscriptionState}
                isFrozen={member.isFrozen}
                frozenAt={member.frozenAt}
              />

              {member.isFrozen ? (
                <div className="space-y-1 border-l-2 border-amber-500 pl-4">
                  <p className="text-[14px] text-slate-800">
                    Your membership is paused{member.frozenAt ? ` since ${formatDateDMY(member.frozenAt)}` : ''}. The days you miss are added back when it restarts.
                  </p>
                  {member.freezeReason && <p className="text-[13px] text-slate-500">Reason: {member.freezeReason}</p>}
                </div>
              ) : (member.subscriptionState === 'expired' || member.daysLeft <= 7) && (
                <div className="flex items-center justify-between gap-4 border-y border-foil/50 py-3">
                  <p className="text-[14px] text-slate-800">
                    {member.subscriptionState === 'expired'
                      ? 'Renew to keep coming in.'
                      : `Your plan ends in ${member.daysLeft} ${member.daysLeft === 1 ? 'day' : 'days'}.`}
                  </p>
                  {features.memberRenewal
                    ? <button type="button" onClick={() => goToTab('profile')} className="btn-primary min-h-11 shrink-0 px-4">Renew now</button>
                    : <p className="shrink-0 text-[14px] text-slate-600">Please renew at the front desk.</p>}
                </div>
              )}

              <VisitPunches
                records={currentMonthRecords}
                monthDays={member.stats?.monthDays || 0}
                checkedInToday={Boolean(member.stats?.checkedInToday)}
                onOpen={() => goToTab('attendance')}
              />

              {/* Phone fingerprint check-in (passkey, optional gym GPS) */}
              {token && features.checkinFingerprint && (
                <MemberFingerprintCard
                  token={token}
                  checkedInToday={Boolean(member.stats?.checkedInToday)}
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

              <section aria-labelledby="door-h">
                <h2 id="door-h" className="border-b border-foil/50 pb-2 text-[16px] font-semibold text-slate-900">At the front desk</h2>
                <dl className="divide-y divide-slate-200">
                  {features.checkinKiosk && <>
                  <div className="flex items-center justify-between gap-4 py-3">
                    <div>
                      <dt className="text-[14px] text-slate-800">Kiosk code</dt>
                      <dd className="text-[13px] text-slate-500">Type it at the entrance kiosk. It isn’t your app PIN.</dd>
                    </div>
                    <dd className="font-mono text-[18px] tracking-[.2em] text-slate-900">{member.phone ? member.phone.slice(-4) : '••••'}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-4 py-3">
                    <div>
                      <dt className="text-[14px] text-slate-800">My QR code</dt>
                      <dd className="text-[13px] text-slate-500">Show it to the entrance camera if the code doesn’t work.</dd>
                    </div>
                    <dd><button type="button" onClick={handleOpenPersonalQr} className="btn-outline min-h-11 px-4">Show</button></dd>
                  </div>
                  </>}
                  <div className="flex items-center justify-between gap-4 py-3">
                    <div>
                      <dt className="text-[14px] text-slate-800">App PIN</dt>
                      <dd className="text-[13px] text-slate-500">Your private six digits for this app.</dd>
                    </div>
                    <dd><button ref={changePinButtonRef} type="button" onClick={() => setShowChangePin(true)} className="btn-outline min-h-11 px-4">Change</button></dd>
                  </div>
                </dl>
              </section>
              {showChangePin && (
                <SheetDialog title="Change your PIN" subtitle="Other phones signed in to your account will be signed out." onRequestClose={() => { if (!pinSavingRef.current) setShowChangePin(false); }}>
                  <ChoosePinForm
                    token={token}
                    onCancel={() => setShowChangePin(false)}
                    onBusyChange={onPinBusy}
                    onSaved={(newToken) => {
                      handlePinSaved(newToken);
                      toast.success('Your new PIN is saved. Other phones are signed out.');
                    }}
                  />
                </SheetDialog>
              )}

              {/* Daily habits (water and protein) */}
              {(() => {
                const targets = computeBodyAnalytics({
                  weightKg: latestMetrics?.weightKg,
                  heightCm: member.heightCm,
                  age: member.age,
                  gender: member.gender,
                  goal: member.fitnessGoal || 'maintain',
                  monthlyDays: member.stats?.monthDays || 0,
                });
                return (
                  <MemberHabitsCard
                    waterTarget={targets.waterGlasses}
                    proteinGrams={latestMetrics?.weightKg ? targets.proteinGrams : undefined}
                  />
                );
              })()}
            </div>

            {/* ================= TAB 2: FITNESS (PLANS & PROGRESS) ================= */}
            <div className={activeTab === 'fitness' ? 'space-y-10 animate-tabFade' : 'hidden'}>
              {/* BMI, Body Composition Suite & AI Coach */}
              {token && (
                <MemberBodyAnalyzerCard
                  token={token}
                  heightCm={member.heightCm}
                  age={member.age}
                  gender={member.gender}
                  fitnessGoal={member.fitnessGoal || 'maintain'}
                  monthlyDays={member.stats?.monthDays || 0}
                  latestMetrics={latestMetrics}
                  onUnauthorized={onUnauthorized}
                  showCoach={features.aiCoach}
                  onProfileUpdated={(patch) => {
                    setMember((prev) => {
                      if (!prev) return prev;
                      const updated = { ...prev, ...patch };
                      return updated;
                    });
                  }}
                />
              )}

              {/* AI Meal & Protein Scanner */}
              {token && features.aiCoach && (
                <MemberMealScannerCard
                  token={token}
                  proteinTargetGrams={
                    computeBodyAnalytics({
                      weightKg: latestMetrics?.weightKg,
                      heightCm: member.heightCm,
                      age: member.age,
                      gender: member.gender,
                      goal: member.fitnessGoal || 'maintain',
                      monthlyDays: member.stats?.monthDays || 0,
                    }).proteinGrams
                  }
                  onUnauthorized={onUnauthorized}
                />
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

            {/* ================= TAB 3: VISITS ================= */}
            <div className={activeTab === 'attendance' ? 'animate-tabFade' : 'hidden'}>
              <VisitsTab
                month={calendarMonth}
                onMonth={setCalendarMonth}
                records={monthlyAttendance}
                loading={isLoadingCalendar}
                totalDays={member.stats?.totalDays || 0}
                currentMonthRecords={currentMonthRecords}
                error={calendarError}
                onRetry={() => { if (token) fetchMonthlyAttendance(token, calendarMonth, true); }}
              />
            </div>

            {/* ================= TAB 4: ME ================= */}
            <div className={activeTab === 'profile' ? 'space-y-8 animate-tabFade' : 'hidden'}>
              <div className="flex items-center gap-4">
                {member.photo && !member.photo.includes('default-avatar') ? (
                  <button type="button" onClick={() => setIsPhotoZoomed(true)} aria-label="See your photo larger"
                    className="h-16 w-16 shrink-0 overflow-hidden rounded-full border border-foil/50">
                    <img src={member.photo} alt="" className="h-full w-full object-cover" />
                  </button>
                ) : (
                  <span aria-hidden="true" className="flex h-16 w-16 shrink-0 items-center justify-center rounded-[4px] bg-[rgb(var(--heather))] text-[26px] font-[800] [font-stretch:78%] text-slate-900">
                    {member.name.charAt(0).toUpperCase()}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-[20px] font-semibold text-slate-900">{member.name}</h2>
                  <p className="text-[13.5px] text-slate-500">
                    {member.isFrozen ? <span className="text-amber-500">Paused</span>
                      : member.subscriptionState === 'expired' ? <span className="text-oxblood">Ended</span>
                      : member.subscriptionState === 'expiring' ? <span className="text-amber-500">Ending soon</span>
                      : 'Active'}
                    {' · '}{getPlanLabel(member.plan)}
                  </p>
                </div>
                <button type="button" onClick={openEditProfile} className="btn-outline min-h-11 shrink-0 px-4">Edit details</button>
              </div>

              {/* Renew / extend membership in-app */}
              {token && features.memberRenewal && (
                <MemberRenewalCard
                  token={token}
                  daysLeft={member.daysLeft}
                  onUnauthorized={onUnauthorized}
                  onSubmitted={() => fetchProfile(token)}
                />
              )}

              <section aria-labelledby="membership-h">
                <h2 id="membership-h" className="border-b border-foil/50 pb-2 text-[16px] font-semibold text-slate-900">Your membership</h2>
                <dl className="divide-y divide-slate-200 text-[14px]">
                  {([
                    ['Plan', getPlanLabel(member.plan)],
                    ['Started', formatDateDMY(member.startDate)],
                    [member.subscriptionState === 'expired' ? 'Ended' : 'Ends', formatDateDMY(member.endDate)],
                    ['Payment', <>
                      <span className="capitalize">{member.paymentMethod || 'cash'}</span>
                      {' · '}
                      {member.paymentStatus === 'confirmed' ? 'paid' : <span className="text-amber-500">being checked</span>}
                    </>],
                    ['Mobile number', <span className="font-mono">{member.phone || '—'}</span>],
                    ['Email', realEmail(member.email) || '—'],
                    ['Gender', member.gender || '—'],
                    ['Address', member.address || '—'],
                  ] as Array<[string, React.ReactNode]>).map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-4 py-3">
                      <dt className="shrink-0 text-slate-500">{k}</dt>
                      <dd className="min-w-0 break-words text-right text-slate-900">{v}</dd>
                    </div>
                  ))}
                </dl>
                <p className="mt-2 text-[12.5px] text-slate-500">Your mobile number and plan can only be changed at the front desk.</p>
              </section>

              {/* Store credit and orders */}
              {token && features.store && <MemberStoreCard token={token} onUnauthorized={onUnauthorized} />}

              {member.renewals && member.renewals.length > 0 && (
                <section aria-labelledby="renewals-h">
                  <h2 id="renewals-h" className="border-b border-foil/50 pb-2 text-[16px] font-semibold text-slate-900">Renewal history</h2>
                  <ul aria-label="Renewal history" className="divide-y divide-slate-200">
                    {[...member.renewals].reverse().map((r, idx) => (
                      <li key={`${r.renewedAt}-${idx}`} className="flex items-start justify-between gap-4 py-3">
                        <div className="min-w-0">
                          <p className="text-[14px] text-slate-900">{getPlanLabel(r.plan)}</p>
                          <p className="font-mono text-[12.5px] text-slate-500">{formatDateDMY(r.startDate)} – {formatDateDMY(r.endDate)} · <span className="capitalize font-sans">{r.paymentMethod || 'cash'}</span></p>
                        </div>
                        <p className="font-mono text-[14px] text-slate-900">₹{(r.newAmount || 0).toLocaleString('en-IN')}</p>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {/* Refer a friend (WhatsApp share) */}
              <MemberReferCard memberName={member.name} />
            </div>
          </div>


          {/* Fixed Bottom Navigation Bar */}
          <MemberDock
            tab={activeTab}
            onTab={goToTab}
            checkedInToday={Boolean(member.stats?.checkedInToday)}
            checkInTime={member.stats?.todayCheckInTime}
            checkingIn={isPunching || isScanning}
            onCheckIn={startScanner}
            canScan={features.checkinQr}
            attention={member.subscriptionState === 'expired' ? 'late' : member.daysLeft <= 7 || member.paymentStatus !== 'confirmed' ? 'soon' : null}
          />
        </div>
      )}

      {/* Personal member QR code */}
      {showPersonalQr && member && (
        <SheetDialog title="My QR code" subtitle="Hold it up to the entrance camera." onRequestClose={() => setShowPersonalQr(false)}
          footer={<button type="button" onClick={() => setShowPersonalQr(false)} className="btn-outline min-h-11 w-full">Done</button>}>
          <div className="flex min-h-[240px] flex-col items-center justify-center">
            {isLoadingQr ? (
              <div role="status" className="skeleton h-52 w-52"><span className="sr-only">Making your QR code…</span></div>
            ) : personalQrUrl ? (
              <>
                {/* white ground: cameras need the contrast */}
                <div className="rounded-[4px] bg-[#fff] p-3">
                  <img src={personalQrUrl} alt={`QR code for ${member.name}`} className="h-52 w-52 object-contain" />
                </div>
                <p className="mt-3 text-[14px] font-semibold text-slate-900">{member.name}</p>
                <p className="text-[12.5px] tabular-nums text-slate-500">Nº {member.id.slice(-6).toUpperCase()} · {getPlanLabel(member.plan)}</p>
              </>
            ) : (
              <div role="alert" className="space-y-3 border-l-2 border-oxblood pl-4">
                <p className="text-[14px] text-slate-800">Couldn’t make your QR code.</p>
                <button type="button" onClick={() => token && fetchPersonalQr(token)} className="btn-outline min-h-11 px-4">Try again</button>
              </div>
            )}
          </div>
        </SheetDialog>
      )}

      {/* Photo, larger */}
      {isPhotoZoomed && member?.photo && (
        <SheetDialog title="Your photo" onRequestClose={() => setIsPhotoZoomed(false)}>
          <img src={member.photo} alt={member.name} className="mx-auto max-h-[70dvh] w-auto max-w-full rounded-[4px] object-contain" />
        </SheetDialog>
      )}

      {/* Edit details (phone and plan stay with the front desk) */}
      {isEditingProfile && member && (
        <SheetDialog
          title="Edit your details"
          onRequestClose={() => { if (!isSavingProfile) setIsEditingProfile(false); }}
          footer={
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => { if (!isSavingProfile) setIsEditingProfile(false); }} aria-disabled={isSavingProfile} className="btn-outline min-h-11 px-4 aria-disabled:opacity-60">Cancel</button>
              <button type="submit" form="member-edit-form" aria-disabled={isSavingProfile || isCompressingPhoto} className="btn-primary min-h-11 px-5 aria-disabled:opacity-60">
                {isSavingProfile ? 'Saving…' : 'Save'}
              </button>
            </div>
          }
        >
          <form id="member-edit-form" onSubmit={handleSaveProfile} noValidate className="space-y-5">
            <div className="flex items-center gap-4">
              <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-[4px] bg-[rgb(var(--heather))]">
                {editPhotoPreview ? (
                  <img src={editPhotoPreview} alt="" className="h-full w-full object-cover" />
                ) : (
                  <span aria-hidden="true" className="flex h-full w-full items-center justify-center text-[26px] font-[800] text-slate-900">{(editName || member.name).charAt(0).toUpperCase()}</span>
                )}
                {isCompressingPhoto && <span className="absolute inset-0 flex items-center justify-center bg-ink/60"><span className="h-5 w-5 animate-spin rounded-full border-2 border-foil border-t-transparent" aria-hidden="true" /></span>}
              </div>
              <button type="button" onClick={() => { if (!isSavingProfile && !isCompressingPhoto) photoInputRef.current?.click(); }} aria-disabled={isSavingProfile || isCompressingPhoto}
                className="btn-outline min-h-11 px-4 aria-disabled:opacity-60">
                <Camera size={16} aria-hidden="true" /> {isCompressingPhoto ? 'Preparing photo…' : editPhotoPreview ? 'Change photo' : 'Add a photo'}
              </button>
              <input ref={photoInputRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={handleEditPhotoSelect} className="hidden" tabIndex={-1} aria-hidden="true" />
            </div>

            <div>
              <label htmlFor="member-edit-name" className="mb-1.5 block text-[13.5px] font-semibold text-slate-800">Name</label>
              <input id="member-edit-name" type="text" autoComplete="name" value={editName} onChange={(e) => setEditName(e.target.value)} readOnly={isSavingProfile} className="input-field min-h-11" />
            </div>
            <div>
              <label htmlFor="member-edit-email" className="mb-1.5 block text-[13.5px] font-semibold text-slate-800">Email</label>
              <input id="member-edit-email" type="email" autoComplete="email" inputMode="email" value={editEmail} onChange={(e) => setEditEmail(e.target.value)} readOnly={isSavingProfile} className="input-field min-h-11" />
            </div>
            {editEmail.trim() !== '' && editEmail.trim().toLowerCase() !== realEmail(member.email).toLowerCase() && (
              <div>
                <label htmlFor="member-edit-pin" className="mb-1.5 block text-[13.5px] font-semibold text-slate-800">Your app PIN</label>
                <input id="member-edit-pin" type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={editPin}
                  onChange={(e) => setEditPin(e.target.value.replace(/\D/g, '').slice(0, 6))} readOnly={isSavingProfile}
                  aria-describedby="member-edit-pin-hint" className="input-field min-h-11 font-mono tracking-[.3em]" />
                <p id="member-edit-pin-hint" className="mt-1 text-[12.5px] text-slate-500">Needed to change your email.</p>
              </div>
            )}
            <fieldset>
              <legend className="mb-1.5 text-[13.5px] font-semibold text-slate-800">Gender</legend>
              <div className="flex gap-2">
                {(['Male', 'Female', 'Other'] as const).map((option) => (
                  <label key={option} className={`flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-[3px] border text-[14px] has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-foil ${editGender === option ? 'border-foil text-slate-900' : 'border-slate-300 text-slate-600'}`}>
                    <input type="radio" name="member-edit-gender" value={option} checked={editGender === option} onChange={() => setEditGender(option)} disabled={isSavingProfile} className="sr-only" />
                    {option}
                  </label>
                ))}
              </div>
            </fieldset>
            <div>
              <label htmlFor="member-edit-address" className="mb-1.5 block text-[13.5px] font-semibold text-slate-800">Address</label>
              <textarea id="member-edit-address" rows={2} autoComplete="street-address" value={editAddress} onChange={(e) => setEditAddress(e.target.value)} readOnly={isSavingProfile} className="input-field resize-none" />
            </div>
            <p className="text-[12.5px] text-slate-500">Mobile number <span className="font-mono text-slate-700">{member.phone}</span> and your plan are changed at the front desk.</p>
          </form>
        </SheetDialog>
      )}

      {/* Wall-code scanner */}
      {isScanning && (
        <SheetDialog title="Scan the wall code" subtitle="Point your camera at the code by the entrance." onRequestClose={() => void stopScanner()}
          footer={<button type="button" onClick={() => void stopScanner()} className="btn-outline min-h-11 w-full">Cancel</button>}>
          <div className="flex min-h-[260px] items-center justify-center overflow-hidden rounded-[4px] border border-slate-200 bg-[rgb(var(--paper-lo))]">
            <div id="member-qr-reader" className="w-full" />
          </div>
        </SheetDialog>
      )}
    </div>
  );
};

export default MemberPortal;
