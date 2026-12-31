import React, { useRef, useState, useEffect, useMemo } from 'react';
import { numberCodec, useSessionState } from '../../hooks/useSessionState';
import {
  X,
  UserPlus,
  Download,
  RefreshCw,
  Loader2,
  Edit,
  Trash,
  Printer,
  FileText,
  Bell,
  CheckCircle,
  Search,
  ChevronLeft,
  ChevronRight,
  Upload,
  Users,
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { User } from '../../types/user';
import { exportMembersToCSV } from '../../utils/exportUtils';
import {
  isSubscriptionExpiring,
  isSubscriptionExpired,
  normalizePlanKey,
  getPlanLabel,
} from '../../utils/helpers';
import { MembersTableSkeleton } from './ContentSkeletons';

import { useGymInfoStore } from '../../store/useGymInfoStore';
import { toISTDateString, getDaysLeft, comparePlanKeys } from '../../utils/helpers';
import { downloadMemberReceipt, previewMemberReceipt } from '../../utils/memberReceipt';
import { useBrand } from '../../hooks/useBrand';
import { useCanDo, useHasAction } from '../../store/useAuthStore';
import { Avatar } from './AdminPageHeader';
import { pageWindow } from './Pager';

interface MemberTab {
  id: string;
  label: string;
  isPlan?: boolean;
}

const BASE_MEMBER_TABS: MemberTab[] = [
  { id: 'all', label: 'All' },
  { id: 'pending', label: 'Payment due' },
  { id: 'expiring-soon', label: 'Ending soon' },
  { id: 'expired', label: 'Lapsed' },
  { id: 'protein-users', label: 'Protein buyers' },
];

interface MembersSectionProps {
  users: User[];
  searchTerm: string;
  onSearchTermChange: (val: string) => void;
  activeTab: string;
  onActiveTabChange: (tabId: string) => void;
  /** @deprecated Not read: the count comes from `users`, since dashboard stats are 0 without dashboard access. */
  totalMembersCount?: number;
  isRefreshing: boolean;
  /** The list failed to load and nothing is cached: say so, with Retry, instead of "No members yet" */
  loadError?: boolean;
  isDownloadingPDF: boolean;
  loadingStates: { [key: string]: boolean };
  isDeleting: { [key: string]: boolean };
  getAmountPaid: (user: User) => string;
  onFetchUsers: () => void;
  onDownloadPDF?: () => void;
  onImportCSV?: () => void;
  /** Left out for staff the server won't let add members */
  onOpenAddMember?: () => void;
  onSelectUser: (user: User) => void;
  onEditUser: (user: User) => void;
  onNotifyUser: (user: User) => void;
  onPrintThermal: (user: User) => void;
  onShowConfirm: (action: 'approve' | 'delete', userId: string, name: string) => void;
}

const MembersSection: React.FC<MembersSectionProps> = ({
  users,
  searchTerm,
  onSearchTermChange,
  activeTab,
  onActiveTabChange,
  isRefreshing,
  loadError = false,
  isDownloadingPDF,
  loadingStates,
  isDeleting,
  getAmountPaid,
  onFetchUsers,
  onDownloadPDF,
  onImportCSV,
  onOpenAddMember,
  onSelectUser,
  onEditUser,
  onNotifyUser,
  onPrintThermal,
  onShowConfirm,
}) => {
  const brand = useBrand();
  const canDeleteMembers = useHasAction('deleteMembers');
  // Hide what the server would refuse from this staff member
  const canEdit = useCanDo('editMember');
  const canApprove = useCanDo('approvePayment');
  const canRemind = useCanDo('remindMember');
  const canReceipts = useCanDo('memberReceipts');
  const tabsRef = useRef<HTMLDivElement>(null);
  const tabButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  // Local instant search input for 0-latency typing
  const [localSearch, setLocalSearch] = useState(searchTerm);

  useEffect(() => {
    setLocalSearch(searchTerm);
  }, [searchTerm]);

  const handleSearchChange = (val: string) => {
    setLocalSearch(val);
    onSearchTermChange(val);
  };

  // Fetch live plan pricing so dynamically configured plans immediately show in member tabs
  const { planPricing, fetchPlanPricing } = useGymInfoStore();

  useEffect(() => {
    fetchPlanPricing();
  }, [fetchPlanPricing]);

  // Dynamically generate plan categories based on Settings planPricing + any plans existing in users
  const memberTabs = useMemo<MemberTab[]>(() => {
    const rawPlansSet = new Set<string>();

    // 1. From settings plan pricing
    if (planPricing && typeof planPricing === 'object') {
      Object.keys(planPricing).forEach((key) => {
        if (key) rawPlansSet.add(key.trim());
      });
    }

    // 2. From registered members
    users.forEach((u) => {
      if (!u.isGuest && u.plan && typeof u.plan === 'string' && u.plan.trim()) {
        rawPlansSet.add(u.plan.trim());
      }
    });

    // Deduplicate plans using their canonical normalized key or original key
    const seenNormalized = new Map<string, string>(); // normalizedKey -> originalKey
    rawPlansSet.forEach((planKey) => {
      const norm = normalizePlanKey(planKey);
      const key = norm || planKey.toLowerCase();
      if (!seenNormalized.has(key)) {
        seenNormalized.set(key, planKey);
      }
    });

    // Shortest plan first, day passes included, the same order as every other plan list
    const sortedPlans = Array.from(seenNormalized.entries()).sort(([normA, keyA], [normB, keyB]) =>
      comparePlanKeys(keyA, keyB) || normA.localeCompare(normB));

    const dynamicPlanTabs: MemberTab[] = sortedPlans.map(([normKey, originalKey]) => ({
      id: normKey,
      label: getPlanLabel(originalKey || normKey),
      isPlan: true,
    }));

    return [...BASE_MEMBER_TABS, ...dynamicPlanTabs];
  }, [planPricing, users]);

  const activeTabConfig =
    memberTabs.find((tab) => tab.id === activeTab) ?? memberTabs[0];

  const handleTabClick = (tabId: string, buttonEl?: HTMLButtonElement | null) => {
    if (tabId === activeTab) return;
    onActiveTabChange(tabId);

    const container = tabsRef.current;
    const target = buttonEl ?? tabButtonRefs.current[tabId];
    if (container && target) {
      const nextScrollLeft =
        target.offsetLeft - container.offsetWidth / 2 + target.offsetWidth / 2;
      container.scrollTo({ left: nextScrollLeft, behavior: 'smooth' });
    }
  };

  // Optimized single-pass member filtering
  const filteredUsers = useMemo(() => {
    const trimmedSearch = (searchTerm || '').trim().toLowerCase();
    const numericSearch = trimmedSearch.replace(/\D/g, '');
    const hasSearch = trimmedSearch.length > 0;

    // Check if the current tab is a plan category
    const currentTabObj = memberTabs.find((t) => t.id === activeTab);
    const isPlanTab = currentTabObj?.isPlan;

    const result: User[] = [];

    for (let i = 0; i < users.length; i++) {
      const user = users[i];

      // Tab Filtering first (fast reject)
      if (activeTab !== 'protein-users' && user.isGuest) continue;

      let matchesTab = true;
      const normalizedPlan = normalizePlanKey(user.plan);

      if (isPlanTab) {
        // Dynamically matches any configured or custom plan
        matchesTab =
          (normalizedPlan === activeTab ||
            (user.plan && user.plan.toLowerCase().replace(/[^a-z0-9]/g, '') === activeTab) ||
            user.plan === activeTab) &&
          !isSubscriptionExpired(user.endDate);
      } else {
        switch (activeTab) {
          case 'pending':
            matchesTab = user.paymentStatus === 'pending';
            break;
          case 'expired':
            matchesTab = isSubscriptionExpired(user.endDate);
            break;
          case 'online-payment':
            matchesTab = user.paymentMethod === 'online' && !isSubscriptionExpired(user.endDate);
            break;
          case 'protein-users':
            matchesTab = !!user.isProteinUser;
            break;
          case 'expiring-soon':
            matchesTab = isSubscriptionExpiring(user.endDate);
            break;
          case 'all':
          default:
            matchesTab = true;
        }
      }

      if (!matchesTab) continue;

      // Search Filtering
      if (hasSearch) {
        const nameMatch = (user.name || '').toLowerCase().includes(trimmedSearch);
        const emailMatch = (user.email || '').toLowerCase().includes(trimmedSearch);
        const userNumericPhone = (user.phone || '').replace(/\D/g, '');
        const phoneMatch = numericSearch !== '' && userNumericPhone.includes(numericSearch);
        const planMatch = (user.plan || '').toLowerCase().includes(trimmedSearch);
        const statusMatch = (user.paymentStatus || '').toLowerCase().includes(trimmedSearch);

        if (!nameMatch && !emailMatch && !phoneMatch && !planMatch && !statusMatch) {
          continue;
        }
      }

      result.push(user);
    }

    return result.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  }, [users, searchTerm, activeTab, memberTabs]);

  // Pagination State (Default 20 members per page)
  // Kept across refresh / section switches (sessionStorage)
  const [currentPage, setCurrentPage] = useSessionState<number>('members.page', 1, numberCodec);
  const [pageSize, setPageSize] = useSessionState<number>('members.pageSize', 20, numberCodec);

  // Reset to first page when search query, filter tab, or page size CHANGES — not on mount,
  // which would wipe the page restored above.
  const filterKeyRef = useRef(`${searchTerm}|${activeTab}|${pageSize}`);
  useEffect(() => {
    const key = `${searchTerm}|${activeTab}|${pageSize}`;
    if (key === filterKeyRef.current) return;
    filterKeyRef.current = key;
    setCurrentPage(1);
  }, [searchTerm, activeTab, pageSize]);

  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / pageSize));
  const safeCurrentPage = Math.min(currentPage, totalPages);

  const paginatedUsers = useMemo(() => {
    const startIndex = (safeCurrentPage - 1) * pageSize;
    return filteredUsers.slice(startIndex, startIndex + pageSize);
  }, [filteredUsers, safeCurrentPage, pageSize]);

  const startRecord = filteredUsers.length === 0 ? 0 : (safeCurrentPage - 1) * pageSize + 1;
  const endRecord = Math.min(safeCurrentPage * pageSize, filteredUsers.length);


  const knownTab = memberTabs.some((t) => t.id === activeTab);
  const tabId = knownTab ? activeTab : 'all';
  const tabLabel = knownTab ? activeTabConfig.label : 'All';
  // Counted here, not from dashboard stats: those stay 0 for staff without dashboard access
  const memberCount = useMemo(() => users.reduce((n, u) => (u.isGuest ? n : n + 1), 0), [users]);
  const trimmedSearch = searchTerm.trim();
  const colCount = activeTab === 'protein-users' ? 7 : 6;

  // How many each filter would show, for the counts on the chips (search not applied)
  const tabCounts = useMemo(() => {
    const c: Record<string, number> = { all: memberCount, pending: 0, 'expiring-soon': 0, expired: 0, 'protein-users': 0 };
    for (const u of users) {
      if (u.isProteinUser) c['protein-users'] += 1;
      if (u.isGuest) continue;
      if (u.paymentStatus === 'pending') c.pending += 1;
      if (isSubscriptionExpired(u.endDate)) c.expired += 1;
      else if (isSubscriptionExpiring(u.endDate)) c['expiring-soon'] += 1;
    }
    return c;
  }, [users, memberCount]);

  /** Membership validity as a chip. */
  const validityMark = (user: User) => {
    if (user.isGuest) return <span className="chip chip-mute">Not a member</span>;
    if (user.isFrozen) return <span className="chip chip-info">Paused</span>;
    const daysLeft = getDaysLeft(user.endDate);
    if (daysLeft < 0) {
      const ago = Math.abs(daysLeft);
      return <span className="chip chip-bad">Lapsed {ago === 1 ? 'yesterday' : `${ago} days ago`}</span>;
    }
    if (daysLeft === 0) return <span className="chip chip-warn">Ends today</span>;
    if (daysLeft <= 7) return <span className="chip chip-warn">Ends in {daysLeft} {daysLeft === 1 ? 'day' : 'days'}</span>;
    return <span className="chip chip-ok">{daysLeft} days left</span>;
  };

  const paymentMark = (user: User) =>
    user.paymentStatus === 'confirmed'
      ? <span className="chip chip-ok">Paid</span>
      : <span className="chip chip-warn">Payment due</span>;

  const paidBy = (user: User) => (user.paymentMethod === 'online' ? 'Online' : 'Cash');

  const emptyState = () => {
    if (loadError && users.length === 0) {
      return (
        <div role="alert" className="empty">
          <span className="empty-icon" aria-hidden="true"><RefreshCw size={20} /></span>
          <b>Members didn’t load.</b>
          <p className="text-[13.5px]">Check the connection and try again.</p>
          <button type="button" onClick={onFetchUsers} className="btn-primary st-btn-sm mt-3"><RefreshCw className="h-4 w-4" aria-hidden="true" />Retry</button>
        </div>
      );
    }
    if (trimmedSearch) {
      return (
        <div className="empty">
          <span className="empty-icon" aria-hidden="true"><Search size={20} /></span>
          <b>No {activeTab === 'all' ? 'members' : <>members in {tabLabel}</>} match “{trimmedSearch}”.</b>
          <p className="text-[13.5px]">Search looks at names, phone numbers, emails and plans.</p>
          <span className="mt-2 inline-flex gap-2">
            {activeTab !== 'all' && (
              <button type="button" onClick={() => handleTabClick('all')} className="st-act">Search all members</button>
            )}
            <button type="button" onClick={() => handleSearchChange('')} className="st-act">Clear search</button>
          </span>
        </div>
      );
    }
    if (memberCount === 0) {
      return (
        <div className="empty">
          <span className="empty-icon" aria-hidden="true"><Users size={20} /></span>
          <b>No members yet.</b>
          {onOpenAddMember && (
            <>
              <p className="max-w-sm text-[13.5px]">Add your first member, or bring in an existing list from a CSV file.</p>
              <span className="mt-3 inline-flex flex-wrap justify-center gap-2">
                <button type="button" onClick={onOpenAddMember} className="btn-primary st-btn-sm"><UserPlus className="h-4 w-4" aria-hidden="true" />Add your first member</button>
                {onImportCSV && <button type="button" onClick={onImportCSV} className="btn-outline st-btn-sm"><Upload className="h-4 w-4" aria-hidden="true" />Import a CSV</button>}
              </span>
            </>
          )}
        </div>
      );
    }
    if (tabId === 'all') {
      return <div className="empty"><b>No members to show.</b></div>;
    }
    const byTab: Record<string, string> = {
      pending: 'Nobody has a payment waiting for approval.',
      expired: 'No lapsed memberships. Everyone is current.',
      'expiring-soon': 'No memberships end in the next 7 days.',
      'protein-users': 'No protein or store customers yet.',
    };
    return (
      <div className="empty">
        <span className="empty-icon" aria-hidden="true"><CheckCircle size={20} /></span>
        <b>{byTab[activeTab] ?? `No active members on the ${tabLabel} plan.`}</b>
        <button type="button" onClick={() => handleTabClick('all')} className="st-act mt-2">Show all members</button>
      </div>
    );
  };

  const contact = (user: User) => (
    <><span className="st-num">{user.phone}</span>{user.phone && user.email ? ' · ' : ''}{user.email}</>
  );

  /** Row actions, the same on both layouts. */
  const actions = (user: User, wide: boolean) => (
    <>
      {user.paymentStatus === 'pending' && canApprove && (
        <button type="button" disabled={loadingStates[user._id]}
          onClick={() => onShowConfirm('approve', user._id, user.name)}
          className={`st-act is-ok ${wide ? 'mr-1' : 'mr-auto'}`}>
          {loadingStates[user._id] ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <CheckCircle className="h-3.5 w-3.5" aria-hidden="true" />}
          {wide ? 'Approve' : 'Approve payment'}
        </button>
      )}
      {wide && user.paymentStatus === 'confirmed' && !user.isGuest && (
        <>
          <button type="button" onClick={() => onPrintThermal(user)} title="Print slip" aria-label={`Print slip for ${user.name}`} className="st-icon-btn">
            <Printer className="h-4 w-4" aria-hidden="true" />
          </button>
          {canReceipts && (
            <button type="button" onClick={() => downloadMemberReceipt(user._id)} title="Download receipt" aria-label={`Download receipt for ${user.name}`} className="st-icon-btn">
              <Download className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </>
      )}
      {!wide && user.paymentStatus === 'confirmed' && !user.isGuest && canReceipts && (
        <button type="button" onClick={() => previewMemberReceipt(user._id)} aria-label={`Receipt for ${user.name}`} className="st-icon-btn">
          <FileText className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
      {wide && !user.isGuest && canRemind && (isSubscriptionExpiring(user.endDate) || isSubscriptionExpired(user.endDate)) && (
        <button type="button" onClick={() => onNotifyUser(user)} title="Send renewal reminder" aria-label={`Send renewal reminder to ${user.name}`} className="st-icon-btn !text-[rgb(var(--c-amber-600))]">
          <Bell className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
      {!user.isGuest && canEdit && (
        <button type="button" onClick={() => onEditUser(user)} title="Edit" aria-label={`Edit ${user.name}`} className="st-icon-btn">
          <Edit className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
      {!user.isGuest && canDeleteMembers && (
        <button type="button" disabled={isDeleting[user._id]}
          onClick={() => onShowConfirm('delete', user._id, user.name)}
          title="Delete" aria-label={`Delete ${user.name}`} className="st-icon-btn is-danger">
          {isDeleting[user._id] ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Trash className="h-4 w-4" aria-hidden="true" />}
        </button>
      )}
    </>
  );

  const loadingRows = isRefreshing && filteredUsers.length === 0;

  return (
    <div className="space-y-5">
      {/* Heading, count, tools */}
      <header className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 tabIndex={-1} className="st-page-title">Members</h1>
          <p className="st-page-sub" aria-live="polite" aria-atomic="true">
            <span className="st-num font-semibold text-[rgb(var(--ink))]">{filteredUsers.length}</span>
            {tabId === 'all'
              ? ` ${filteredUsers.length === 1 ? 'member' : 'members'}`
              : <> of <span className="st-num">{memberCount}</span> · {tabLabel}</>}
            {trimmedSearch && <> · matching “{trimmedSearch}”</>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              exportMembersToCSV(
                filteredUsers,
                `${brand.name.replace(/[^a-z0-9]+/gi, '_').toLowerCase()}_members_${activeTab}_${toISTDateString(new Date())}.csv`
              );
              toast.success(`Exported ${filteredUsers.length} members to CSV`);
            }}
            disabled={filteredUsers.length === 0}
            className="st-act !h-10"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" /> Export this list
          </button>
          {onImportCSV && (
            <button type="button" onClick={onImportCSV} className="st-act !h-10">
              <Upload className="h-3.5 w-3.5" aria-hidden="true" /> Import CSV
            </button>
          )}
          {onDownloadPDF && (
            <button type="button" onClick={onDownloadPDF} disabled={isDownloadingPDF || users.length === 0} className="st-act !h-10">
              {isDownloadingPDF ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <FileText className="h-3.5 w-3.5" aria-hidden="true" />}
              {isDownloadingPDF ? 'Preparing PDF…' : 'PDF report'}
            </button>
          )}
          <button type="button" onClick={onFetchUsers} disabled={isRefreshing} className="st-act !h-10">
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
            {isRefreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </header>

      <section aria-label="Member list" className="st-card">
        {/* Search and filters */}
        <div className="flex flex-col gap-3 border-b border-[rgb(var(--surface-200))] p-3 sm:p-4 xl:flex-row xl:items-center">
          <label className="relative block w-full shrink-0 xl:w-72">
            <span className="sr-only">Search members</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[rgb(var(--surface-400))]" aria-hidden="true" />
            <input
              type="search"
              spellCheck={false}
              autoComplete="off"
              value={localSearch}
              onChange={(e) => handleSearchChange(e.target.value)}
              placeholder="Name, phone or email"
              className="input-field h-10 w-full pl-9 pr-9 text-[14px] [&::-webkit-search-cancel-button]:appearance-none"
            />
            {localSearch && (
              <button type="button" onClick={() => handleSearchChange('')} aria-label="Clear search"
                className="st-icon-btn absolute right-1 top-1/2 !h-8 !w-8 -translate-y-1/2">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </label>
          <div ref={tabsRef} role="group" aria-label="Filter members" className="st-chips min-w-0 xl:flex-wrap">
            {memberTabs.map((tab) => {
              const active = activeTab === tab.id;
              const n = tabCounts[tab.id];
              return (
                <button
                  key={tab.id}
                  ref={(el) => { tabButtonRefs.current[tab.id] = el; }}
                  type="button"
                  aria-pressed={active}
                  onClick={(e) => handleTabClick(tab.id, e.currentTarget)}
                >
                  {tab.label}{n !== undefined && <span className="st-chip-n">{n}</span>}
                </button>
              );
            })}
          </div>
        </div>

        {/* Phone: stacked cards */}
        <div className="md:hidden">
          {filteredUsers.length === 0 ? (
            loadingRows ? <MembersTableSkeleton rows={4} /> : emptyState()
          ) : (
            <ul className="st-rows">
              {paginatedUsers.map((user) => (
                <li key={user._id} className="px-3 py-3">
                  <button type="button" onClick={() => onSelectUser(user)} className="flex w-full items-start gap-3 text-left">
                    <Avatar name={user.name} photo={user.photo} size="md" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-2">
                        <span className="truncate text-[15px] font-semibold text-[rgb(var(--ink))]">{user.name}</span>
                        {user.isGuest && <span className="chip chip-mute">guest</span>}
                      </span>
                      <span className="st-who-sub mt-0.5">{contact(user)}</span>
                      <span className="mt-0.5 block truncate text-[13px] text-[rgb(var(--surface-600))]">
                        {getPlanLabel(user.plan)} · <span className="st-num">{getAmountPaid(user)}</span> · {paidBy(user)}
                      </span>
                      <span className="mt-2 flex flex-wrap gap-1.5">
                        {paymentMark(user)}
                        {validityMark(user)}
                      </span>
                      {activeTab === 'protein-users' && !!user.storeBalance && user.storeBalance > 0 && (
                        <span className="mt-1.5 block text-[13px] font-medium text-[rgb(var(--c-rose-700))]">Store balance due ₹{user.storeBalance.toLocaleString('en-IN')}</span>
                      )}
                    </span>
                  </button>
                  <div className="mt-2 flex items-center justify-end gap-1 pl-[52px]">{actions(user, false)}</div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Desktop: the table, head sticks under the top line */}
        <div className="st-scroll-x st-sticky-wrap hidden md:block">
          <table className="st-table st-sticky">
            <caption className="sr-only">Members, {tabLabel}, page {safeCurrentPage} of {totalPages}</caption>
            <thead>
              <tr>
                <th scope="col">Member</th>
                <th scope="col">Plan</th>
                <th scope="col">Payment</th>
                <th scope="col">Membership</th>
                {activeTab === 'protein-users' && <th scope="col" className="r">Store balance</th>}
                <th scope="col" className="r">Renewals</th>
                <th scope="col" className="r"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={colCount} className={loadingRows ? '!p-0' : ''}>
                    {loadingRows ? <MembersTableSkeleton rows={5} /> : emptyState()}
                  </td>
                </tr>
              ) : (
                paginatedUsers.map((user) => (
                  <tr key={user._id} className="group">
                    <td className="max-w-[20rem]">
                      <button type="button" onClick={() => onSelectUser(user)} className="st-who max-w-full">
                        <Avatar name={user.name} photo={user.photo} />
                        <span className="min-w-0">
                          <span className="st-who-name">
                            {user.name}
                            {user.isGuest && <span className="ml-2 text-xs font-normal text-[rgb(var(--surface-500))]">guest</span>}
                          </span>
                          <span className="st-who-sub">{contact(user)}</span>
                        </span>
                      </button>
                    </td>
                    <td className="whitespace-nowrap">
                      <span className="block text-[rgb(var(--ink))]">{getPlanLabel(user.plan)}</span>
                      <span className="block text-[12.5px] text-[rgb(var(--surface-500))]"><span className="st-num">{getAmountPaid(user)}</span> · {paidBy(user)}</span>
                    </td>
                    <td>{paymentMark(user)}</td>
                    <td>{validityMark(user)}</td>
                    {activeTab === 'protein-users' && (
                      <td className="money">
                        {user.storeBalance && user.storeBalance > 0
                          ? <span className="text-[rgb(var(--c-rose-700))]">₹{user.storeBalance.toLocaleString('en-IN')}</span>
                          : <span className="font-normal text-[rgb(var(--surface-400))]">–</span>}
                      </td>
                    )}
                    <td className="r st-num">{user.renewalCount || 0}</td>
                    <td className="whitespace-nowrap !py-1.5 text-right">
                      <span className="inline-flex items-center justify-end gap-0.5">{actions(user, true)}</span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Paging */}
        {filteredUsers.length > 0 && (
          <nav aria-label="Pages" className="st-pager border-t border-[rgb(var(--surface-200))]">
            <div className="flex items-center gap-4">
              <span className="st-num">
                <span className="font-semibold text-[rgb(var(--ink))]">{startRecord}–{endRecord}</span> of {filteredUsers.length}
              </span>
              <label className="flex items-center gap-2">
                Per page
                <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))} className="st-select st-num">
                  {[10, 20, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
            </div>
            {totalPages > 1 && (
              <div className="flex items-center gap-1">
                <button type="button" onClick={() => setCurrentPage((p) => Math.max(1, p - 1))} disabled={safeCurrentPage <= 1} aria-label="Previous page" className="st-page-btn">
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </button>
                {pageWindow(safeCurrentPage, totalPages).map((p, idx) => (p === 'gap'
                  ? <span key={`gap-${idx}`} className="px-1" aria-hidden="true">…</span>
                  : (
                    <button key={p} type="button" onClick={() => setCurrentPage(p)} aria-current={safeCurrentPage === p ? 'page' : undefined}
                      aria-label={`Page ${p}`} className="st-page-btn">
                      {p}
                    </button>
                  )))}
                <button type="button" onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))} disabled={safeCurrentPage >= totalPages} aria-label="Next page" className="st-page-btn">
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            )}
          </nav>
        )}
      </section>
    </div>
  );
};

export default React.memo(MembersSection);
