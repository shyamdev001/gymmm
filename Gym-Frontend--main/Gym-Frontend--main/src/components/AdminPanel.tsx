import { Menu, LogOut } from 'lucide-react';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient, useMutationState } from '@tanstack/react-query';
import { toast } from 'react-hot-toast';
import {
  apiClient,
  getSettings,
  updateSettings,
  Settings as SettingsType,
  MembershipEntry,
  getInquirySummary,
  updateInquiry,
  ContactInquiry,
  InquiryCounts,
} from '../utils/apiClient';
import { User, hasPendingRenewal } from '../types/user';
import { useGymInfoStore } from '../store/useGymInfoStore';
import { useFeatures } from '../hooks/useFeatures';
import { sectionAllowed } from '../config/features';
const FeaturesSection = React.lazy(() => import('./Admin/FeaturesSection'));
const WhatsAppSection = React.lazy(() => import('./Admin/WhatsAppSection'));
import { uiConfirm } from '../store/useDialogStore';
import { useAuthStore, canOpenSection, homeSection, useHasAction, useIsOwner } from '../store/useAuthStore';
import { useBrand, splitBrandWords } from '../hooks/useBrand';
import TrainerMembersSection from './Admin/TrainerMembersSection';
import StaffSection from './Admin/StaffSection';
import BillingGate from './Admin/BillingGate';
import SettingsPage from './Admin/SettingsPage';
import ImportMembersModal from './Admin/ImportMembersModal';
import { useDebounce } from '../hooks/useDebounce';
import { numberCodec, useSessionState } from '../hooks/useSessionState';
import { getPlanAmountDisplay, isSubscriptionExpired } from '../utils/helpers';
import {
  DASHBOARD_STATS_QUERY_KEY,
  MEMBER_MUTATION_KEYS,
  useMembersQuery,
  useDashboardStatsQuery,
  useApprovePaymentMutation,
  useDeleteMemberMutation,
  useRenewalApprovalMutation,
  useRenewalRejectionMutation,
} from '../hooks/queries/useMembersQuery';

// Core Eager Sub-Components (Loaded for immediate paint)
import AdminSidebar from './Admin/AdminSidebar';
import { sectionHue } from './Admin/adminNav';
import DashboardSection from './Admin/DashboardSection';
import PageLoader from './PageLoader';
import ErrorBoundary from './ErrorBoundary';
import { LogoutModal, ConfirmActionPopup, type ConfirmActionState } from './Admin/ConfirmModals';
import SessionExpiredDialog from './SessionExpiredDialog';
import { toISTDateString, revenueDate, istParts, latestPaidOrPendingEntry } from '../utils/helpers';
import { initResponsiveTables } from '../utils/responsiveTables';
import { confirmLeave } from '../store/leaveGuard';

// Lazy Loaded Sections (Downloaded on-demand when clicked)
const MembersSection = React.lazy(() => import('./Admin/MembersSection'));
const RenewalsSection = React.lazy(() => import('./Admin/RenewalsSection'));
const RevenueSection = React.lazy(() => import('./Admin/RevenueSection'));
const ReceiptVerificationSection = React.lazy(() => import('./Admin/ReceiptVerificationSection'));
const DataHealthSection = React.lazy(() => import('./Admin/DataHealthSection'));
const AttendanceSection = React.lazy(() => import('./Admin/AttendanceSection'));
const MemberDetailPage = React.lazy(() => import('./Admin/MemberDetailPage'));
const PlanPricingSection = React.lazy(() => import('./Admin/PlanPricingSection'));
const PriceHistorySection = React.lazy(() => import('./Admin/PriceHistorySection'));
const GymInfoSection = React.lazy(() => import('./Admin/GymInfoSection'));

// Lazy Loaded Modals & Overlays
const EditUserModal = React.lazy(() => import('./Admin/EditUserModal'));
const AddUserModal = React.lazy(() => import('./Admin/AddUserModal'));
const UserViewModal = React.lazy(() => import('./Admin/UserViewModal'));
const ThermalReceiptModal = React.lazy(() => import('./Admin/ThermalReceiptModal'));
const CommandPalette = React.lazy(() => import('./Admin/CommandPalette'));
const NotificationModal = React.lazy(() => import('./Admin/NotificationModal'));

const OffersSection = React.lazy(() => import('./OffersSection'));
const Expenses = React.lazy(() => import('./Expenses'));
const StoreManagement = React.lazy(() => import('./StoreManagement'));
const StoreRevenue = React.lazy(() => import('./StoreRevenue'));
const WebsiteAssets = React.lazy(() => import('./WebsiteAssets'));
const Reports = React.lazy(() => import('./Reports'));
const PlansSection = React.lazy(() => import('./Admin/plans/PlansSection'));
const InboxSection = React.lazy(() => import('./Admin/InboxSection'));
const FollowUpsSection = React.lazy(() => import('./Admin/FollowUpsSection'));
const PTSection = React.lazy(() => import('./Admin/PTSection'));
const PermissionsSection = React.lazy(() => import('./Admin/PermissionsSection'));

const ORIGINAL_PRICES: Record<string, number> = {
  '1month': 1500,
  '2month': 2500,
  '3month': 3500,
  '6month': 5000,
  yearly: 8000,
};

const SECTION_LABELS: Record<string, string> = {
  dashboard: 'Dashboard', members: 'Members', attendance: 'Attendance', renewals: 'Renewals',
  'verify-receipt': 'Receipt Verification', permissions: 'Permissions'
};

// Every section AdminPanel can render (anything else in ?section= falls back to dashboard)
const ADMIN_SECTIONS = new Set([
  'staff', 'permissions',
  'dashboard', 'members', 'attendance', 'renewals', 'revenue', 'reports', 'store-revenue',
  'verify-receipt', 'expenses', 'store', 'website-assets', 'settings', 'plans', 'inbox', 'follow-ups', 'pt'
]);
const readSectionFromUrl = () => {
  const s = new URLSearchParams(window.location.search).get('section') || 'dashboard';
  return ADMIN_SECTIONS.has(s) ? s : 'dashboard';
};

