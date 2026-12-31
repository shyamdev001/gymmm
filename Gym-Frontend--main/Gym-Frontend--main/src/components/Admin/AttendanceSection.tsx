import React, { useState, useEffect, useRef, useMemo } from 'react';
// Scanner library (~330KB) is loaded only when the camera is started
import type { Html5Qrcode } from 'html5-qrcode';
import { useQueryClient } from '@tanstack/react-query';
import { adminKeys } from '../../hooks/useAdminData';
import { useSessionState } from '../../hooks/useSessionState';
import KioskSetup from './KioskSetup';
import SheetDialog from './SheetDialog';
import {
  Camera,
  XCircle,
  QrCode,
  Search,
  UserCheck,
  Volume2,
  VolumeX,
  RefreshCw,
  Download,
  Trash2,
  X,
  AlertTriangle
} from 'lucide-react';
import toast from 'react-hot-toast';
import { apiClient } from '../../utils/apiClient';
import { useAuthStore, useCanDo, useIsOwner } from '../../store/useAuthStore';
import { escapeCsvField } from '../../utils/exportUtils';
import { API_BASE_URL } from '../../config/urls';
import { User } from '../../types/user';
import { getPhotoUrl, handleImageError, formatDateDMY, getDaysLeft, formatTimeIST, getPlanLabel } from '../../utils/helpers';

// Masked numbers ("******3210") are shown as-is; full numbers get the +91 prefix once.
const formatPhoneDisplay = (phone?: string | null): string => {
  if (!phone) return '';
  if (phone.includes('*')) return phone;
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 10 ? `+91 ${digits.slice(-10)}` : phone;
};
import { toISTDateString } from '../../utils/helpers';
import { useBrand } from '../../hooks/useBrand';

interface AttendanceRecord {
  _id: string;
  userId: string;
  userName: string;
  userPhone?: string;
  plan?: string;
  date: string;
  checkInTime: string;
  status: 'active' | 'expiring' | 'expired';
  paymentStatus?: 'pending' | 'confirmed';
  method: string;
  // Present on today's records (current member data from the server)
  endDate?: string | null;
  daysLeft?: number | null;
  photo?: string | null;
}

// Register polling: fast only while the live stream is down
const POLL_FAST_MS = 3000;
const POLL_LIVE_MS = 30000;

// Cheap "did anything change" check for a day's register (one string per poll, no re-render)
const attendanceSignature = (records: AttendanceRecord[]) => JSON.stringify(records);

// Stores { date, savedOn }; viewing today (date === savedOn) restores as the current IST day
const attendanceDateCodec = {
  encode: (date: string) => ({ date, savedOn: toISTDateString(new Date()) }),
  decode: (raw: unknown) => {
    const r = raw as { date?: unknown; savedOn?: unknown } | null;
    if (!r || typeof r.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(r.date)) return undefined;
    return r.date === r.savedOn ? toISTDateString(new Date()) : r.date;
  },
};

interface ScanResultUser {
  id: string;
  name: string;
  phone: string;
  photo?: string;
  plan: string;
  endDate: string;
  daysLeft: number;
  status: 'active' | 'expiring' | 'expired';
  paymentStatus?: 'pending' | 'confirmed';
}

interface AttendanceSectionProps {
  users?: User[];
  onSelectUser?: (user: User) => void;
}

