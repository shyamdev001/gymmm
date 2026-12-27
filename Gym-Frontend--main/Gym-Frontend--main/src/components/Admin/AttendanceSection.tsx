import React, { useState, useEffect, useRef, useMemo } from 'react';
// Scanner library (~330KB) is loaded only when the camera is started
import type { Html5Qrcode } from 'html5-qrcode';
import { useQueryClient } from '@tanstack/react-query';
import { adminKeys } from '../../hooks/useAdminData';
import { useSessionState } from '../../hooks/useSessionState';
import StatusMark from '../pictogram/StatusMark';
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
  X
} from 'lucide-react';
import toast from 'react-hot-toast';
import { apiClient } from '../../utils/apiClient';
import { useAuthStore } from '../../store/useAuthStore';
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
  const [photoActionBusy, setPhotoActionBusy] = useState<Record<string, boolean>>({});

  // Load photos already waiting (the live feed only announces new ones)
  useEffect(() => {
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
  }, []);

  const handlePhotoDecision = async (userId: string, decision: 'approve' | 'reject') => {
    setPhotoActionBusy((prev) => ({ ...prev, [userId]: true }));
    try {
      const res = await apiClient(`/api/attendance/${decision}-photo/${userId}`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || `Failed to ${decision} photo`);
      toast.success(data.message || `Photo ${decision}d`);
      setPendingPhotos((prev) => prev.filter((p) => p.userId !== userId));
    } catch (err: any) {
      toast.error(err.message || `Failed to ${decision} photo`);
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
      message: `Check-In Confirmed (${(user.status || 'active').toUpperCase()})`,
      alreadyCheckedIn: false,
      timestamp: new Date(checkInTime || Date.now())
    });
    if (user.status === 'expired') {
      playSound('error');
      toast.error(`${user.name}'s Subscription is EXPIRED!`);
    } else if (user.status === 'expiring') {
      playSound('warning');
      toast(`${user.name}'s plan expires soon!`);
    } else {
      playSound('success');
      toast.success(`Member Check-In: ${user.name}`);
    }
  };

  const fetchAttendance = async (dateStr: string, silent = false) => {
    const seq = ++fetchSeqRef.current;
    isFetchingAttendanceRef.current = true;
    try {
      // cache:'no-store' + _= below are deliberate: this is a 5s live poll and must bypass
      // HTTP/service-worker caches. The React Query cache only avoids the blank reload on revisit.
      if (!silent) setIsLoadingHistory(true);
      const res = await apiClient(`/api/attendance/today?date=${dateStr}&_=${Date.now()}`, {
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
        queryClient.setQueryData(adminKeys.attendance(dateStr), records);
        // Don't paint another day's list if the admin switched dates mid-request
        if (dateStr === selectedDateRef.current) setTodayAttendance(records);
      }
    } catch (err: any) {
      console.error('Failed to load attendance:', err);
    } finally {
      if (seq === fetchSeqRef.current) isFetchingAttendanceRef.current = false;
      if (!silent) setIsLoadingHistory(false);
    }
  };

  // Poll every 5s while visible (works on phones/tablets and serverless backends where SSE drops),
  // and refresh immediately when the tab / screen wakes up.
  useEffect(() => {
    if (selectedDate !== toISTDateString(new Date())) return;
    const tick = () => {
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
        fetchAttendance(selectedDate, true);
      }
    };
    // Poll every 3s while the Attendance Desk tab is visible (Vercel skips SSE, so fast
    // polling makes QR/PIN/fingerprint check-ins appear near-instantly; stops when hidden).
    const id = window.setInterval(tick, 3000);
    const onWake = () => {
      if (document.visibilityState !== 'visible') return;
      tick();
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
        const { ticket } = await ticketRes.json();
        if (cancelled || !ticket) return;
        const streamUrl = `${API_BASE_URL}/api/attendance/live-stream?ticket=${encodeURIComponent(ticket)}`;
        eventSource = new EventSource(streamUrl);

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
              setPendingPhotos((prev) => [
                { userId: String(payload.userId), userName: payload.userName || 'Member', userPhone: payload.userPhone, pendingPhoto: payload.pendingPhoto },
                ...prev.filter((p) => p.userId !== String(payload.userId))
              ]);
              toast(`${payload.userName || 'Member'} submitted a first-time kiosk photo for approval.`);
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
          if (cancelled) return;
          // Attempt automatic reconnection after 8 seconds
          reconnectTimeout = setTimeout(connectSSE, 8000);
        };
      } catch (err) {
        console.error('SSE initialization error:', err);
        if (!cancelled) reconnectTimeout = setTimeout(connectSSE, 8000);
      }
    };

    connectSSE();

    return () => {
      cancelled = true;
      if (eventSource) eventSource.close();
      if (reconnectTimeout) clearTimeout(reconnectTimeout);
    };
    // One stream for the screen's lifetime: reconnecting on every date change dropped live events
  }, []);

  // Handle Punch / Check-in API call
  const recordCheckIn = async (identifier: string, method: string = 'qr_scan') => {
    try {
      const res = await apiClient('/api/attendance/check-in', {
        method: 'POST',
        body: JSON.stringify({ identifier, method })
      });

      const data = await res.json();

      if (!res.ok) {
        playSound('error');
        toast.error(data.message || 'Check-in failed');
        return;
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
          toast.error(`${data.user.name}'s Subscription is EXPIRED`);
        } else if (data.user.status === 'expiring') {
          playSound('warning');
          {
          const d = Number(data.user.daysLeft);
          toast(d <= 0 ? `${data.user.name}'s membership ends today` : `${data.user.name}'s membership ends in ${d} ${d === 1 ? 'day' : 'days'}`);
        }
        } else {
          playSound('success');
          toast.success(data.alreadyCheckedIn ? `${data.user.name} already checked in today` : `Welcome, ${data.user.name}!`);
        }

        // Refresh today's list
        fetchAttendance(selectedDate);
      }
    } catch (error: any) {
      playSound('error');
      toast.error(error.message || 'Check-in error');
    }
  };

  // Delete a specific attendance punch record (only deletes this punch, not user)
  const [punchToDelete, setPunchToDelete] = useState<AttendanceRecord | null>(null);
  const [isDeletingPunch, setIsDeletingPunch] = useState(false);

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
      toast.success(data.message || 'Attendance punch deleted');
      // Clear recentScanResult if it was this user
      const uid = recordUserId(punch);
      setRecentScanResult((cur) => (cur && String(cur.user.id) === uid ? null : cur));
      alertedUserIdsRef.current.delete(uid); // a fresh check-in today should alert again
    } catch (err: any) {
      console.error('Delete punch error:', err);
      toast.error(err.message || 'Error deleting punch record');
      if (dateOfList === selectedDate) setTodayAttendance(snapshot); // roll back
    } finally {
      setIsDeletingPunch(false);
      // Sync with the server either way (also overrides any poll that raced the delete)
      fetchAttendance(dateOfList, true);
    }
  };

  // Start Camera QR Scanner
  const startScanner = async () => {
    setCameraError(null);
    try {
      const { Html5Qrcode } = await import('html5-qrcode');
      const scanner = new Html5Qrcode('qr-reader');
      scannerRef.current = scanner;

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

      setIsScanning(true);
    } catch (err: any) {
      console.error('Camera start error:', err);
      setCameraError(err.message || 'Could not access camera. Please allow camera permissions.');
      setIsScanning(false);
    }
  };

  // Stop Camera QR Scanner
  const stopScanner = async () => {
    if (scannerRef.current) {
      try {
        await scannerRef.current.stop();
        scannerRef.current.clear();
      } catch (err) {
        console.error('Error stopping scanner:', err);
      }
      scannerRef.current = null;
    }
    setIsScanning(false);
  };

  useEffect(() => {
    return () => {
      if (scannerRef.current) {
        scannerRef.current.stop().catch(() => {});
      }
    };
  }, []);

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualQuery.trim()) return;
    setIsSubmittingManual(true);
    await recordCheckIn(manualQuery.trim(), 'manual_punch');
    setManualQuery('');
    setIsSubmittingManual(false);
  };

  const exportToCSV = () => {
    if (todayAttendance.length === 0) {
      toast.error('No attendance records to export for this date');
      return;
    }

    // Quote each cell and double inner quotes (a name with " or , broke the columns)
    const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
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
    toast.success(`Exported ${todayAttendance.length} records`);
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
    if (status === 'expired') return <StatusMark tone="late">Lapsed</StatusMark>;
    if (status === 'expiring') {
      return (
        <StatusMark tone="due">
          {typeof daysLeft === 'number' && daysLeft >= 0
            ? daysLeft === 0 ? 'Ends today' : `Ends in ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'}`
            : 'Ending soon'}
        </StatusMark>
      );
    }
    return <StatusMark tone="ok">Current</StatusMark>;
  };

  const filters = [
    { id: 'all' as const, label: 'All', count: statusCounts.all },
    { id: 'active' as const, label: 'Current', count: statusCounts.active },
    { id: 'expiring' as const, label: 'Ending soon', count: statusCounts.expiring },
    { id: 'expired' as const, label: 'Lapsed', count: statusCounts.expired },
  ];

  const iconBtn = 'inline-flex h-10 w-10 items-center justify-center rounded-[3px] text-slate-500 transition-colors hover:bg-slate-200 hover:text-slate-900 disabled:opacity-40';
  const sectionHead = 'flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-foil/50 pb-2.5';

  const toggleTerminal = () => {
    if (showTerminal) {
      stopScanner();
      setShowTerminal(false);
    } else {
      setShowTerminal(true);
    }
  };

  const scan = recentScanResult;

  // Remove-check-in dialog: Escape anywhere, Tab kept inside, focus returned to the trash button
  const dialogRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const deletingRef = useRef(false);
  deletingRef.current = isDeletingPunch;
  const dialogOpen = punchToDelete !== null;
  useEffect(() => {
    if (!dialogOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (!deletingRef.current) setPunchToDelete(null);
        return;
      }
      if (e.key !== 'Tab' || !dialogRef.current) return;
      const items = [...dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled])')];
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      const el = returnFocusRef.current;
      if (el && document.contains(el)) el.focus();
    };
  }, [dialogOpen]);
  const scanTone = scan?.user.status === 'expired' ? 'late' : scan?.user.status === 'expiring' ? 'due' : 'ok';
  const scanRule = scanTone === 'late' ? 'border-l-oxblood' : scanTone === 'due' ? 'border-l-amber-500' : 'border-l-emerald-500';
  const scanUser = scan ? findUser(String(scan.user.id), scan.user.phone) : undefined;

  return (
    <div className="space-y-8 animate-fadeIn pb-12">
      {/* Heading and desk controls */}
      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-[22px] font-semibold text-slate-900">Attendance</h1>
          <p className="mt-1 text-[13.5px] text-slate-500">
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
              className="h-10 rounded-[3px] border border-slate-300 bg-transparent px-3 font-mono text-[13px] text-slate-900 focus:border-foil focus:outline-none"
            />
          </label>
          {!isToday && (
            <button type="button" onClick={() => setSelectedDate(todayIST)} className="h-10 px-2 text-[13px] font-semibold text-foil underline decoration-1 underline-offset-4 hover:text-slate-900">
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
          <button type="button" onClick={toggleTerminal} aria-expanded={showTerminal} aria-controls={showTerminal ? 'checkin-terminal' : undefined} className={showTerminal ? 'btn-outline' : 'btn-primary'}>
            {showTerminal ? <X size={16} aria-hidden="true" /> : <QrCode size={16} aria-hidden="true" />}
            {showTerminal ? 'Close check-in' : 'Check in a member'}
          </button>
        </div>
      </header>

      {/* First-time kiosk photos waiting for a staff decision */}
      {pendingPhotos.length > 0 && (
        <section aria-labelledby="photosH" className="border-l-2 border-amber-500 pl-4">
          <h2 id="photosH" className="text-[15px] font-semibold text-slate-900">
            {pendingPhotos.length === 1 ? 'A kiosk photo needs your approval' : `${pendingPhotos.length} kiosk photos need your approval`}
          </h2>
          <p className="mt-0.5 text-[13px] text-slate-500">Approved photos become the member's profile picture and are used to recognise them at the desk.</p>
          <ul className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2 xl:grid-cols-3">
            {pendingPhotos.map((item) => (
              <li key={item.userId} className="flex items-center gap-3">
                <img src={item.pendingPhoto} alt={`Kiosk photo of ${item.userName}`} className="h-14 w-14 shrink-0 rounded-[3px] border border-slate-300 object-cover" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-semibold text-slate-900">{item.userName}</p>
                  {item.userPhone && <p className="font-mono text-xs text-slate-500">{item.userPhone}</p>}
                  <div className="mt-0.5 flex gap-2 text-[13px] font-semibold">
                    <button type="button" disabled={photoActionBusy[item.userId]} onClick={() => handlePhotoDecision(item.userId, 'approve')} className="inline-flex min-h-10 items-center px-2 -ml-2 text-emerald-500 hover:underline disabled:opacity-40">
                      Approve
                    </button>
                    <button type="button" disabled={photoActionBusy[item.userId]} onClick={() => handlePhotoDecision(item.userId, 'reject')} className="inline-flex min-h-10 items-center px-2 text-oxblood hover:underline disabled:opacity-40">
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

      {/* Headcount and filters (one control; the counts are the filters) */}
      <section aria-label="Check-ins by membership" className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <p className="flex items-baseline gap-3">
          <span className="font-numeral text-[56px] font-medium leading-[0.85] text-slate-900">{statusCounts.all}</span>
          <span className="text-[14px] text-slate-600">{statusCounts.all === 1 ? 'check-in' : 'check-ins'} {isToday ? 'so far today' : 'that day'}</span>
        </p>
        <div role="group" aria-label="Filter check-ins" className="flex flex-wrap gap-x-5 gap-y-1 text-[14px]">
          {filters.map((f) => {
            const active = statusFilter === f.id;
            const tone = f.id === 'expired' && f.count > 0 ? 'text-oxblood' : f.id === 'expiring' && f.count > 0 ? 'text-amber-500' : '';
            return (
              <button key={f.id} type="button" aria-pressed={active} onClick={() => setStatusFilter(f.id)}
                className={`min-h-10 border-b py-2 transition-colors ${active ? 'border-foil font-semibold text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
                {f.label} <span className={`ml-1 font-mono ${tone}`}>{f.count}</span>
              </button>
            );
          })}
        </div>
      </section>

      <div className="grid grid-cols-1 items-start gap-8 xl:grid-cols-12">
        {/* Left: terminal, last scan, latest arrivals */}
        <div className={`space-y-8 xl:col-span-5 ${!showTerminal && !scan ? 'hidden xl:block' : ''}`}>
          {showTerminal && (
            <section id="checkin-terminal" aria-labelledby="terminalH" className="animate-fadeIn">
              <div className={sectionHead}>
                <h2 id="terminalH" className="text-[17px] font-semibold text-slate-900">Check in</h2>
                <p className="text-[13px] text-slate-500">Scan the member's pass, or type their phone number</p>
              </div>

              <div className="relative mt-4 flex min-h-[240px] items-center justify-center overflow-hidden rounded-[3px] border border-slate-300 bg-ink">
                <div id="qr-reader" className="w-full max-w-[400px] overflow-hidden"></div>
                {!isScanning && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-[rgb(var(--paper-lo))] p-6 text-center">
                    <Camera size={26} className="text-foil" aria-hidden="true" />
                    <p className="mt-3 text-[14px] text-slate-700">The camera is off.</p>
                    <p className="mt-1 max-w-xs text-[13px] text-slate-500">Turn it on and hold the member's pass up to it. Check-ins are recorded as soon as the code is read.</p>
                    <button type="button" onClick={startScanner} className="btn-primary mt-4">
                      <Camera size={15} aria-hidden="true" /> Turn on camera
                    </button>
                  </div>
                )}
                {isScanning && (
                  <button type="button" onClick={stopScanner} className="absolute right-2 top-2 inline-flex h-9 items-center gap-1.5 rounded-[3px] bg-ink/75 px-3 text-[13px] font-semibold text-slate-900 hover:bg-ink">
                    <XCircle size={14} aria-hidden="true" /> Stop camera
                  </button>
                )}
              </div>
              {cameraError && (
                <p role="alert" className="mt-2 border-l-2 border-oxblood pl-3 text-[13px] text-oxblood">
                  {cameraError}
                </p>
              )}

              <form onSubmit={handleManualSubmit} className="mt-4">
                <label htmlFor="manual-checkin" className="mb-1.5 block text-[13px] font-semibold text-slate-700">Phone number or member ID</label>
                <div className="flex gap-2">
                  <input
                    id="manual-checkin"
                    type="text"
                    inputMode="text"
                    autoComplete="off"
                    spellCheck={false}
                    value={manualQuery}
                    onChange={(e) => setManualQuery(e.target.value)}
                    className="h-11 min-w-0 flex-1 rounded-[3px] border border-slate-300 bg-transparent px-3 font-mono text-[15px] text-slate-900 focus:border-foil focus:outline-none"
                  />
                  <button type="submit" disabled={isSubmittingManual || !manualQuery.trim()} className="btn-primary shrink-0">
                    {isSubmittingManual ? <RefreshCw size={15} className="animate-spin" aria-hidden="true" /> : <UserCheck size={15} aria-hidden="true" />}
                    Check in
                  </button>
                </div>
              </form>
            </section>
          )}

          {/* The last scan, printed like a pass so the desk can verify at a glance */}
          {scan && (
            <section aria-labelledby="lastScanH">
              <h2 id="lastScanH" className="sr-only">Last scan</h2>
              <div className={`relative border-l-[3px] ${scanRule} bg-white py-4 pl-4 pr-4 shadow-lg animate-scaleUp`}>
                <div className="flex items-start gap-4">
                  <img src={getPhotoUrl(scan.user.photo || '')} alt="" onError={handleImageError} className="h-20 w-20 shrink-0 rounded-[3px] border border-slate-300 object-cover" />
                  <div className="min-w-0 flex-1">
                    {onSelectUser && scanUser ? (
                      <button type="button" onClick={() => onSelectUser(scanUser)} className="block max-w-full text-left text-[19px] font-semibold text-slate-900 after:absolute after:inset-0 after:content-[''] hover:underline hover:decoration-foil hover:underline-offset-4">
                        <span className="block truncate">{scan.user.name}</span>
                      </button>
                    ) : (
                      <p className="truncate text-[19px] font-semibold text-slate-900">{scan.user.name}</p>
                    )}
                    <p className="mt-0.5 truncate text-[13px] text-slate-500">
                      <span className="font-mono">{formatPhoneDisplay(scan.user.phone) || '–'}</span> · {getPlanLabel(scan.user.plan)}
                    </p>
                    <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1">
                      <span className="text-[15px]">{statusMark(scan.user.status, scan.user.daysLeft)}</span>
                      {scan.user.paymentStatus === 'pending' && <StatusMark tone="due">Payment due</StatusMark>}
                    </div>
                  </div>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-3 border-t border-slate-200 pt-3 text-[13px]">
                  <div>
                    <dt className="text-slate-500">Membership ends</dt>
                    <dd className="font-mono text-slate-900">{formatDateDMY(scan.user.endDate)}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">{scan.alreadyCheckedIn ? 'Already in since' : 'Checked in'}</dt>
                    <dd className="font-mono text-slate-900">{formatTimeIST(scan.timestamp)}</dd>
                  </div>
                </dl>
              </div>
            </section>
          )}

          <section aria-labelledby="latestH" className="hidden xl:block">
            <div className={sectionHead}>
              <h2 id="latestH" className="text-[17px] font-semibold text-slate-900">Latest arrivals</h2>
            </div>
            {recentCheckIns.length === 0 ? (
              <p className="py-6 text-[13px] text-slate-500">
                {isToday ? 'No one has checked in yet today.' : `No check-ins on ${formatDateDMY(selectedDate)}.`}
              </p>
            ) : (
              <ol className="divide-y divide-slate-200">
                {recentCheckIns.map((item, idx) => (
                  <li key={item.punch._id || `recent-${idx}`} className="relative flex items-center gap-3 py-2.5 hover:bg-slate-200/50">
                    <time dateTime={item.punch.checkInTime} className="w-[4.5rem] shrink-0 whitespace-nowrap font-mono text-[13px] text-slate-500">{formatTimeIST(item.punch.checkInTime)}</time>
                    <span className="min-w-0 flex-1">
                      {onSelectUser && item.matchedUser ? (
                        <button type="button" onClick={() => onSelectUser(item.matchedUser!)} className="block max-w-full text-left text-[14px] font-semibold text-slate-900 after:absolute after:inset-0 after:content-[''] hover:underline hover:decoration-foil hover:underline-offset-4">
                          <span className="block truncate">{item.punch.userName}</span>
                        </button>
                      ) : (
                        <span className="block truncate text-[14px] font-semibold text-slate-900">{item.punch.userName}</span>
                      )}
                      <span className="block truncate text-xs text-slate-500">{item.methodLabel}</span>
                    </span>
                    {statusMark(item.displayStatus, daysLeftFor(item))}
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>

        {/* Right: the day's register */}
        <section aria-labelledby="registerH" className="xl:col-span-7">
          <div className="flex flex-col gap-3 border-b border-foil/50 pb-2.5 sm:flex-row sm:items-baseline sm:justify-between">
            <div className="flex items-baseline gap-3">
              <h2 id="registerH" className="text-[17px] font-semibold text-slate-900">Register</h2>
              <p className="text-[13px] text-slate-500">
                <span className="font-mono">{filteredAttendance.length}</span>
                {filteredAttendance.length !== enrichedAttendance.length && <> of <span className="font-mono">{enrichedAttendance.length}</span></>}
              </p>
            </div>
            <label className="relative block sm:w-60">
              <span className="sr-only">Filter the register</span>
              <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden="true" />
              <input
                type="search"
                value={listSearch}
                onChange={(e) => setListSearch(e.target.value)}
                placeholder="Name, phone, plan or method"
                spellCheck={false}
                className="h-10 w-full rounded-[3px] border border-slate-300 bg-transparent pl-8 pr-3 text-[13px] text-slate-900 placeholder:text-slate-500 focus:border-foil focus:outline-none [&::-webkit-search-cancel-button]:appearance-none"
              />
            </label>
          </div>

          <div className="xl:max-h-[680px] xl:overflow-y-auto">
            {isLoadingHistory && !cachedRecords(selectedDate) ? (
              <div role="status" className="space-y-3 py-4">
                <span className="sr-only">Loading the register</span>
                {[0, 1, 2, 3, 4].map((i) => <span key={i} aria-hidden="true" className="skeleton block h-10" />)}
              </div>
            ) : filteredAttendance.length === 0 ? (
              <div className="py-14 text-center">
                <p className="text-[15px] text-slate-700">
                  {enrichedAttendance.length === 0
                    ? (isToday ? 'No check-ins yet today.' : `No check-ins were recorded on ${formatDateDMY(selectedDate)}.`)
                    : 'No check-ins match this filter.'}
                </p>
                {enrichedAttendance.length === 0 && isToday && !showTerminal && (
                  <button type="button" onClick={() => setShowTerminal(true)} className="mt-4 text-[13px] font-semibold text-foil underline decoration-1 underline-offset-4 hover:text-slate-900">
                    Check in a member
                  </button>
                )}
                {enrichedAttendance.length > 0 && (
                  <button type="button" onClick={() => { setStatusFilter('all'); setListSearch(''); }} className="mt-4 text-[13px] font-semibold text-foil underline decoration-1 underline-offset-4 hover:text-slate-900">
                    Show the whole register
                  </button>
                )}
              </div>
            ) : (
              <ol className="divide-y divide-slate-200">
                {filteredAttendance.map((item, i) => {
                  const { punch, matchedUser, displayStatus, displayPaymentStatus, displayPlan, methodLabel } = item;
                  return (
                    <li key={punch._id || i} className="group relative grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-3 hover:bg-slate-200/50 sm:grid-cols-[4.5rem_minmax(0,1fr)_auto_auto]">
                      <time dateTime={punch.checkInTime} className="whitespace-nowrap font-mono text-[13px] text-slate-500">{formatTimeIST(punch.checkInTime)}</time>
                      <span className="min-w-0">
                        {onSelectUser && matchedUser ? (
                          <button type="button" onClick={() => onSelectUser(matchedUser)} className="block max-w-full text-left text-[14px] font-semibold text-slate-900 after:absolute after:inset-0 after:content-[''] hover:underline hover:decoration-foil hover:underline-offset-4">
                            <span className="block truncate">{punch.userName}</span>
                          </button>
                        ) : (
                          <span className="block truncate text-[14px] font-semibold text-slate-900">{punch.userName}</span>
                        )}
                        <span className="block text-xs text-slate-500 sm:truncate">
                          <span className="font-mono">{formatPhoneDisplay(punch.userPhone) || 'No phone'}</span>
                          {' · '}{displayPlan ? getPlanLabel(displayPlan) : 'No plan'}{' · '}{methodLabel}
                        </span>
                      </span>
                      <span className="col-start-2 row-start-2 flex flex-wrap gap-x-4 gap-y-1 sm:col-start-auto sm:row-start-auto sm:flex-col sm:items-end">
                        {statusMark(displayStatus, daysLeftFor(item))}
                        {displayPaymentStatus === 'pending' && <StatusMark tone="due">Payment due</StatusMark>}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => { returnFocusRef.current = e.currentTarget; setPunchToDelete(punch); }}
                        aria-label={`Remove ${punch.userName}'s check-in at ${formatTimeIST(punch.checkInTime)}`}
                        title="Remove this check-in"
                        className={`${iconBtn} relative z-10 col-start-3 row-span-2 row-start-1 hover:!text-oxblood sm:col-start-auto sm:row-span-1 sm:row-start-auto sm:opacity-60 sm:group-hover:opacity-100 sm:focus-visible:opacity-100`}
                      >
                        <Trash2 size={15} aria-hidden="true" />
                      </button>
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
        <div className="modal-backdrop flex items-center justify-center p-4 animate-fadeIn" onClick={() => { if (!isDeletingPunch) setPunchToDelete(null); }}>
          <div ref={dialogRef} tabIndex={-1} role="alertdialog" aria-modal="true" aria-labelledby="delPunchH" aria-describedby="delPunchD"
            className="modal-card w-full max-w-md space-y-5 p-6 outline-none animate-scaleUp" onClick={(e) => e.stopPropagation()}>
            <div>
              <h3 id="delPunchH" className="text-[17px] font-semibold text-slate-900">Remove this check-in?</h3>
              <p id="delPunchD" className="mt-2 text-[14px] leading-relaxed text-slate-600">
                <span className="font-semibold text-slate-900">{punchToDelete.userName}</span>, checked in at{' '}
                <span className="font-mono text-slate-900">{formatTimeIST(punchToDelete.checkInTime)}</span> on{' '}
                <span className="font-mono text-slate-900">{formatDateDMY(punchToDelete.date)}</span>.
                Only this check-in is removed; the member and their membership are not touched.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2.5">
              <button type="button" autoFocus onClick={() => setPunchToDelete(null)} disabled={isDeletingPunch} className="btn-outline">
                Keep it
              </button>
              <button type="button" onClick={confirmDeletePunch} disabled={isDeletingPunch} className="btn-danger">
                {isDeletingPunch ? <RefreshCw size={14} className="animate-spin" aria-hidden="true" /> : <Trash2 size={14} aria-hidden="true" />}
                {isDeletingPunch ? 'Removing…' : 'Remove check-in'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AttendanceSection;