const AdminPanel: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const currentYear = istParts(new Date()).year;

  // Navigation & UI state. The section lives in the URL (?section=…) so a refresh, a shared
  // link or the member page's "back" returns to the same section instead of Dashboard.
  const [activeSidebarSection, setActiveSidebarSectionState] = useState(readSectionFromUrl);
  const staff = useAuthStore((st) => st.staff);
  const staffRole = staff?.role;
  const brand = useBrand();
  const [brandA, brandB] = splitBrandWords(brand.shortName);
  const isTrainer = staffRole === 'trainer';
  // Same list as the server (gym-server utils/permissions.js ALL_MEMBER_SECTIONS): a trainer granted any
  // of these works with every member, so gets the full Members page instead of "My members"
  const TRAINER_ALL_MEMBER_SECTIONS = ['dashboard', 'renewals', 'follow-ups', 'revenue', 'reports'];
  const trainerSeesAll = TRAINER_ALL_MEMBER_SECTIONS.some((s) => canOpenSection(staff, s));
  const canViewRevenue = useHasAction('viewRevenue');
  const canDeleteMembers = useHasAction('deleteMembers');
  const canImportMembers = useHasAction('importMembers');
  const canExportPdf = useHasAction('exportMembersPdf');
  const canViewRevenueData = canViewRevenue || canOpenSection(staff, 'revenue') || canOpenSection(staff, 'reports') || canOpenSection(staff, 'expenses');
  const [showImport, setShowImport] = useState(false);
  // Staff can't open restricted sections, even via a pasted ?section= link.
  const features = useFeatures();
  const isOwner = useIsOwner();
  const effectiveSection = canOpenSection(staff, activeSidebarSection) && sectionAllowed(activeSidebarSection, features) ? activeSidebarSection : homeSection(staff, (s) => sectionAllowed(s, features));
  const pendingSectionRef = useRef<string | null>(null);
  const setActiveSidebarSection = useCallback((id: string) => {
    const section = ADMIN_SECTIONS.has(id) ? id : 'dashboard';
    setActiveSidebarSectionState(section);
    const url = new URL(window.location.href);
    if (section === 'dashboard') url.searchParams.delete('section');
    else url.searchParams.set('section', section);
    // replaceState: switching sections shouldn't pile up Back-button entries (keeps state)
    window.history.replaceState(window.history.state, '', url.pathname + url.search);
  }, []);
  const [isSidebarOpen, setIsSidebarOpen] = useState(() => window.innerWidth >= 1024); // start closed on phones/tablets so the drawer doesn't cover the page
  // Members filter tab — kept across refresh so the restored page number still makes sense
  const [activeTab, setActiveTab] = useSessionState<string>('members.tab', 'all');

  // Full-page member profile, deep-linkable as /admin?member=<id> (browser Back closes it)
  const [memberPage, setMemberPage] = useState<{ id: string; from: string } | null>(() => {
    const id = new URLSearchParams(window.location.search).get('member');
    // After a refresh, "back" returns to the section in the URL (where it was opened from)
    return id ? { id, from: readSectionFromUrl() } : null;
  });
  const openMemberPage = useCallback(async (user: User, from: string) => {
    if (!(await confirmLeave())) return; // e.g. unsaved Settings
    setMemberPage({ id: user._id, from });
    const url = new URL(window.location.href);
    url.searchParams.set('member', user._id);
    window.history.pushState({ memberPage: user._id }, '', url.pathname + url.search);
    document.getElementById('admin-main-scroll')?.scrollTo({ top: 0 });
  }, []);
  const closeMemberPage = useCallback(() => {
    // If we pushed the entry, go back so browser history stays clean; else just drop the param
    if (window.history.state?.memberPage) {
      window.history.back();
    } else {
      setMemberPage(null);
      const url = new URL(window.location.href);
      url.searchParams.delete('member');
      window.history.replaceState(null, '', url.pathname + url.search);
    }
  }, []);
  // Label responsive-table cells for the phone card layout, only while the admin panel is open
  useEffect(() => initResponsiveTables(), []);
  useEffect(() => {
    const onPop = () => {
      const id = new URLSearchParams(window.location.search).get('member');
      setMemberPage(prev => (id ? { id, from: prev?.from || readSectionFromUrl() } : null));
      const pending = pendingSectionRef.current;
      if (pending) {
        // A sidebar pick closed the member page via history.back(): apply the picked section
        // to the entry we just landed on, instead of that entry's older ?section=
        pendingSectionRef.current = null;
        setActiveSidebarSection(pending);
      } else {
        // Back/forward can land on an entry with a different ?section=
        setActiveSidebarSectionState(readSectionFromUrl());
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [setActiveSidebarSection]);

  // Navigate to a section, closing the member page first if it's open
  const goToSection = useCallback(async (id: string) => {
    // The open section may have unsaved work: let it ask first
    if (!(await confirmLeave())) return;
    if (memberPage && window.history.state?.memberPage) {
      pendingSectionRef.current = id; // applied in onPop once history.back() lands
      setActiveSidebarSectionState(ADMIN_SECTIONS.has(id) ? id : 'dashboard');
      window.history.back();
      return;
    }
    if (memberPage) closeMemberPage();
    setActiveSidebarSection(id);
  }, [memberPage, closeMemberPage, setActiveSidebarSection]);

  // Search state with debounce hook
  const [searchTerm, setSearchTerm] = useState('');
  const debouncedSearchTerm = useDebounce(searchTerm, 250);

  // Month & Year filter for revenue/expenses (survives refresh / section switch)
  const [selectedMonth, setSelectedMonth] = useSessionState('revenue.month', () => Number(toISTDateString(new Date()).slice(5, 7)) - 1, numberCodec);
  const [selectedYear, setSelectedYear] = useSessionState('revenue.year', () => Number(toISTDateString(new Date()).slice(0, 4)), numberCodec);

  // TanStack React Query Hooks for Server Data & Background Sync
  // One cache entry for every section: switching keys made the Members page re-download the whole list.
  // The store-balance aggregation is cheap (~40ms), so always include it.
  const {
    data: users = [],
    isLoading: isLoadingUsers,
    isPending: isUsersPending,
    isPaused: isUsersPaused,
    isFetching: isFetchingUsers,
    isError: isUsersError,
    refetch: refetchUsers,
  } = useMembersQuery();

  const { data: dashboardStats = {
    total: 0,
    paid: 0,
    pending: 0,
    expired: 0,
    monthly: 0,
    twoMonth: 0,
    threeMonth: 0,
    sixMonth: 0,
    yearly: 0,
    expiringSoon: 0,
    totalRevenue: 0,
  }, isSuccess: hasDashboardData } = useDashboardStatsQuery(canOpenSection(staff, 'dashboard'));

  // Optimistic Mutations
  const approvePaymentMutation = useApprovePaymentMutation();
  const deleteMemberMutation = useDeleteMemberMutation();
  const renewalApprovalMutation = useRenewalApprovalMutation();
  const renewalRejectionMutation = useRenewalRejectionMutation();

  const [membershipEntries, setMembershipEntries] = useState<MembershipEntry[]>([]);

  // Modal / Action states
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [editStartsOnRenew, setEditStartsOnRenew] = useState(false);
  const [isAddingMember, setIsAddingMember] = useState(false);
  const [convertingLead, setConvertingLead] = useState<ContactInquiry | null>(null);
  const [inboxUpdatedLead, setInboxUpdatedLead] = useState<ContactInquiry | null>(null);
  const [selectedUserForNotification, setSelectedUserForNotification] = useState<User | null>(null);
  const [showNotificationModal, setShowNotificationModal] = useState(false);
  const [showLogoutModal, setShowLogoutModal] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [printingThermalUser, setPrintingThermalUser] = useState<User | null>(null);

  // Confirmation state
  const [confirmAction, setConfirmAction] = useState<ConfirmActionState>({ visible: false, action: null, userId: null, name: '' });

  // Loading flags
  const [isDownloadingPDF, setIsDownloadingPDF] = useState(false);
  const [notifyingId, setNotifyingId] = useState<string | null>(null);
  const notifyOpenFor = useRef<string | null>(null);
  useEffect(() => { notifyOpenFor.current = showNotificationModal ? selectedUserForNotification?._id ?? null : null; }, [showNotificationModal, selectedUserForNotification]);

  // Settings state
  const [settings, setSettings] = useState<SettingsType | null>(null);
  const [isLoadingSettings, setIsLoadingSettings] = useState(false);
  const [settingsFailed, setSettingsFailed] = useState(false);
  const [isSavingSettings, setIsSavingSettings] = useState(false);


  // Live plan pricing store
  const { planPricing: livePlanPricing, fetchPlanPricing, invalidate: invalidateGymInfoCache } = useGymInfoStore();
  useEffect(() => {
    fetchPlanPricing();
  }, [fetchPlanPricing]);

  const formatLivePlanPrice = useCallback(
    (plan: string): string => {
      if (livePlanPricing && livePlanPricing[plan] !== undefined) {
        return `₹${Number(livePlanPricing[plan]).toLocaleString('en-IN')}`;
      }
      return getPlanAmountDisplay(plan);
    },
    [livePlanPricing]
  );

  const getAmountPaid = useCallback(
    (user: User): string => {
      const latest = latestPaidOrPendingEntry(user.membershipHistory);
      if (latest) return `₹${latest.amount.toLocaleString('en-IN')}`;

      const originalPrice = ORIGINAL_PRICES[user.plan];
      return originalPrice
        ? `₹${originalPrice.toLocaleString('en-IN')}`
        : formatLivePlanPrice(user.plan);
    },
    [formatLivePlanPrice]
  );

  // Global Ctrl+K / Cmd+K shortcut
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsCommandPaletteOpen((prev) => {
          if (prev) return false;
          // Not over another dialog: a confirm, a member's profile, a form
          const otherDialog = document.querySelector('[aria-modal="true"]');
          return !otherDialog;
        });
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    // Load the palette ahead of time, so the first Ctrl+K opens at once (and iOS raises the keyboard)
    const preload = window.setTimeout(() => { void import('./Admin/CommandPalette'); }, 3000);
    return () => { window.removeEventListener('keydown', handleKeyDown); window.clearTimeout(preload); };
  }, []);

  // Fetch settings
  const fetchSettings = useCallback(async () => {
    try {
      setIsLoadingSettings(true);
      setSettingsFailed(false);
      const data = await getSettings();
      setSettings(data);
    } catch (error: any) {
      console.error('Error fetching settings:', error);
      setSettingsFailed(true); // the page shows the failure with a Try again button
    } finally {
      setIsLoadingSettings(false);
    }
  }, []);

  useEffect(() => {
    if (effectiveSection === 'settings' && !settings) {
      fetchSettings();
    }
  }, [effectiveSection, settings, fetchSettings]);

  // Sidebar badge: unread inquiries + follow-ups due today (refreshed every 5 min)
  const [inboxBadge, setInboxBadge] = useState(0);
  // Renewal requests waiting for staff: shown beside "Renewals" in the sidebar
  const renewalBadge = React.useMemo(() => users.filter(hasPendingRenewal).length, [users]);
  const handleInboxCounts = useCallback((c: InquiryCounts) => setInboxBadge(c.unread + c.followUpDue), []);
  useEffect(() => {
    if (isTrainer && !canOpenSection(staff, 'inbox')) return;
    let alive = true;
    const refresh = () => getInquirySummary().then((c) => { if (alive) handleInboxCounts(c); }).catch(() => {});
    refresh();
    const t = window.setInterval(refresh, 5 * 60 * 1000);
    return () => { alive = false; window.clearInterval(t); };
  }, [handleInboxCounts, isTrainer, staff]);

  const handleSaveSettings = async (section: string, data: any) => {
    try {
      setIsSavingSettings(true);
      await updateSettings({ [section]: data });
      try {
        setSettings(await getSettings());
      } catch {
        toast('Saved. Reload the page to see the latest settings.');
      }
      // Invalidate client-side caches and immediately re-fetch gymInfo + pricing so sidebar logo & theme update live
      invalidateGymInfoCache();
      useGymInfoStore.getState().fetchGymInfo();
      fetchPlanPricing();
      toast.success('Settings updated successfully!');
    } catch (error: any) {
      console.error('Error updating settings:', error);
      toast.error(error.message || 'Failed to update settings');
    } finally {
      setIsSavingSettings(false);
    }
  };

  // Load confirmed membership history entries
  // Returns true on success. forceRefresh bypasses the server's 5-minute cache, so data is
  // fresh right after an approve/delete/renew (the server cache is also invalidated then).
  const [membershipLoad, setMembershipLoad] = useState<'idle' | 'loading' | 'loaded' | 'error'>('idle');
  // A background reload failed after an earlier success: figures shown may be old
  const [membershipStale, setMembershipStale] = useState(false);
  const loadAllMembershipEntries = useCallback(async (forceRefresh = true): Promise<boolean> => {
    const url = `/api/users/membership-history/all${forceRefresh ? '?forceRefresh=true' : ''}`;
    setMembershipLoad(prev => (prev === 'loaded' ? prev : 'loading'));
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await apiClient(url, { method: 'GET' });
        if (res.ok) {
          const data = await res.json();
          setMembershipEntries((data?.data?.membershipHistory || []) as any[]);
          setMembershipLoad('loaded');
          setMembershipStale(false);
          return true;
        }
        // One retry of the bulk endpoint (never N per-member requests: rate limits)
        console.warn('Bulk membership history load failed (HTTP %d)', res.status);
      } catch (err) {
        console.error('Error loading membership history entries:', err);
      }
    }
    // Only shown while earlier figures are on screen ('loaded'), so it can be set unconditionally
    setMembershipStale(true);
    setMembershipLoad(prev => (prev === 'loaded' ? prev : 'error'));
    return false;
  }, []);

  // Load history once; approve/delete/renew handlers refresh it after changes
  const historyLoadedRef = React.useRef(false);
  useEffect(() => {
    // Dashboard also needs it: the Revenue Growth Trend chart is rendered there
    // Expenses needs it too (its income card); without it a direct load showed ₹0.
    // The ref is only set after a SUCCESSFUL load, so a failure retries on the next visit.
    const needsHistory = ['dashboard', 'reports', 'revenue', 'expenses'].includes(effectiveSection);
    if (canViewRevenueData && needsHistory && !historyLoadedRef.current && membershipLoad !== 'loading') {
      loadAllMembershipEntries(false).then(ok => { if (ok) historyLoadedRef.current = true; });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveSection, canViewRevenueData, loadAllMembershipEntries]);

  // Download heavy section bundles in the background once the panel is idle,
  // so opening Reports/Revenue/Settings/Website Assets doesn't wait on the network.
  useEffect(() => {
    const prefetch = () => {
      import('./Reports'); import('./Admin/RevenueSection'); import('./WebsiteAssets');
      import('./Admin/PlanPricingSection'); import('./Admin/GymInfoSection'); import('./OffersSection');
      import('./Admin/PriceHistorySection'); import('./Admin/DataHealthSection');
    };
    const w = window as any;
    const id = w.requestIdleCallback ? w.requestIdleCallback(prefetch, { timeout: 4000 }) : setTimeout(prefetch, 2500);
    return () => (w.cancelIdleCallback ? w.cancelIdleCallback(id) : clearTimeout(id));
  }, []);

  const approvePayment = (userId: string) => {
    approvePaymentMutation.mutate(userId, {
      onSuccess: () => {
        loadAllMembershipEntries();
      }
    });
  };

  const deleteMember = (userId: string, reason: 'left' | 'mistake' = 'left') => {
    deleteMemberMutation.mutate({ userId, reason }, {
      onSuccess: () => {
        if (memberPage?.id === userId) closeMemberPage();
        loadAllMembershipEntries();
        // Their row (and the button that opened the confirm) is gone: keep focus on the page
        requestAnimationFrame(() => document.querySelector<HTMLElement>('h1')?.focus());
      }
    });
  };

  const handleRenewalApproval = (userId: string) => {
    renewalApprovalMutation.mutate(userId, {
      onSuccess: () => {
        loadAllMembershipEntries();
      }
    });
  };

  const handleRenewalRejection = (userId: string) => {
    renewalRejectionMutation.mutate(userId, {
      onSuccess: () => {
        // Rejection removes the pending renewal entry: revenue/history views must drop it too
        loadAllMembershipEntries();
      }
    });
  };

  // Real per-row busy flags for the action buttons (these props used to be hardcoded {})
  const toFlags = (vars: unknown[]) =>
    vars.reduce<Record<string, boolean>>((acc, v) => {
      const id = typeof v === 'string' ? v : (v as { userId?: string } | null)?.userId;
      if (typeof id === 'string') acc[id] = true;
      return acc;
    }, {});
  const pendingVars = (mutationKey: readonly string[]) => ({
    filters: { mutationKey: [...mutationKey], status: 'pending' as const },
    select: (m: { state: { variables: unknown } }) => m.state.variables,
  });
  const approvingIds = useMutationState(pendingVars(MEMBER_MUTATION_KEYS.approve));
  const deletingIds = useMutationState(pendingVars(MEMBER_MUTATION_KEYS.delete));
  const renewalApprovingIds = useMutationState(pendingVars(MEMBER_MUTATION_KEYS.approveRenewal));
  const renewalRejectingIds = useMutationState(pendingVars(MEMBER_MUTATION_KEYS.rejectRenewal));
  const memberLoadingStates = React.useMemo(() => toFlags(approvingIds), [approvingIds]);
  const memberDeletingStates = React.useMemo(() => toFlags(deletingIds), [deletingIds]);
  const renewalLoadingStates = React.useMemo(
    () => toFlags([...renewalApprovingIds, ...renewalRejectingIds]),
    [renewalApprovingIds, renewalRejectingIds]
  );

  const showConfirm = (action: 'approve' | 'delete', userId: string, name: string) => {
    setConfirmAction({ visible: true, action, userId, name });
  };

  const handleConfirmProceed = (deleteReason?: 'left' | 'mistake') => {
    if (!confirmAction.action || !confirmAction.userId) return;
    const { action, userId } = confirmAction;
    setConfirmAction((prev) => ({ ...prev, visible: false }));
    if (action === 'approve') {
      approvePayment(userId);
    } else if (action === 'delete') {
      deleteMember(userId, deleteReason || 'left');
    }
  };

  const handleDownloadAllMembersPDF = async () => {
    try {
      setIsDownloadingPDF(true);
      toast.loading('Generating PDF report...', { id: 'pdf-download' });

      // Single real endpoint (the old /api/members fallback never existed and always 404'd)
      const response = await apiClient('/api/receipt/members/download-pdf', { method: 'GET' });

      if (!response.ok) {
        let errMessage = 'Failed to generate PDF';
        try {
          const errData = await response.json();
          if (errData?.message) errMessage = errData.message;
        } catch {
          // ignore non-json error
        }
        throw new Error(errMessage);
      }

      const blob = await response.blob();
      if (!blob || blob.size === 0) {
        throw new Error('Received empty PDF file from server');
      }

      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;

      const contentDisposition = response.headers.get('Content-Disposition');
      let filename = `all-members-report-${toISTDateString(new Date())}.pdf`;
      if (contentDisposition) {
        const match = contentDisposition.match(/filename="?([^";]+)"?/i);
        if (match && match[1]) filename = match[1];
      }

      link.setAttribute('download', filename);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);

      toast.success('PDF report downloaded successfully!', { id: 'pdf-download' });
    } catch (error: any) {
      console.error('PDF download error:', error);
      toast.error(error.message || 'Failed to download PDF report', { id: 'pdf-download' });
    } finally {
      setIsDownloadingPDF(false);
    }
  };

  const notifyMember = async (
    userId: string,
    userEmail: string,
    userName: string,
    isExpired: boolean
  ) => {
    try {
      setNotifyingId(userId);
      const endpoint = isExpired
        ? `/api/users/notify-expired/${userId}`
        : `/api/users/notify-expiring/${userId}`;

      const response = await apiClient(endpoint, {
        method: 'POST',
        body: JSON.stringify({ email: userEmail, name: userName }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || 'Failed to send notification');
      // The server returns 200 even when delivery failed; its message says what actually went out
      if (!data.emailSent && !data.whatsappSent) throw new Error(data.message || 'Nothing was sent.');
      toast.success(data.message || 'Reminder sent.');
      // Close only if the window is still showing this member (another may have been opened meanwhile)
      if (notifyOpenFor.current === userId) {
        setShowNotificationModal(false);
        setSelectedUserForNotification(null);
      }
    } catch (error: any) {
      toast.error(error.message || 'Failed to send notification');
    } finally {
      setNotifyingId((cur) => (cur === userId ? null : cur));
    }
  };

  const confirmLogout = () => {
    // Revoke the session server-side (bumps tokenVersion, clears cookie) WITHOUT waiting for it:
    // a slow/cold serverless call used to leave the modal looking hung. apiClient reads the
    // token synchronously before its first await, so clearing local auth right after is safe;
    // keepalive lets the request finish even after we navigate away.
    apiClient('/api/auth/logout', { method: 'POST', keepalive: true }).catch(() => {
      /* local logout already done; the token also expires on its own */
    });
    setShowLogoutModal(false);
    useAuthStore.getState().logout();
    queryClient.clear(); // don't keep this admin's cached data in memory for the next login
    toast.success('Logged out successfully');
    navigate('/admin/login');
  };

  const calculateMonthlyRevenue = useCallback(
    (month: number, year: number) => {
      return membershipEntries
        .filter((e) => {
          // IST calendar month, matching the server and RevenueTrendChart
          const p = istParts(revenueDate(e));
          return p.year === year && p.month === month && e.paymentStatus === 'confirmed';
        })
        .reduce((sum, e) => sum + (e.amount || 0), 0);
    },
    [membershipEntries]
  );

  // The programme's field colour for the open page: the nav tile, the board and the band (src/styles/pictogram.css)
  const pageHue = memberPage ? sectionHue('member') : sectionHue(effectiveSection);
  useEffect(() => {
    document.body.dataset.hue = pageHue;
    return () => { delete document.body.dataset.hue; };
  }, [pageHue]);
  const boardDate = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date());

  return (
    <div className="flex h-full bg-[rgb(var(--paper))] overflow-hidden">
      {/* Session ended: sign in again over this screen instead of losing it */}
      <SessionExpiredDialog
        onSignOut={() => { queryClient.clear(); navigate('/admin/login'); }}
        onResumed={() => {
          // Reload whatever failed while signed out; the screen and typed input stay
          queryClient.invalidateQueries();
          if (membershipLoad === 'error') loadAllMembershipEntries(false);
          window.dispatchEvent(new Event('auth:resumed'));
        }}
        onDifferentUser={() => {
          // Another person signed in: drop the previous person's data and screen entirely
          queryClient.clear();
          window.location.assign('/admin');
        }}
      />
      {/* Sidebar Navigation */}
      <AdminSidebar
        activeSection={effectiveSection}
        onSelectSection={(id) => {
          goToSection(id);
          if (window.innerWidth < 1024) setIsSidebarOpen(false); // close drawer after picking on phones
        }}
        isOpen={isSidebarOpen}
        onClose={() => setIsSidebarOpen(false)}
        onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
        onLogout={() => setShowLogoutModal(true)}
        counts={{ inbox: inboxBadge, renewals: renewalBadge }}
      />

      {/* Main Content Area */}
      <div id="admin-main-scroll" className="world-page relative flex-1 overflow-y-auto overflow-x-hidden min-w-0">
        {/* Mobile/tablet top bar — keeps Menu and Sign Out always visible */}
        <div className="world-board lg:hidden sticky top-0 z-20 grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-3 h-14">
          <button
            type="button"
            onClick={() => setIsSidebarOpen(true)}
            aria-label="Open menu"
            className="justify-self-start inline-flex h-10 items-center gap-2 rounded-[3px] px-2.5 text-[14px] font-bold text-current hover:bg-[rgb(var(--hue-on)/.12)] transition-colors"
          >
            <Menu size={18} aria-hidden="true" />
            <span>Menu</span>
          </button>
          <span className="truncate text-[17px] font-[820] tracking-[-0.02em] [font-stretch:78%]">
            {brand.name || `${brandA}${brandB ? ` ${brandB}` : ''}`}
          </span>
          <button
            type="button"
            onClick={() => setShowLogoutModal(true)}
            aria-label="Sign out"
            className="justify-self-end inline-flex h-10 w-10 items-center justify-center rounded-[3px] text-current hover:bg-[rgb(var(--hue-on)/.12)] transition-colors"
          >
            <LogOut size={18} aria-hidden="true" />
          </button>
        </div>
        {/* The board: the open section's colour across the top, with its division and the date */}
        <div className="world-board hidden lg:flex sticky top-0 z-20 h-12 items-center justify-between gap-4 px-8 mb-1">
          <span className="text-[14px] font-[800] tracking-[-0.01em] [font-stretch:78%]">{brand.name}</span>
          <span className="text-[13px] tabular-nums opacity-90">{boardDate}</span>
        </div>
        <div className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 lg:py-8">
          <React.Suspense fallback={<PageLoader message="Loading section..." />}>
            <div key={memberPage ? `member-${memberPage.id}` : effectiveSection}
              className={`page-transition ${!memberPage && (effectiveSection === 'dashboard' || effectiveSection === 'settings') ? '' : 'leaf px-4 py-5 sm:p-7 lg:p-8'}`}>
            {memberPage && (
              <ErrorBoundary fallbackTitle="Member page failed to load" onReset={() => refetchUsers()}>
                <MemberDetailPage
                  user={users.find(u => String(u._id) === memberPage.id) || null}
                  isLoading={isLoadingUsers}
                  backLabel={SECTION_LABELS[memberPage.from] || 'previous page'}
                  onBack={closeMemberPage}
                  onRefresh={() => refetchUsers()}
                  onEdit={(u) => { setEditingUser(u); setIsEditing(true); }}
                  onNotify={(u) => { setSelectedUserForNotification(u); setShowNotificationModal(true); }}
                  onPrintThermal={(u) => setPrintingThermalUser(u)}
                  onApprovePayment={(u) => showConfirm('approve', u._id, u.name)}
                  onApproveRenewal={async (u) => {
                    if (await uiConfirm({
                      title: 'Approve Renewal Request',
                      subtitle: u.name,
                      message: `Approve renewal request for ${u.name}?`,
                      confirmLabel: 'Approve',
                      tone: 'success',
                      icon: 'confirm',
                    })) {
                      handleRenewalApproval(u._id);
                    }
                  }}
                  onRejectRenewal={async (u) => {
                    if (await uiConfirm({
                      title: 'Reject Renewal Request',
                      subtitle: u.name,
                      message: `Reject renewal request for ${u.name}? Their previous plan will be restored.`,
                      confirmLabel: 'Reject Renewal',
                      tone: 'danger',
                      icon: 'danger',
                    })) {
                      handleRenewalRejection(u._id);
                    }
                  }}
                  onDelete={canDeleteMembers ? (u) => showConfirm('delete', u._id, u.name) : undefined}
                />
              </ErrorBoundary>
            )}

            {!memberPage && effectiveSection === 'dashboard' && (
              <ErrorBoundary fallbackTitle="Dashboard failed to load" onReset={() => refetchUsers()}>
                <DashboardSection
                  users={users}
                  usersState={isUsersPending ? (isUsersError || isUsersPaused ? 'error' : 'loading') : isUsersError && users.length === 0 ? 'error' : 'ready'}
                  onRetryUsers={() => { refetchUsers(); }}
                  dashboardStats={dashboardStats}
                  statsReady={hasDashboardData}
                  hideRevenue={!(canViewRevenue || canOpenSection(staff, 'revenue'))}
                  membershipEntries={membershipEntries}
                  moneyState={membershipLoad}
                  moneyStale={membershipStale}
                  onRetryMoney={() => { loadAllMembershipEntries(true); }}
                  onRefreshMoney={() => { loadAllMembershipEntries(true); }}
                  onNavigateToMembers={(tabFilter) => {
                    setActiveSidebarSection('members');
                    if (tabFilter) setActiveTab(tabFilter);
                  }}
                  onSelectUser={(u) => setSelectedUser(u)}
                  onRenewUser={canOpenSection(staff, 'members') ? (u) => { setEditingUser(u); setEditStartsOnRenew(true); setIsEditing(true); } : undefined}
                  onOpenRenewals={canOpenSection(staff, 'renewals') ? () => setActiveSidebarSection('renewals') : undefined}
                  onAddMember={canOpenSection(staff, 'members') ? () => setIsAddingMember(true) : undefined}
                />
              </ErrorBoundary>
            )}

            {!memberPage && isTrainer && !trainerSeesAll && !canDeleteMembers && !canImportMembers && !canExportPdf && effectiveSection === 'members' && (
              <ErrorBoundary fallbackTitle="My members failed to load" onReset={() => refetchUsers()}><TrainerMembersSection users={users} usersState={isUsersPending ? (isUsersError || isUsersPaused ? 'error' : 'loading') : isUsersError && users.length === 0 ? 'error' : 'ready'} onRetry={() => { refetchUsers(); }} /></ErrorBoundary>
            )}
            {!memberPage && (!isTrainer || trainerSeesAll || canDeleteMembers || canImportMembers || canExportPdf) && effectiveSection === 'members' && (
              <ErrorBoundary fallbackTitle="Members Section failed to load" onReset={() => refetchUsers()}>
                <MembersSection
                  users={users}
                  searchTerm={debouncedSearchTerm}
                  onSearchTermChange={setSearchTerm}
                  activeTab={activeTab}
                  onActiveTabChange={setActiveTab}
                  totalMembersCount={dashboardStats.total}
                  isRefreshing={isFetchingUsers}
                  isDownloadingPDF={isDownloadingPDF}
                  loadingStates={memberLoadingStates}
                  isDeleting={memberDeletingStates}
                  getAmountPaid={getAmountPaid}
                  onFetchUsers={() => refetchUsers()}
                  onDownloadPDF={canExportPdf ? handleDownloadAllMembersPDF : undefined}
                  onImportCSV={canImportMembers ? () => setShowImport(true) : undefined}
                  onOpenAddMember={() => setIsAddingMember(true)}
                  onSelectUser={(u) => setSelectedUser(u)}
                  onEditUser={(u) => {
                    setEditingUser(u);
                    setIsEditing(true);
                  }}
                  onNotifyUser={(u) => {
                    setSelectedUserForNotification(u);
                    setShowNotificationModal(true);
                  }}
                  onPrintThermal={(u) => setPrintingThermalUser(u)}
                  onShowConfirm={showConfirm}
                />
              </ErrorBoundary>
            )}

            {!memberPage && effectiveSection === 'attendance' && (
              <ErrorBoundary fallbackTitle="Attendance & Check-in failed to load">
                <AttendanceSection users={users} onSelectUser={(u) => openMemberPage(u, 'attendance')} />
              </ErrorBoundary>
            )}

            {!memberPage && effectiveSection === 'renewals' && (
              <ErrorBoundary fallbackTitle="Renewals Section failed to load" onReset={() => refetchUsers()}>
                <RenewalsSection
                  users={users}
                  isRefreshing={isFetchingUsers}
                  isLoading={isLoadingUsers}
                  isError={isUsersError}
                  loadingStates={renewalLoadingStates}
                  onRefresh={() => refetchUsers()}
                  onApproveRenewal={handleRenewalApproval}
                  onRejectRenewal={handleRenewalRejection}
                  onSelectUser={(u) => setSelectedUser(u)}
                />
              </ErrorBoundary>
            )}

            {!memberPage && effectiveSection === 'revenue' && (
              <ErrorBoundary fallbackTitle="Revenue Section failed to load">
                <RevenueSection
                  membershipEntries={membershipEntries}
                  selectedMonth={selectedMonth}
                  selectedYear={selectedYear}
                  onMonthChange={setSelectedMonth}
                  onYearChange={setSelectedYear}
                  currentYear={currentYear}
                  loadState={membershipLoad}
                  onRetry={() => { void loadAllMembershipEntries(true); }}
                />
              </ErrorBoundary>
            )}

            {!memberPage && effectiveSection === 'reports' && (
              <ErrorBoundary fallbackTitle="Reports Section failed to load">
                <Reports
                  users={users}
                  membershipEntries={membershipEntries}
                  revenueState={membershipLoad}
                  revenueStale={membershipStale}
                  usersState={isUsersPending ? (isUsersError || isUsersPaused ? 'error' : 'loading') : isUsersError && users.length === 0 ? 'error' : 'ready'}
                  onRetryUsers={() => { refetchUsers(); }}
                  onRetryRevenue={() => { loadAllMembershipEntries(true).then(ok => { if (ok) historyLoadedRef.current = true; }); }}
                />
              </ErrorBoundary>
            )}

            {!memberPage && effectiveSection === 'store-revenue' && (
              <ErrorBoundary fallbackTitle="Store Revenue failed to load">
                <StoreRevenue />
              </ErrorBoundary>
            )}

            {!memberPage && effectiveSection === 'verify-receipt' && (
              <ErrorBoundary fallbackTitle="Receipt Verification failed to load">
                <ReceiptVerificationSection
                  onOpenMember={(userId) => {
                    const matched = users.find(u => String(u._id) === String(userId));
                    if (matched) setSelectedUser(matched);
                    return Boolean(matched);
                  }}
                />
              </ErrorBoundary>
            )}

            {!memberPage && effectiveSection === 'expenses' && (
              <ErrorBoundary fallbackTitle="Expenses Section failed to load">
                <Expenses
                  getRevenue={calculateMonthlyRevenue}
                  revenueState={membershipLoad}
                  onRetryRevenue={() => { loadAllMembershipEntries(true).then(ok => { if (ok) historyLoadedRef.current = true; }); }}
                />
              </ErrorBoundary>
            )}

            {!memberPage && effectiveSection === 'store' && (
              <ErrorBoundary fallbackTitle="Store Management failed to load">
                <StoreManagement />
              </ErrorBoundary>
            )}

            {!memberPage && effectiveSection === 'inbox' && (
              <ErrorBoundary fallbackTitle="Inquiries failed to load">
                <InboxSection
                  onCountsChange={handleInboxCounts}
                  updatedLead={inboxUpdatedLead}
                  onConvertToMember={(lead) => {
                    setConvertingLead(lead);
                    setIsAddingMember(true);
                  }}
                />
              </ErrorBoundary>
            )}

            {!memberPage && effectiveSection === 'follow-ups' && (
              <ErrorBoundary fallbackTitle="Follow-ups failed to load">
                <FollowUpsSection
                  users={users}
                  usersState={isUsersPending ? (isUsersError || isUsersPaused ? 'error' : 'loading') : isUsersError && users.length === 0 ? 'error' : 'ready'}
                  onRetryUsers={() => { refetchUsers(); }}
                  onSelectUser={(u) => setSelectedUser(u)}
                />
              </ErrorBoundary>
            )}

            {!memberPage && effectiveSection === 'pt' && (
              <ErrorBoundary fallbackTitle="Personal Training failed to load">
                <PTSection users={users} />
              </ErrorBoundary>
            )}

            {!memberPage && effectiveSection === 'plans' && (
              <ErrorBoundary fallbackTitle="Diet & Workout failed to load">
                <PlansSection />
              </ErrorBoundary>
            )}

            {!memberPage && effectiveSection === 'website-assets' && (
              <ErrorBoundary fallbackTitle="Website Assets failed to load">
                <WebsiteAssets />
              </ErrorBoundary>
            )}

            <ImportMembersModal open={showImport} onClose={() => setShowImport(false)} onImported={() => refetchUsers()} />
            {!memberPage && effectiveSection === 'staff' && (
              <ErrorBoundary fallbackTitle="Staff failed to load"><StaffSection onOpenPermissions={() => goToSection('permissions')} /></ErrorBoundary>
            )}
            {!memberPage && effectiveSection === 'permissions' && (
              <ErrorBoundary fallbackTitle="Permissions failed to load"><PermissionsSection /></ErrorBoundary>
            )}
            {!memberPage && effectiveSection === 'settings' && (
              <ErrorBoundary fallbackTitle="Settings failed to load" onReset={() => fetchSettings()}>
                <SettingsPage
                  state={settings ? 'ready' : settingsFailed && !isLoadingSettings ? 'error' : 'loading'}
                  onRetry={fetchSettings}
                  sections={settings ? [
                    { id: 'plans', label: 'Plans and prices', node: (
                      <PlanPricingSection planPricing={settings.planPricing} onSave={(data) => handleSaveSettings('planPricing', data)} isSaving={isSavingSettings} />
                    ) },
                    { id: 'price-changes', label: 'Price changes', node: (
                      <PriceHistorySection priceHistory={settings.priceHistory ?? []} currentPrices={(settings.planPricing || {}) as Record<string, number>} />
                    ) },
                    { id: 'gym', label: 'Gym details', node: (
                      <GymInfoSection gymInfo={settings.gymInfo} onSave={(data) => handleSaveSettings('gymInfo', data)}
                        paymentSettings={settings.paymentSettings} onSavePayment={(data) => handleSaveSettings('paymentSettings', data)} isSaving={isSavingSettings} />
                    ) },
                    { id: 'features', label: 'Features', node: (
                      <FeaturesSection features={settings.gymInfo?.features} geofence={settings.gymInfo?.geofence} onSave={(data) => handleSaveSettings('gymInfo', data)} isSaving={isSavingSettings} />
                    ) },
                    // WhatsApp's token and test sends are the owner's: the server allows only them
                    ...(isOwner ? [{ id: 'whatsapp', label: 'WhatsApp', node: <WhatsAppSection /> }] : []),
                    { id: 'offers', label: 'Offers', node: (
                      <OffersSection offers={settings.offers || []} planPricing={(settings.planPricing || {}) as Record<string, number>}
                        onSave={(data) => handleSaveSettings('offers', data)} isSaving={isSavingSettings} />
                    ) },
                    { id: 'records', label: 'Records check', node: (
                      <DataHealthSection onOpenMember={(id) => openMemberPage({ _id: id } as User, 'settings')}
                        onRecordsChanged={() => { refetchUsers(); loadAllMembershipEntries(true); }} />
                    ) },
                  ] : []}
                />
              </ErrorBoundary>
            )}
            </div>
          </React.Suspense>
        </div>
      </div>

      {/* Global Modals in Suspense */}
      <React.Suspense fallback={null}>
        {selectedUser && (
          <UserViewModal
            user={selectedUser}
            onClose={() => setSelectedUser(null)}
            onRefresh={() => refetchUsers()}
            onOpenFullPage={(u) => openMemberPage(u, effectiveSection)}
          />
        )}

        {isEditing && editingUser && (
          <EditUserModal
            user={editingUser}
            startOnRenew={editStartsOnRenew}
            onClose={() => {
              setIsEditing(false);
              setEditingUser(null);
              setEditStartsOnRenew(false);
            }}
            onSave={() => {
              refetchUsers();
              queryClient.invalidateQueries({ queryKey: DASHBOARD_STATS_QUERY_KEY });
              loadAllMembershipEntries();
              setIsEditing(false);
              setEditingUser(null);
              setEditStartsOnRenew(false);
            }}
          />
        )}

        {isAddingMember && (
          <AddUserModal
            initialValues={convertingLead ? {
              name: convertingLead.name,
              email: convertingLead.email,
              phone: convertingLead.phone,
            } : undefined}
            onClose={() => {
              setIsAddingMember(false);
              setConvertingLead(null);
            }}
            onSuccess={() => {
              if (convertingLead) {
                updateInquiry(convertingLead._id, { status: 'joined', followUpAt: null }).then(setInboxUpdatedLead).catch(() => {});
                setConvertingLead(null);
              }
              refetchUsers();
              queryClient.invalidateQueries({ queryKey: DASHBOARD_STATS_QUERY_KEY });
              loadAllMembershipEntries();
              setIsAddingMember(false);
            }}
          />
        )}

        <NotificationModal
          user={selectedUserForNotification}
          isOpen={showNotificationModal}
          isNotifying={notifyingId !== null && notifyingId === selectedUserForNotification?._id}
          onClose={() => {
            setShowNotificationModal(false);
            setSelectedUserForNotification(null);
          }}
          onSendNotification={(userId, email, name) => {
            const isExpired = selectedUserForNotification
              ? isSubscriptionExpired(selectedUserForNotification.endDate)
              : false;
            notifyMember(userId, email, name, isExpired);
          }}
        />

        <LogoutModal
          isOpen={showLogoutModal}
          onClose={() => setShowLogoutModal(false)}
          onConfirm={confirmLogout}
        />

        <ConfirmActionPopup
          confirmAction={confirmAction}
          onCancel={() =>
            setConfirmAction({ visible: false, action: null, userId: null, name: '' })
          }
          onProceed={handleConfirmProceed}
        />

        <CommandPalette
          isOpen={isCommandPaletteOpen}
          onClose={() => setIsCommandPaletteOpen(false)}
          users={users}
          usersState={isUsersPending ? (isUsersError || isUsersPaused ? 'error' : 'loading') : isUsersError && users.length === 0 ? 'error' : 'ready'}
          onSelectUser={(user) => setSelectedUser(user)}
          onAddMember={canOpenSection(staff, 'members') ? () => setIsAddingMember(true) : undefined}
          onNavigateSection={(sectionId) => {
            goToSection(sectionId);
            setIsSidebarOpen(false);
          }}
          onSyncData={() => refetchUsers()}
        />

        <ThermalReceiptModal
          user={printingThermalUser}
          onClose={() => setPrintingThermalUser(null)}
        />
      </React.Suspense>
    </div>
  );
};

const AdminPanelWithBilling: React.FC = () => (
  <BillingGate><AdminPanel /></BillingGate>
);

export default AdminPanelWithBilling;