const AttendanceSection: React.FC<AttendanceSectionProps> = ({ users = [], onSelectUser }) => {
  const brand = useBrand();
  // O(1) member lookup by id / phone (was users.find() for every punch row on every render)
  const { userById, userByPhone } = useMemo(() => {
    const byId = new Map<string, (typeof users)[number]>();
    const byPhone = new Map<string, (typeof users)[number]>();
    for (const u of users) {
      byId.set(String(u._id), u);
      if (u.phone && !byPhone.has(u.phone)) byPhone.set(u.phone, u);
    }
    return { userById: byId, userByPhone: byPhone };
  }, [users]);
  const findUser = (id: string, phone?: string) =>
    userById.get(id) || (phone ? userByPhone.get(phone) : undefined);
  const [isScanning, setIsScanning] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(true);
  // The list is mirrored into the shared React Query cache per date, so leaving Daily Punches
  // and coming back shows the last list instantly (then the normal refresh/poll updates it).
  const queryClient = useQueryClient();
  const cachedRecords = (date: string) => queryClient.getQueryData<AttendanceRecord[]>(adminKeys.attendance(date));
  // A past date picked by the admin survives refresh / section switches. If "today" was being
  // viewed, restore to the CURRENT today, so a reception screen reopened the next morning
  // shows the live list (and keeps polling) instead of yesterday's.
  const [selectedDate, setSelectedDate] = useSessionState<string>(
    'attendance.date', () => toISTDateString(new Date()), attendanceDateCodec
  );
  const [todayAttendance, setTodayAttendance] = useState<AttendanceRecord[]>(
    () => cachedRecords(selectedDate) ?? []
  );
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [manualQuery, setManualQuery] = useState('');
  const [isSubmittingManual, setIsSubmittingManual] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'expiring' | 'expired'>('all');
  const [listSearch, setListSearch] = useState('');
  const [showTerminal, setShowTerminal] = useState(false);
  const [pendingPhotos, setPendingPhotos] = useState<Array<{ userId: string; userName: string; userPhone?: string; pendingPhoto: string }>>([]);
  const isOwner = useIsOwner(); // only the owner sets up or signs out kiosks
  // Refused self check-ins seen on the live stream (newest first, this screen only)
  const [deniedAtDoor, setDeniedAtDoor] = useState<Array<{ key: string; userId: string; name: string; photo: string; phone: string; message: string; reason: string; at: string }>>([]);
  const [photoActionBusy, setPhotoActionBusy] = useState<Record<string, boolean>>({});
  // The server refuses these to trainers: don't offer them
  const canReviewPhotos = useCanDo('reviewPhotos');
  const canRemoveCheckIn = useCanDo('removeCheckIn');
  const canReviewPhotosRef = useRef(canReviewPhotos);
  canReviewPhotosRef.current = canReviewPhotos;
  // The register didn't load (and nothing is cached): say so instead of "No check-ins yet"
  const [loadError, setLoadError] = useState(false);
  // Camera start is slow (permission prompt, library download): one start at a time, and a
  // close during the start turns the camera off as soon as it comes on
  const [isStartingCamera, setIsStartingCamera] = useState(false);
  const startingCameraRef = useRef(false);
  const cameraWantedRef = useRef(false);

  // Load photos already waiting (the live feed only announces new ones)
  useEffect(() => {
    if (!canReviewPhotos) return;
    let cancelled = false;
    apiClient('/api/attendance/pending-photos')
      .then((res) => res.json())
      .then((data) => {
        if (cancelled || data.status !== 'success' || !Array.isArray(data.data)) return;
        setPendingPhotos((prev) => {
          const seen = new Set(prev.map((p) => p.userId));
          return [...prev, ...data.data.filter((p: { userId: string }) => !seen.has(p.userId))];
        });
      })
      .catch(() => { /* list is a convenience; the live feed still works */ });
    return () => { cancelled = true; };
  }, [canReviewPhotos]);

  const handlePhotoDecision = async (userId: string, decision: 'approve' | 'reject') => {
    setPhotoActionBusy((prev) => ({ ...prev, [userId]: true }));
    try {
      const res = await apiClient(`/api/attendance/${decision}-photo/${userId}`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      const failed = decision === 'approve' ? 'Couldn’t approve the photo' : 'Couldn’t reject the photo';
      if (!res.ok) throw new Error(data.message || failed);
      toast.success(data.message || (decision === 'approve' ? 'Photo approved' : 'Photo rejected'));
      setPendingPhotos((prev) => prev.filter((p) => p.userId !== userId));
    } catch (err: any) {
      toast.error(err.message || (decision === 'approve' ? 'Couldn’t approve the photo' : 'Couldn’t reject the photo'));
    } finally {
      setPhotoActionBusy((prev) => ({ ...prev, [userId]: false }));
    }
  };

  const [recentScanResult, setRecentScanResult] = useState<{
    user: ScanResultUser;
    message: string;
    alreadyCheckedIn: boolean;
    timestamp: Date;
  } | null>(null);

  const scannerRef = useRef<Html5Qrcode | null>(null);
  // Live alert bookkeeping: SSE is unreliable on serverless hosting & mobile, so we also poll.
  const knownRecordIdsRef = useRef<Set<string> | null>(null); // null = first load (don't alert)
  const alertedUserIdsRef = useRef<Set<string>>(new Set());   // one alert per member per day
  const selectedDateRef = useRef(selectedDate);                // read by the long-lived SSE handler
  selectedDateRef.current = selectedDate;
  const fetchSeqRef = useRef(0); // ignore out-of-order (stale) attendance responses
  const isFetchingAttendanceRef = useRef(false);
  // Polling: fast only while the live stream is down; with the stream up it is just a safety net
  const liveConnectedRef = useRef(false);
  const lastFetchAtRef = useRef(0);
  // Last list painted from the server: an unchanged poll answer does not re-render the desk
  const shownRef = useRef<{ date: string; sig: string; records: AttendanceRecord[] } | null>(null);
  const todayAttendanceRef = useRef(todayAttendance);
  todayAttendanceRef.current = todayAttendance;
  const soundEnabledRef = useRef(true);
  useEffect(() => { soundEnabledRef.current = soundEnabled; }, [soundEnabled]);
  const lastScannedCodeRef = useRef<string>('');
  const lastScanTimestampRef = useRef<number>(0);

  // Persistent AudioContext ref to handle browser autoplay policies
  const audioCtxRef = useRef<AudioContext | null>(null);

  const getAudioContext = () => {
    if (!audioCtxRef.current) {
      const AudioCtxClass = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtxClass) {
        audioCtxRef.current = new AudioCtxClass();
      }
    }
    if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
      audioCtxRef.current.resume();
    }
    return audioCtxRef.current;
  };

  // Custom check-in tone (public/message-tone.wav), decoded once and reused
  const toneBufferRef = useRef<AudioBuffer | null>(null);
  const loadTone = async (ctx: AudioContext) => {
    if (toneBufferRef.current) return toneBufferRef.current;
    const res = await fetch('/message-tone.wav');
    const data = await res.arrayBuffer();
    toneBufferRef.current = await new Promise<AudioBuffer>((resolve, reject) =>
      ctx.decodeAudioData(data, resolve, reject) // callback form for older Safari
    );
    return toneBufferRef.current;
  };

  // Unlock AudioContext on first user interaction anywhere on the page
  useEffect(() => {
    const unlockAudio = () => {
      const ctx = getAudioContext();
      if (ctx && ctx.state === 'suspended') {
        ctx.resume();
      }
      if (ctx) loadTone(ctx).catch(() => {});
    };
    // Keep listening (not once): iOS re-suspends audio after the screen sleeps
    const evts = ['pointerdown', 'touchend', 'click', 'keydown'];
    evts.forEach((e) => window.addEventListener(e, unlockAudio, { passive: true }));
    return () => evts.forEach((e) => window.removeEventListener(e, unlockAudio));
  }, []);

  // Play rich, multi-tone audio chimes on scan result
  const playSound = async (type: 'success' | 'warning' | 'error') => {
    if (!soundEnabledRef.current) return;
    try {
      const audioCtx = getAudioContext();
      if (!audioCtx) return;
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume();
      }

      const now = audioCtx.currentTime;

      if (type === 'success') {
        try {
          const buffer = await loadTone(audioCtx);
          const src = audioCtx.createBufferSource();
          src.buffer = buffer;
          src.connect(audioCtx.destination);
          src.start();
          return;
        } catch (err) {
          console.warn('Check-in tone failed, using fallback chime', err);
        }
        // Fallback: high-end 3-note crystal bell chime (C6 -> E6 -> G6 major chord arpeggio)
        const notes = [1046.50, 1318.51, 1567.98]; // C6, E6, G6
        notes.forEach((freq, idx) => {
          const osc = audioCtx.createOscillator();
          const gain = audioCtx.createGain();
          
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now + idx * 0.08);
          
          gain.gain.setValueAtTime(0.001, now + idx * 0.08);
          gain.gain.linearRampToValueAtTime(0.25, now + idx * 0.08 + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.45);
          
          osc.connect(gain);
          gain.connect(audioCtx.destination);
          
          osc.start(now + idx * 0.08);
          osc.stop(now + idx * 0.08 + 0.5);
        });
      } else if (type === 'warning') {
        // Attention marimba double-tap (F5 -> D5)
        const notes = [698.46, 587.33];
        notes.forEach((freq, idx) => {
          const osc = audioCtx.createOscillator();
          const gain = audioCtx.createGain();
          
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(freq, now + idx * 0.12);
          
          gain.gain.setValueAtTime(0.25, now + idx * 0.12);
          gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.12 + 0.35);
          
          osc.connect(gain);
          gain.connect(audioCtx.destination);
          
          osc.start(now + idx * 0.12);
          osc.stop(now + idx * 0.12 + 0.4);
        });
      } else {
        // Low double buzz for error / expired
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(220, now);
        osc.frequency.setValueAtTime(164.81, now + 0.15);
        gain.gain.setValueAtTime(0.25, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.45);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now);
        osc.stop(now + 0.45);
      }
    } catch (e) {
      console.warn('Audio playback error:', e);
    }
  };

  // Fetch Attendance records for selected date
  const recordUserId = (r: AttendanceRecord) => {
    const u: any = r.userId;
    return String((u && typeof u === 'object' ? u._id : u) || r._id);
  };

  // Show pop-up + tone for a member check-in (deduped so SSE and polling never double-alert)
  const announceCheckIn = (user: ScanResultUser, checkInTime?: string | Date) => {
    if (!user?.id || alertedUserIdsRef.current.has(String(user.id))) return;
    alertedUserIdsRef.current.add(String(user.id));
    setRecentScanResult({
      user,
      message: user.status === 'expired' ? 'Checked in, membership lapsed' : user.status === 'expiring' ? 'Checked in, membership ending soon' : 'Checked in',
      alreadyCheckedIn: false,
      timestamp: new Date(checkInTime || Date.now())
    });
    if (user.status === 'expired') {
      playSound('error');
      toast.error(`${user.name} checked in, but their membership has ended`);
    } else if (user.status === 'expiring') {
      playSound('warning');
      toast(`${user.name} checked in. Their membership ends soon`);
    } else {
      playSound('success');
      toast.success(`${user.name} checked in`);
    }
  };

  const fetchAttendance = async (dateStr: string, silent = false) => {
    const seq = ++fetchSeqRef.current;
    isFetchingAttendanceRef.current = true;
    lastFetchAtRef.current = Date.now();
    try {
      // cache:'no-store' bypasses the HTTP cache (the service worker never caches /api, and the
      // request is signed-in, so shared caches don't keep it). The React Query cache only avoids
      // the blank reload on revisit.
      if (!silent) setIsLoadingHistory(true);
      const res = await apiClient(`/api/attendance/today?date=${dateStr}`, {
        method: 'GET',
        cache: 'no-store'
      });
      const data = await res.json();
      // A newer request was started meanwhile (e.g. by a live check-in) — drop this stale result
      if (seq !== fetchSeqRef.current) return;
      if (data.status === 'success') {
        const records: AttendanceRecord[] = data.data || [];
        const isToday = dateStr === toISTDateString(new Date());
        const known = knownRecordIdsRef.current;
        if (isToday && known) {
          // Oldest first so the last pop-up shown is the newest check-in
          records.filter((r) => !known.has(r._id)).reverse().forEach((r) => {
            announceCheckIn({
              id: recordUserId(r),
              name: r.userName,
              phone: r.userPhone || '',
              plan: r.plan || '',
              photo: r.photo || undefined,
              endDate: r.endDate || '',
              daysLeft: typeof r.daysLeft === 'number'
                ? r.daysLeft
                : (r.endDate ? getDaysLeft(r.endDate) : 0),
              status: r.status,
              paymentStatus: r.paymentStatus
            }, r.checkInTime);
          });
        }
        if (isToday) {
          // First load: remember existing check-ins without alerting for them
          if (!known) records.forEach((r) => alertedUserIdsRef.current.add(recordUserId(r)));
          knownRecordIdsRef.current = new Set(records.map((r) => r._id));
        }
        // Same answer as the list already on screen (nothing changed locally since): skip the
        // re-render and cache write. Any local change makes a new array, so it never matches.
        const sig = attendanceSignature(records);
        const shown = shownRef.current;
        const unchanged = !!shown && shown.date === dateStr && shown.sig === sig &&
          todayAttendanceRef.current === shown.records;
        if (!unchanged) queryClient.setQueryData(adminKeys.attendance(dateStr), records);
        // Don't paint another day's list if the admin switched dates mid-request
        if (dateStr === selectedDateRef.current) {
          if (!unchanged) {
            shownRef.current = { date: dateStr, sig, records };
            todayAttendanceRef.current = records;
            setTodayAttendance(records);
          }
          setLoadError(false);
        }
      } else if (dateStr === selectedDateRef.current) {
        setLoadError(true);
      }
    } catch (err: any) {
      console.error('Failed to load attendance:', err);
      if (seq === fetchSeqRef.current && dateStr === selectedDateRef.current) setLoadError(true);
    } finally {
      if (seq === fetchSeqRef.current) isFetchingAttendanceRef.current = false;
      if (!silent) setIsLoadingHistory(false);
    }
  };

  // Poll while visible (works on phones/tablets and serverless backends where SSE drops), and
  // refresh immediately when the tab / screen wakes up. Every POLL_FAST_MS while the live stream
  // is down; once it is connected (it pushes each check-in) only every POLL_LIVE_MS as a safety net.
  useEffect(() => {
    if (selectedDate !== toISTDateString(new Date())) return;
    const tick = (force: boolean) => {
      // Reception screens stay open overnight: at IST midnight move to the new day, otherwise the
      // screen keeps showing yesterday's list and never lists today's check-ins.
      const nowDate = toISTDateString(new Date());
      if (nowDate !== selectedDate) {
        knownRecordIdsRef.current = null;   // first load of the new day: don't alert for old rows
        alertedUserIdsRef.current = new Set(); // "one alert per member per day" starts over
        setSelectedDate(nowDate);
        return;
      }
      if (document.visibilityState === 'visible' && !isFetchingAttendanceRef.current) {
        const due = liveConnectedRef.current ? POLL_LIVE_MS : POLL_FAST_MS;
        if (force || Date.now() - lastFetchAtRef.current >= due - 250) fetchAttendance(selectedDate, true);
      }
    };
    // Checked every POLL_FAST_MS (Vercel skips SSE, so fast polling makes QR/PIN/fingerprint
    // check-ins appear near-instantly there); stops when the tab is hidden.
    const id = window.setInterval(() => tick(false), POLL_FAST_MS);
    const onWake = () => {
      if (document.visibilityState !== 'visible') return;
      tick(true);
      const ctx = audioCtxRef.current;
      if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
    };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', onWake);
    window.addEventListener('online', onWake);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', onWake);
      window.removeEventListener('online', onWake);
    };
  }, [selectedDate]);

  useEffect(() => {
    // Show this date's cached list right away (or empty), then refresh from the server
    setTodayAttendance(cachedRecords(selectedDate) ?? []);
    setLoadError(false);
    fetchAttendance(selectedDate);
  }, [selectedDate]);

  // Connect to SSE Live Stream for Real-Time Member Check-In Pop-Ups
  useEffect(() => {
    // Serverless hosts (Vercel) freeze/timeout SSE streams and don't share in-memory sseClients;
    // skip SSE on .vercel.app to avoid burning Fluid Provisioned Memory & CPU on 8s reconnect loops.
    if (API_BASE_URL.includes('.vercel.app')) return;

    let eventSource: EventSource | null = null;
    let reconnectTimeout: any = null;
    let cancelled = false;
    // Connect straight to the backend when it tells us its address (a forwarding host can hold
    // the stream back); if that is refused, use the usual API address
    let preferDirect = true;

    const connectSSE = async () => {
      try {
        // The live feed is staff-only. EventSource can't send headers, so we fetch a
        // 60-second, stream-only ticket and put that in the URL — never the session JWT.
        if (!useAuthStore.getState().isAuthenticated) return; // polling still keeps the list fresh
        const ticketRes = await apiClient('/api/attendance/stream-ticket', { method: 'POST' });
        if (cancelled) return;
        if (!ticketRes.ok) {
          if (ticketRes.status !== 401) reconnectTimeout = setTimeout(connectSSE, 8000);
          return;
        }
        const { ticket, streamBase } = await ticketRes.json();
        if (cancelled || !ticket) return;
        const direct = typeof streamBase === 'string' && /^https:\/\//.test(streamBase) ? streamBase : '';
        const streamUrl = `${preferDirect && direct ? direct : API_BASE_URL}/api/attendance/live-stream?ticket=${encodeURIComponent(ticket)}`;
        eventSource = new EventSource(streamUrl);
        let opened = false;
        eventSource.onopen = () => { opened = true; liveConnectedRef.current = true; };

        eventSource.onmessage = (event) => {
          try {
            if (!event.data) return;
            const payload = JSON.parse(event.data);
            if (payload.type === 'punch_deleted') {
              // Deleted on another screen: drop the row and its welcome card here too
              const uid = String(payload.userId?._id ?? payload.userId ?? '');
              setTodayAttendance((prev) => prev.filter((r) => r._id !== String(payload.attendanceId) && recordUserId(r) !== uid));
              setRecentScanResult((cur) => (cur && String(cur.user.id) === uid ? null : cur));
              alertedUserIdsRef.current.delete(uid);
              fetchAttendance(selectedDateRef.current, true);
              return;
            }
            if (payload.type === 'PENDING_PHOTO' && payload.userId && payload.pendingPhoto) {
              if (!canReviewPhotosRef.current) return;
              setPendingPhotos((prev) => [
                { userId: String(payload.userId), userName: payload.userName || 'Member', userPhone: payload.userPhone, pendingPhoto: payload.pendingPhoto },
                ...prev.filter((p) => p.userId !== String(payload.userId))
              ]);
              toast(`${payload.userName || 'A member'} added a kiosk photo. Approve it below.`);
              return;
            }
            // Someone tried to check themselves in and was refused (plan ended, join not
            // confirmed, paused): nothing was recorded, so the desk needs to see it
            if (payload.type === 'CHECK_IN_DENIED' && payload.user) {
              const entry = {
                key: `${payload.user.id}-${payload.at || Date.now()}`,
                userId: String(payload.user.id),
                name: payload.user.name || 'A member',
                photo: payload.user.photo || '',
                phone: payload.user.phone || '',
                message: payload.message || 'Couldn’t check in.',
                reason: String(payload.reason || ''),
                at: payload.at || new Date().toISOString(),
              };
              setDeniedAtDoor((prev) => [entry, ...prev.filter((d) => d.userId !== entry.userId)].slice(0, 5));
              if (soundEnabledRef.current) playSound('warning');
              return;
            }
            if (payload.type === 'CHECK_IN' && payload.user) {
              const liveUser = { ...payload.user, status: payload.status || payload.user.status };
              announceCheckIn(liveUser, payload.checkInTime);
              // Show the punch in Daily Punches instantly, then sync with the server
              const viewing = selectedDateRef.current;
              if (viewing === toISTDateString(new Date())) {
                setTodayAttendance((prev) => {
                  if (prev.some((r) => recordUserId(r) === String(liveUser.id))) return prev;
                  const optimistic: AttendanceRecord = {
                    _id: `live-${liveUser.id}`,
                    userId: String(liveUser.id),
                    userName: liveUser.name,
                    userPhone: liveUser.phone,
                    plan: liveUser.plan,
                    date: viewing,
                    checkInTime: new Date(payload.checkInTime || Date.now()).toISOString(),
                    status: liveUser.status,
                    paymentStatus: liveUser.paymentStatus,
                    method: payload.method || 'live'
                  };
                  return [optimistic, ...prev];
                });
              }
              fetchAttendance(selectedDateRef.current, true);
            }
          } catch (parseErr) {
            console.error('SSE JSON parse error:', parseErr);
          }
        };

        eventSource.onerror = () => {
          eventSource?.close();
          liveConnectedRef.current = false; // fast polling again until the stream is back
          if (cancelled) return;
          // The server ends every stream after a few minutes (and when the session changes):
          // a stream that was working reconnects at once with a fresh ticket. A stream that never
          // opened waits 8 seconds before trying again.
          if (!opened) preferDirect = !preferDirect; // try the other address next time
          reconnectTimeout = setTimeout(connectSSE, opened ? 1000 : 8000);
        };
      } catch (err) {
        console.error('SSE initialization error:', err);
        if (!cancelled) reconnectTimeout = setTimeout(connectSSE, 8000);
      }
    };

    connectSSE();

    return () => {
      cancelled = true;
      liveConnectedRef.current = false;
      if (eventSource) eventSource.close();
      if (reconnectTimeout) clearTimeout(reconnectTimeout);
    };
    // One stream for the screen's lifetime: reconnecting on every date change dropped live events
  }, []);

  // Handle Punch / Check-in API call
  const recordCheckIn = async (identifier: string, method: string = 'qr_scan'): Promise<boolean> => {
    try {
      const res = await apiClient('/api/attendance/check-in', {
        method: 'POST',
        body: JSON.stringify({ identifier, method })
      });

      const data = await res.json();

      if (!res.ok) {
        playSound('error');
        toast.error(data.message || 'Check-in failed');
        return false;
      }

      if (data.status === 'photo_required') {
        toast(`Face photo recommended for ${data.name || 'member'}`);
      }

      if (data.user) {
        // Admin's own scan alerts here; stop the poller from alerting again
        if (data.user.id) alertedUserIdsRef.current.add(String(data.user.id));
        setRecentScanResult({
          user: data.user,
          message: data.message,
          alreadyCheckedIn: data.alreadyCheckedIn,
          // The punch's own time: on a repeat scan that is when they first arrived, not now
          timestamp: data.data?.checkInTime ? new Date(data.data.checkInTime) : new Date()
        });

        if (data.user.status === 'expired') {
          playSound('error');
          toast.error(`${data.user.name}’s membership has ended. Ask them to renew`);
        } else if (data.user.status === 'expiring') {
          playSound('warning');
          {
          const d = Number(data.user.daysLeft);
          toast(d <= 0 ? `${data.user.name}'s membership ends today` : `${data.user.name}'s membership ends in ${d} ${d === 1 ? 'day' : 'days'}`);
        }
        } else {
          playSound('success');
          toast.success(data.alreadyCheckedIn ? `${data.user.name} already checked in today` : `${data.user.name} checked in`);
        }

        // Refresh the list on screen (read from the ref: this may run after a date change)
        fetchAttendance(selectedDateRef.current);
      }
    } catch (error: any) {
      playSound('error');
      toast.error(error.message || 'Check-in error');
      return false;
    }
    return true;
  };

  // Delete a specific attendance punch record (only deletes this punch, not user)
  const [punchToDelete, setPunchToDelete] = useState<AttendanceRecord | null>(null);
  const [isDeletingPunch, setIsDeletingPunch] = useState(false);
  const keepRef = useRef<HTMLButtonElement>(null);

  const confirmDeletePunch = async () => {
    if (!punchToDelete || isDeletingPunch) return;
    const punch = punchToDelete;
    const dateOfList = selectedDate;
    const snapshot = todayAttendance;

    // Optimistic: remove the row and close the dialog now; restore it if the server refuses
    setIsDeletingPunch(true);
    setTodayAttendance((prev) => prev.filter((p) => p._id !== punch._id));
    setPunchToDelete(null);

    try {
      const res = await apiClient(`/api/attendance/${punch._id}`, {
        method: 'DELETE'
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || 'Failed to delete attendance punch');
      toast.success(data.message || 'Check-in removed');
      // Clear recentScanResult if it was this user
      const uid = recordUserId(punch);
      setRecentScanResult((cur) => (cur && String(cur.user.id) === uid ? null : cur));
      alertedUserIdsRef.current.delete(uid); // a fresh check-in today should alert again
    } catch (err: any) {
      console.error('Delete punch error:', err);
      toast.error(err.message || 'Couldn’t remove the check-in. Try again.');
      if (dateOfList === selectedDateRef.current) setTodayAttendance(snapshot); // roll back
    } finally {
      setIsDeletingPunch(false);
      // Sync with the server either way (also overrides any poll that raced the delete)
      fetchAttendance(dateOfList, true);
    }
  };

  // stop() throws when the scanner isn't running; clear() when the element has gone
  const shutScanner = async (scanner: Html5Qrcode) => {
    try {
      await scanner.stop();
    } catch { /* not running */ }
    try {
      scanner.clear();
    } catch { /* already cleared */ }
  };

  // Start Camera QR Scanner
  const startScanner = async () => {
    if (startingCameraRef.current || scannerRef.current) return; // a double tap made two scanners
    startingCameraRef.current = true;
    cameraWantedRef.current = true;
    setIsStartingCamera(true);
    setCameraError(null);
    try {
      const { Html5Qrcode } = await import('html5-qrcode');
      if (!cameraWantedRef.current) return; // closed while the library loaded
      const scanner = new Html5Qrcode('qr-reader');

      await scanner.start(
        { facingMode: 'environment' },
        {
          fps: 10,
          qrbox: { width: 250, height: 250 },
          aspectRatio: 1.0
        },
        (decodedText) => {
          // Debounce repeated scans of the same code within 4 seconds
          const now = Date.now();
          if (
            decodedText === lastScannedCodeRef.current &&
            now - lastScanTimestampRef.current < 4000
          ) {
            return;
          }

          lastScannedCodeRef.current = decodedText;
          lastScanTimestampRef.current = now;

          // Extract User ID or Phone if QR contains URL or raw ID
          let identifier = decodedText.trim();
          if (identifier.includes('/verify/')) {
            identifier = identifier.split('/verify/').pop() || identifier;
          }

          recordCheckIn(identifier, 'qr_scan');
        },
        () => {
          // Frame error (no QR detected in frame) - ignore
        }
      );

      if (!cameraWantedRef.current) {
        // Closed (or left the page) while the camera was starting: turn it straight off
        await shutScanner(scanner);
        return;
      }
      scannerRef.current = scanner;
      setIsScanning(true);
    } catch (err: any) {
      console.error('Camera start error:', err);
      if (cameraWantedRef.current) setCameraError(err?.message || 'Could not access camera. Please allow camera permissions.');
      setIsScanning(false);
    } finally {
      startingCameraRef.current = false;
      setIsStartingCamera(false);
    }
  };

  // Stop Camera QR Scanner
  const stopScanner = async () => {
    cameraWantedRef.current = false; // also stops a start that is still in progress
    const scanner = scannerRef.current;
    scannerRef.current = null;
    if (scanner) await shutScanner(scanner);
    setIsScanning(false);
  };

  useEffect(() => {
    return () => {
      cameraWantedRef.current = false;
      const scanner = scannerRef.current;
      scannerRef.current = null;
      if (scanner) {
        try {
          scanner.stop().catch(() => {});
        } catch { /* not running */ }
      }
    };
  }, []);

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualQuery.trim() || isSubmittingManual) return;
    setIsSubmittingManual(true);
    try {
      // Keep what was typed when it failed, so it can be fixed and tried again
      if (await recordCheckIn(manualQuery.trim(), 'manual_punch')) setManualQuery('');
    } finally {
      setIsSubmittingManual(false);
    }
  };

  const exportToCSV = () => {
    if (todayAttendance.length === 0) {
      toast.error('No check-ins to download for this day');
      return;
    }

    // Quoted, and a leading = + - @ can't run as a spreadsheet formula
    const q = (v: string | number | undefined | null) => escapeCsvField(v);
    const headers = ['Sr No', 'Member Name', 'Phone', 'Plan', 'Check-In Time (IST)', 'Date', 'Status', 'Method'];
    const rows = todayAttendance.map((rec, i) => [
      i + 1,
      q(rec.userName),
      q(rec.userPhone),
      q(rec.plan ? getPlanLabel(rec.plan) : ''),
      q(formatTimeIST(rec.checkInTime)),
      q(rec.date),
      q((rec.status || '').toUpperCase()),
      q(rec.method)
    ]);

    const csvText = '\uFEFF' + [headers.join(','), ...rows.map(r => r.join(','))].join('\r\n');
    const url = URL.createObjectURL(new Blob([csvText], { type: 'text/csv;charset=utf-8' }));
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `${brand.name.replace(/[^a-z0-9]+/gi, '')}_Attendance_${selectedDate}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success(`Downloaded ${todayAttendance.length} check-ins`);
  };

  const todayIST = toISTDateString();

  const formatMethodLabel = (method?: string) => {
    const m = (method || '').toLowerCase();
    if (m.includes('fingerprint')) return 'Fingerprint';
    if (m === 'pin' || m.includes('_pin') || m.includes('pin_')) return 'PIN';
    if (m.includes('kiosk')) return 'Kiosk';
    if (m.includes('qr')) return 'QR Scan';
    if (m.includes('manual') || m.includes('desk') || m.includes('admin')) return 'Desk';
    return method ? method.replace(/_/g, ' ') : 'Check-In';
  };

  const enrichedAttendance = useMemo(() => {
    return todayAttendance.map((punch) => {
      const matchedUser = userById.get(recordUserId(punch)) || (punch.userPhone ? userByPhone.get(punch.userPhone) : undefined);

      let displayStatus = punch.status;
      let displayPaymentStatus: 'pending' | 'confirmed' | undefined = punch.paymentStatus;
      let displayPlan = punch.plan;

      // Past days keep what was recorded at the punch; only today reflects the live profile
      if (matchedUser && punch.date === todayIST) {
        if (matchedUser.endDate) {
          const daysLeft = getDaysLeft(matchedUser.endDate);
          if (daysLeft < 0) displayStatus = 'expired';
          else if (daysLeft <= 7) displayStatus = 'expiring';
          else displayStatus = 'active';
        }
        if (matchedUser.paymentStatus === 'pending' || matchedUser.paymentStatus === 'confirmed') {
          displayPaymentStatus = matchedUser.paymentStatus;
        }
        if (!displayPlan && matchedUser.plan) {
          displayPlan = matchedUser.plan;
        }
      }

      return {
        punch,
        matchedUser,
        displayStatus,
        displayPaymentStatus,
        displayPlan,
        methodLabel: formatMethodLabel(punch.method),
      };
    });
  }, [todayAttendance, userById, userByPhone, todayIST]);

  const statusCounts = useMemo(() => {
    const counts = { all: enrichedAttendance.length, active: 0, expiring: 0, expired: 0 };
    for (const item of enrichedAttendance) {
      if (item.displayStatus === 'active') counts.active++;
      else if (item.displayStatus === 'expiring') counts.expiring++;
      else if (item.displayStatus === 'expired') counts.expired++;
    }
    return counts;
  }, [enrichedAttendance]);

  const recentCheckIns = useMemo(() => {
    return [...enrichedAttendance]
      .sort((a, b) => new Date(b.punch.checkInTime).getTime() - new Date(a.punch.checkInTime).getTime())
      .slice(0, 5);
  }, [enrichedAttendance]);

  const filteredAttendance = useMemo(() => {
    const q = listSearch.trim().toLowerCase();
    return enrichedAttendance.filter((item) => {
      if (statusFilter !== 'all' && item.displayStatus !== statusFilter) return false;
      if (!q) return true;
      const planText = item.displayPlan ? getPlanLabel(item.displayPlan).toLowerCase() : '';
      return (
        item.punch.userName.toLowerCase().includes(q) ||
        (item.punch.userPhone || '').toLowerCase().includes(q) ||
        planText.includes(q) ||
        item.methodLabel.toLowerCase().includes(q)
      );
    });
  }, [enrichedAttendance, statusFilter, listSearch]);

  const isToday = selectedDate === todayIST;
  // Days left is only meaningful for today's register: past rows keep the status recorded at the punch
  const daysLeftFor = (item: { matchedUser?: User; punch: AttendanceRecord }) => {
    if (!isToday) return null;
    if (item.matchedUser?.endDate) return getDaysLeft(item.matchedUser.endDate);
    return typeof item.punch.daysLeft === 'number' ? item.punch.daysLeft : null;
  };
  const dayLabel = new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' })
    .format(new Date(`${selectedDate}T12:00:00+05:30`));

  const statusMark = (status: string, daysLeft?: number | null) => {
    if (status === 'expired') return <span className="chip chip-bad">Lapsed</span>;
    if (status === 'expiring') {
      return (
        <span className="chip chip-warn">
          {typeof daysLeft === 'number' && daysLeft >= 0
            ? daysLeft === 0 ? 'Ends today' : `Ends in ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'}`
            : 'Ending soon'}
        </span>
      );
    }
    return <span className="chip chip-ok">Current</span>;
  };

  const filters = [
    { id: 'all' as const, label: 'All', count: statusCounts.all },
    { id: 'active' as const, label: 'Current', count: statusCounts.active },
    { id: 'expiring' as const, label: 'Ending soon', count: statusCounts.expiring },
    { id: 'expired' as const, label: 'Lapsed', count: statusCounts.expired },
  ];

  // Arrivals per hour (IST), for the "how busy" chart: 5 am to 10 pm, wider if someone came earlier or later
  const hourly = useMemo(() => {
    const byHour = new Array(24).fill(0) as number[];
    const hourOf = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' });
    for (const { punch } of enrichedAttendance) {
      const t = new Date(punch.checkInTime);
      if (Number.isNaN(t.getTime())) continue;
      const h = Number(hourOf.format(t)) % 24;
      byHour[h] += 1;
    }
    let first = 5; let last = 22;
    byHour.forEach((n, h) => { if (n > 0) { first = Math.min(first, h); last = Math.max(last, h); } });
    const hours = [] as { h: number; n: number }[];
    for (let h = first; h <= last; h++) hours.push({ h, n: byHour[h] });
    const max = Math.max(1, ...hours.map((x) => x.n));
    const peak = hours.reduce((best, x) => (x.n > best.n ? x : best), { h: -1, n: 0 });
    return { hours, max, peak };
  }, [enrichedAttendance]);
  const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'am' : 'pm'}`;
  const nowHour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date())) % 24;

  const DENIED_REASON: Record<string, string> = { ENDED: 'Plan ended', FROZEN: 'Paused', NOT_APPROVED: 'Join not confirmed', NOT_FOUND: 'Not found' };

  const iconBtn = 'inline-flex h-10 w-10 items-center justify-center rounded-[10px] border border-slate-200 bg-white text-slate-600 shadow-sm transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-40';
  const rowBtn = 'inline-flex h-9 w-9 items-center justify-center rounded-[8px] text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900';

  const toggleTerminal = () => {
    if (showTerminal) {
      stopScanner();
      setShowTerminal(false);
    } else {
      setShowTerminal(true);
    }
  };

  const scan = recentScanResult;
  const scanTone = scan?.user.status === 'expired' ? 'bad' : scan?.user.status === 'expiring' ? 'warn' : 'ok';
  const scanUser = scan ? findUser(String(scan.user.id), scan.user.phone) : undefined;
  const avatarFor = (name: string, photo?: string | null, size = 'h-9 w-9') => (photo
    ? <img src={getPhotoUrl(photo)} alt="" onError={handleImageError} className={`${size} shrink-0 rounded-full object-cover`} />
    : <span aria-hidden="true" className={`avatar ${size}`}>{(name || '?').trim().split(/\s+/).map((w) => w.charAt(0)).slice(0, 2).join('').toUpperCase()}</span>);

  return (
    <div className="enter space-y-5 pb-12">
      {/* Heading and desk controls */}
      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-[22px] font-semibold text-slate-900">Attendance</h1>
          <p className="mt-1 flex items-center gap-2 text-[14px] text-slate-500">
            {isToday && <span className="live-dot" aria-hidden="true" />}
            {isToday ? `Today, ${dayLabel}` : dayLabel}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-[13px] text-slate-500">
            <span className="sr-only">Date</span>
            <input
              type="date"
              value={selectedDate}
              max={todayIST}
              onChange={(e) => { const v = e.target.value; if (v && v <= todayIST) setSelectedDate(v); }}
              className="input-field !min-h-10 h-10 px-3 text-[14px] tabular-nums"
            />
          </label>
          {!isToday && (
            <button type="button" onClick={() => setSelectedDate(todayIST)} className="h-10 rounded-[10px] px-3 text-[14px] font-semibold text-brand-700 hover:bg-brand-500/10">
              Back to today
            </button>
          )}
          <button type="button" onClick={exportToCSV} title="Download this day as CSV" aria-label="Download this day as CSV" className={iconBtn}>
            <Download size={17} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-pressed={soundEnabled}
            onClick={() => {
              const next = !soundEnabled;
              soundEnabledRef.current = next;
              setSoundEnabled(next);
              if (next) playSound('success');
            }}
            title={soundEnabled ? 'Chime on' : 'Chime off'}
            aria-label="Chime on check-in"
            className={iconBtn}
          >
            {soundEnabled ? <Volume2 size={17} aria-hidden="true" /> : <VolumeX size={17} aria-hidden="true" />}
          </button>
          <button type="button" onClick={() => fetchAttendance(selectedDate)} title="Refresh" aria-label="Refresh attendance" className={iconBtn}>
            <RefreshCw size={17} className={isLoadingHistory ? 'animate-spin' : ''} aria-hidden="true" />
          </button>
          {isOwner && <KioskSetup />}
          <button type="button" onClick={toggleTerminal} aria-expanded={showTerminal} aria-controls={showTerminal ? 'checkin-terminal' : undefined}
            className={`${showTerminal ? 'btn-outline' : 'btn-primary'} press inline-flex min-h-10 items-center gap-2 px-4 text-[14px]`}>
            {showTerminal ? <X size={16} aria-hidden="true" /> : <QrCode size={16} aria-hidden="true" />}
            {showTerminal ? 'Close check-in' : 'Check in a member'}
          </button>
        </div>
      </header>

      {/* Refused at the door: the member is standing there, so offer the desk's choice */}
      {deniedAtDoor.length > 0 && (
        <section aria-labelledby="deniedH" className="desk-card enter overflow-hidden border-rose-200" aria-live="polite">
          <div className="flex items-center gap-3 border-b border-rose-100 bg-rose-50 px-4 py-3">
            <AlertTriangle size={18} aria-hidden="true" className="shrink-0 text-rose-600" />
            <div className="min-w-0">
              <h2 id="deniedH" className="text-[15px] font-semibold text-slate-900">
                {deniedAtDoor.length === 1 ? 'Someone at the door couldn’t check in' : `${deniedAtDoor.length} people at the door couldn’t check in`}
              </h2>
              <p className="text-[13px] text-slate-600">Nothing was recorded. Talk to them, then let them in or dismiss.</p>
            </div>
          </div>
          <ul>
            {deniedAtDoor.map((d) => (
              <li key={d.key} className="desk-row flex-wrap">
                {avatarFor(d.name, d.photo, 'h-10 w-10')}
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-[14px] font-semibold text-slate-900">
                    {d.name}
                    {DENIED_REASON[d.reason] && <span className="chip chip-bad">{DENIED_REASON[d.reason]}</span>}
                    <span className="font-normal tabular-nums text-slate-500">{formatTimeIST(d.at)}</span>
                  </p>
                  <p className="text-[13px] text-slate-600">{d.message}</p>
                </div>
                <div className="flex gap-2">
                  {/* A paused membership is resumed first (that adds its days back), not let in */}
                  {d.reason !== 'FROZEN' && (
                    <button type="button" className="btn-outline press min-h-10 px-3 text-[13px]"
                      onClick={async () => { if (await recordCheckIn(d.userId, 'manual_punch')) setDeniedAtDoor((p) => p.filter((x) => x.key !== d.key)); }}>
                      Let in anyway
                    </button>
                  )}
                  <button type="button" aria-label={`Dismiss ${d.name}`} className="min-h-10 rounded-[10px] px-3 text-[13px] font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                    onClick={() => setDeniedAtDoor((p) => p.filter((x) => x.key !== d.key))}>
                    Dismiss
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* First-time kiosk photos waiting for a staff decision */}
      {canReviewPhotos && pendingPhotos.length > 0 && (
        <section aria-labelledby="photosH" className="desk-card enter">
          <div className="desk-card-head flex flex-wrap items-center gap-x-3 gap-y-1">
            <h2 id="photosH">
              {pendingPhotos.length === 1 ? 'A kiosk photo needs your approval' : `${pendingPhotos.length} kiosk photos need your approval`}
            </h2>
            <span className="chip chip-warn">Waiting</span>
            <p className="w-full">Approved photos become the member's profile picture and are used to recognise them at the desk.</p>
          </div>
          <ul className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
            {pendingPhotos.map((item) => (
              <li key={item.userId} className="flex items-center gap-3 rounded-[12px] border border-slate-200 p-3">
                <img src={item.pendingPhoto} alt={`Kiosk photo of ${item.userName}`} className="h-14 w-14 shrink-0 rounded-[10px] object-cover" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-semibold text-slate-900">{item.userName}</p>
                  {item.userPhone && <p className="text-xs tabular-nums text-slate-500">{item.userPhone}</p>}
                  <div className="mt-1.5 flex gap-2">
                    <button type="button" disabled={photoActionBusy[item.userId]} onClick={() => handlePhotoDecision(item.userId, 'approve')} className="btn-primary !min-h-9 px-3 text-[13px] disabled:opacity-50">
                      Approve
                    </button>
                    <button type="button" disabled={photoActionBusy[item.userId]} onClick={() => handlePhotoDecision(item.userId, 'reject')} className="btn-outline !min-h-9 px-3 text-[13px] text-rose-600 disabled:opacity-50">
                      Reject
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p role="status" aria-atomic="true" className="sr-only">
        {scan
          ? `${scan.user.name}: ${scan.user.status === 'expired' ? 'membership lapsed' : scan.user.status === 'expiring' ? 'membership ending soon' : 'membership current'}${scan.user.paymentStatus === 'pending' ? ', payment due' : ''}. ${scan.alreadyCheckedIn ? 'Already in since' : 'Checked in at'} ${formatTimeIST(scan.timestamp)}.`
          : ''}
      </p>

      {/* The day at a glance: headcount, how busy by hour, and who needs a word at the desk */}
      <section aria-label="Check-ins by membership" className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-1">
          <div className="desk-card desk-kpi">
            <p className="k">{isToday ? 'Checked in today' : 'Checked in that day'} {isToday && <span className="live-dot" aria-hidden="true" />}</p>
            <p className="v">{statusCounts.all}</p>
            <p className="s">{statusCounts.all === 1 ? 'check-in' : 'check-ins'} {isToday ? 'so far today' : 'that day'}</p>
          </div>
          <div className="desk-card desk-kpi">
            <p className="k">Need a word at the desk</p>
            <p className="v">{statusCounts.expiring + statusCounts.expired}</p>
            <p className="s">
              {statusCounts.expired > 0 || statusCounts.expiring > 0
                ? `${statusCounts.expired} lapsed · ${statusCounts.expiring} ending soon`
                : 'Everyone who came in is current'}
            </p>
          </div>
        </div>
        <div className="desk-card p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-[15px] font-semibold text-slate-900">How busy, by hour</h2>
            <p className="text-[13px] text-slate-500">
              {hourly.peak.n > 0 ? <>Busiest at <b className="font-semibold text-slate-700">{hourLabel(hourly.peak.h)}</b> · {hourly.peak.n} {hourly.peak.n === 1 ? 'arrival' : 'arrivals'}</> : 'No arrivals yet'}
            </p>
          </div>
          <div className="desk-hours mt-4" role="img" aria-label={hourly.peak.n > 0 ? `Arrivals by hour. Busiest at ${hourLabel(hourly.peak.h)} with ${hourly.peak.n}.` : 'No arrivals yet'}>
            {hourly.hours.map(({ h, n }) => (
              <div key={h} className="desk-hour" title={`${hourLabel(h)}: ${n} ${n === 1 ? 'arrival' : 'arrivals'}`}>
                <span className={`desk-hour-bar ${isToday && h === nowHour ? 'is-now' : ''} ${n === 0 ? 'is-zero' : ''}`} style={{ height: `${Math.max(n ? 8 : 3, (n / hourly.max) * 100)}%` }}>
                  {n > 0 && <span className="desk-hour-n">{n}</span>}
                </span>
                <span className="desk-hour-l">{h % 3 === 0 ? hourLabel(h).replace(' ', '') : ''}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-12">
        {/* Left: terminal, last scan, live feed */}
        <div className={`space-y-5 xl:col-span-5 ${!showTerminal && !scan ? 'hidden xl:block' : ''}`}>
          {showTerminal && (
            <section id="checkin-terminal" aria-labelledby="terminalH" className="desk-card enter overflow-hidden">
              <div className="desk-card-head">
                <h2 id="terminalH">Check in</h2>
                <p>Scan the member's pass, or type their phone number</p>
              </div>
              <div className="desk-card-body space-y-4">
                <div className="relative flex min-h-[240px] items-center justify-center overflow-hidden rounded-[12px] border border-slate-200 bg-ink">
                  <div id="qr-reader" className="w-full max-w-[400px] overflow-hidden"></div>
                  {!isScanning && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-50 p-6 text-center">
                      <span aria-hidden="true" className="empty-icon"><Camera size={22} /></span>
                      <p className="text-[14px] font-semibold text-slate-900">The camera is off.</p>
                      <p className="mt-1 max-w-xs text-[13px] text-slate-500">Turn it on and hold the member's pass up to it. Check-ins are recorded as soon as the code is read.</p>
                      <button type="button" onClick={startScanner} disabled={isStartingCamera} aria-busy={isStartingCamera} className="btn-primary press mt-4 inline-flex items-center gap-2 px-4 disabled:opacity-70">
                        {isStartingCamera ? <span className="btn-spinner" aria-hidden="true" /> : <Camera size={15} aria-hidden="true" />}
                        {isStartingCamera ? 'Starting camera…' : 'Turn on camera'}
                      </button>
                    </div>
                  )}
                  {isScanning && (
                    <button type="button" onClick={stopScanner} className="absolute right-2 top-2 inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-white/95 px-3 text-[13px] font-semibold text-slate-900 shadow-sm hover:bg-white">
                      <XCircle size={14} aria-hidden="true" /> Stop camera
                    </button>
                  )}
                </div>
                {cameraError && (
                  <p role="alert" className="desk-note is-bad text-[13px]">
                    {cameraError}
                  </p>
                )}

                <form onSubmit={handleManualSubmit}>
                  <label htmlFor="manual-checkin" className="desk-label">Phone number or member ID</label>
                  <div className="flex gap-2">
                    <input
                      id="manual-checkin"
                      type="text"
                      inputMode="text"
                      autoComplete="off"
                      spellCheck={false}
                      value={manualQuery}
                      onChange={(e) => setManualQuery(e.target.value)}
                      placeholder="e.g. 98765 43210"
                      className="input-field h-11 min-w-0 flex-1 px-3 text-[15px] tabular-nums"
                    />
                    <button type="submit" disabled={isSubmittingManual || !manualQuery.trim()} className="btn-primary press inline-flex shrink-0 items-center gap-2 px-4 disabled:opacity-50">
                      {isSubmittingManual ? <span className="btn-spinner" aria-hidden="true" /> : <UserCheck size={15} aria-hidden="true" />}
                      Check in
                    </button>
                  </div>
                </form>
              </div>
            </section>
          )}

          {/* The last scan: a pass the desk can verify at a glance */}
          {scan && (
            <section aria-labelledby="lastScanH" className="enter">
              <h2 id="lastScanH" className="sr-only">Last scan</h2>
              <div className="desk-card relative overflow-hidden">
                <div className={`flex items-center gap-2 px-4 py-2 text-[13px] font-semibold ${scanTone === 'bad' ? 'bg-rose-50 text-rose-700' : scanTone === 'warn' ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'}`}>
                  {scanTone === 'bad' ? <AlertTriangle size={15} aria-hidden="true" /> : <UserCheck size={15} aria-hidden="true" />}
                  {scan.alreadyCheckedIn ? 'Already checked in today' : scanTone === 'bad' ? 'Checked in, but the membership has lapsed' : 'Checked in'}
                </div>
                <div className="flex items-start gap-4 p-4">
                  <img src={getPhotoUrl(scan.user.photo || '')} alt="" onError={handleImageError} className="h-20 w-20 shrink-0 rounded-[12px] object-cover" />
                  <div className="min-w-0 flex-1">
                    {onSelectUser && scanUser ? (
                      <button type="button" onClick={() => onSelectUser(scanUser)} className="block max-w-full text-left text-[18px] font-semibold text-slate-900 after:absolute after:inset-0 after:content-[''] hover:underline hover:underline-offset-4">
                        <span className="block truncate">{scan.user.name}</span>
                      </button>
                    ) : (
                      <p className="truncate text-[18px] font-semibold text-slate-900">{scan.user.name}</p>
                    )}
                    <p className="mt-0.5 truncate text-[13px] text-slate-500">
                      <span className="tabular-nums">{formatPhoneDisplay(scan.user.phone) || '–'}</span> · {getPlanLabel(scan.user.plan)}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {statusMark(scan.user.status, scan.user.daysLeft)}
                      {scan.user.paymentStatus === 'pending' && <span className="chip chip-warn">Payment due</span>}
                    </div>
                  </div>
                </div>
                <dl className="grid grid-cols-2 gap-3 border-t border-slate-100 px-4 py-3 text-[13px]">
                  <div>
                    <dt className="text-slate-500">Membership ends</dt>
                    <dd className="font-semibold tabular-nums text-slate-900">{formatDateDMY(scan.user.endDate)}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">{scan.alreadyCheckedIn ? 'Already in since' : 'Checked in'}</dt>
                    <dd className="font-semibold tabular-nums text-slate-900">{formatTimeIST(scan.timestamp)}</dd>
                  </div>
                </dl>
              </div>
            </section>
          )}

          <section aria-labelledby="latestH" className="desk-card hidden xl:block">
            <div className="desk-card-head flex items-center justify-between gap-3">
              <h2 id="latestH" className="flex items-center gap-2">{isToday && <span className="live-dot" aria-hidden="true" />} Latest arrivals</h2>
              {isToday && <span className="text-[12.5px] text-slate-500">Updates by itself</span>}
            </div>
            {recentCheckIns.length === 0 ? (
              <p className="px-4 py-8 text-center text-[13px] text-slate-500">
                {isToday ? 'No one has checked in yet today.' : `No check-ins on ${formatDateDMY(selectedDate)}.`}
              </p>
            ) : (
              <ol className="py-1">
                {recentCheckIns.map((item, idx) => (
                  <li key={item.punch._id || `recent-${idx}`} className="desk-row relative hover:bg-slate-50">
                    {avatarFor(item.punch.userName, item.matchedUser?.photo || item.punch.photo, 'h-8 w-8')}
                    <span className="min-w-0 flex-1">
                      {onSelectUser && item.matchedUser ? (
                        <button type="button" onClick={() => onSelectUser(item.matchedUser!)} className="block max-w-full text-left text-[14px] font-semibold text-slate-900 after:absolute after:inset-0 after:content-[''] hover:underline hover:underline-offset-4">
                          <span className="block truncate">{item.punch.userName}</span>
                        </button>
                      ) : (
                        <span className="block truncate text-[14px] font-semibold text-slate-900">{item.punch.userName}</span>
                      )}
                      <span className="block truncate text-xs text-slate-500">{item.methodLabel}</span>
                    </span>
                    {statusMark(item.displayStatus, daysLeftFor(item))}
                    <time dateTime={item.punch.checkInTime} className="w-[4.25rem] shrink-0 whitespace-nowrap text-right text-[12.5px] tabular-nums text-slate-500">{formatTimeIST(item.punch.checkInTime)}</time>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>

        {/* Right: the day's register */}
        <section aria-labelledby="registerH" className="desk-card overflow-hidden xl:col-span-7">
          <div className="flex flex-col gap-3 border-b border-slate-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-baseline gap-2">
              <h2 id="registerH" className="text-[15px] font-semibold text-slate-900">Register</h2>
              <p className="text-[13px] tabular-nums text-slate-500">
                {filteredAttendance.length}
                {filteredAttendance.length !== enrichedAttendance.length && <> of {enrichedAttendance.length}</>}
              </p>
            </div>
            <label className="relative block sm:w-60">
              <span className="sr-only">Filter the register</span>
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input
                type="search"
                value={listSearch}
                onChange={(e) => setListSearch(e.target.value)}
                placeholder="Name, phone, plan or method"
                spellCheck={false}
                className="input-field !min-h-10 h-10 w-full pl-9 pr-3 text-[13.5px] [&::-webkit-search-cancel-button]:appearance-none"
              />
            </label>
          </div>
          <div className="overflow-x-auto border-b border-slate-100 px-4 py-2.5">
            <div role="group" aria-label="Filter check-ins" className="segmented">
              {filters.map((f) => {
                const active = statusFilter === f.id;
                const tone = f.id === 'expired' && f.count > 0 ? 'text-rose-600' : f.id === 'expiring' && f.count > 0 ? 'text-amber-600' : 'text-slate-500';
                return (
                  <button key={f.id} type="button" aria-pressed={active} onClick={() => setStatusFilter(f.id)} className="whitespace-nowrap">
                    {f.label} <span className={`ml-1 tabular-nums ${tone}`}>{f.count}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="xl:max-h-[680px] xl:overflow-y-auto">
            {loadError && enrichedAttendance.length === 0 && !isLoadingHistory ? (
              <div role="alert" className="empty">
                <span className="empty-icon" aria-hidden="true"><AlertTriangle size={20} /></span>
                <b>The register didn’t load.</b>
                <p className="text-[13px]">Check the connection and try again.</p>
                <button type="button" onClick={() => fetchAttendance(selectedDate)} className="btn-primary press mt-3 inline-flex items-center gap-2 px-4">
                  <RefreshCw size={15} aria-hidden="true" /> Retry
                </button>
              </div>
            ) : isLoadingHistory && !cachedRecords(selectedDate) ? (
              <div role="status" className="space-y-1 p-4">
                <span className="sr-only">Loading the register</span>
                {[0, 1, 2, 3, 4].map((i) => (
                  <div key={i} aria-hidden="true" className="flex items-center gap-3 py-2">
                    <span className="skeleton h-9 w-9 rounded-full" />
                    <span className="flex-1 space-y-1.5"><span className="skeleton block h-3.5 w-40" /><span className="skeleton block h-3 w-56 max-w-full" /></span>
                    <span className="skeleton h-5 w-16" />
                  </div>
                ))}
              </div>
            ) : filteredAttendance.length === 0 ? (
              <div className="empty">
                <span className="empty-icon" aria-hidden="true"><UserCheck size={20} /></span>
                <b>
                  {enrichedAttendance.length === 0
                    ? (isToday ? 'No check-ins yet today.' : `No check-ins were recorded on ${formatDateDMY(selectedDate)}.`)
                    : 'No check-ins match this filter.'}
                </b>
                {enrichedAttendance.length === 0 && isToday && (
                  <p className="max-w-sm text-[13px]">Members show up here as they check in at the kiosk, with the app or at the desk.</p>
                )}
                {enrichedAttendance.length === 0 && isToday && !showTerminal && (
                  <button type="button" onClick={() => setShowTerminal(true)} className="btn-outline press mt-3 px-4 text-[14px]">
                    Check someone in at the desk
                  </button>
                )}
                {enrichedAttendance.length > 0 && (
                  <button type="button" onClick={() => { setStatusFilter('all'); setListSearch(''); }} className="btn-outline press mt-3 px-4 text-[14px]">
                    Show the whole register
                  </button>
                )}
              </div>
            ) : (
              <ol>
                {filteredAttendance.map((item, i) => {
                  const { punch, matchedUser, displayStatus, displayPaymentStatus, displayPlan, methodLabel } = item;
                  return (
                    <li key={punch._id || i} className="group relative grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-b border-slate-100 px-4 py-3 last:border-b-0 hover:bg-slate-50 sm:grid-cols-[auto_minmax(0,1fr)_auto_4.5rem_auto]">
                      {avatarFor(punch.userName, matchedUser?.photo || punch.photo)}
                      <span className="min-w-0">
                        {onSelectUser && matchedUser ? (
                          <button type="button" onClick={() => onSelectUser(matchedUser)} className="block max-w-full text-left text-[14px] font-semibold text-slate-900 after:absolute after:inset-0 after:content-[''] hover:underline hover:underline-offset-4">
                            <span className="block truncate">{punch.userName}</span>
                          </button>
                        ) : (
                          <span className="block truncate text-[14px] font-semibold text-slate-900">{punch.userName}</span>
                        )}
                        <span className="block text-xs text-slate-500 sm:truncate">
                          <span className="tabular-nums">{formatPhoneDisplay(punch.userPhone) || 'No phone'}</span>
                          {' · '}{displayPlan ? getPlanLabel(displayPlan) : 'No plan'}{' · '}{methodLabel}
                          <time dateTime={punch.checkInTime} className="tabular-nums sm:hidden">{' · '}{formatTimeIST(punch.checkInTime)}</time>
                        </span>
                      </span>
                      <span className="col-start-2 row-start-2 flex flex-wrap gap-1.5 sm:col-start-auto sm:row-start-auto sm:justify-end">
                        {statusMark(displayStatus, daysLeftFor(item))}
                        {displayPaymentStatus === 'pending' && <span className="chip chip-warn">Payment due</span>}
                      </span>
                      <time dateTime={punch.checkInTime} className="hidden whitespace-nowrap text-right text-[13px] tabular-nums text-slate-500 sm:block">{formatTimeIST(punch.checkInTime)}</time>
                      {canRemoveCheckIn ? (
                      <button
                        type="button"
                        onClick={() => setPunchToDelete(punch)}
                        aria-label={`Remove ${punch.userName}'s check-in at ${formatTimeIST(punch.checkInTime)}`}
                        title="Remove this check-in"
                        className={`${rowBtn} relative z-10 col-start-3 row-span-2 row-start-1 hover:!bg-rose-50 hover:!text-rose-600 sm:col-start-auto sm:row-span-1 sm:row-start-auto sm:opacity-60 sm:group-hover:opacity-100 sm:focus-visible:opacity-100`}
                      >
                        <Trash2 size={15} aria-hidden="true" />
                      </button>
                      ) : <span className="hidden sm:block" />}
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        </section>
      </div>

      {/* Remove a check-in */}
      {punchToDelete && (
        <SheetDialog
          layer="question"
          title="Remove this check-in?"
          onRequestClose={() => { if (!isDeletingPunch) setPunchToDelete(null); }}
          initialFocusRef={keepRef}
          describedBy="delPunchD"
          footer={
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button ref={keepRef} type="button" onClick={() => setPunchToDelete(null)} disabled={isDeletingPunch} className="btn-outline min-h-11 px-4">
                Keep it
              </button>
              <button type="button" onClick={confirmDeletePunch} disabled={isDeletingPunch} className="btn-danger inline-flex min-h-11 items-center justify-center gap-2 px-5">
                {isDeletingPunch ? <span className="btn-spinner" aria-hidden="true" /> : <Trash2 size={14} aria-hidden="true" />}
                {isDeletingPunch ? 'Removing…' : 'Remove check-in'}
              </button>
            </div>
          }
        >
          <p id="delPunchD" className="text-[14px] leading-relaxed text-slate-600">
            <span className="font-semibold text-slate-900">{punchToDelete.userName}</span>, checked in at{' '}
            <span className="font-semibold tabular-nums text-slate-900">{formatTimeIST(punchToDelete.checkInTime)}</span> on{' '}
            <span className="font-semibold tabular-nums text-slate-900">{formatDateDMY(punchToDelete.date)}</span>.
            Only this check-in is removed; the member and their membership are not touched.
          </p>
        </SheetDialog>
      )}
    </div>
  );
};

export default AttendanceSection;
