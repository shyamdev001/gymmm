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
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import { User } from '../../types/user';
import { exportMembersToCSV } from '../../utils/exportUtils';
import {
  getPhotoUrl,
  handleImageError,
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
import { useHasAction } from '../../store/useAuthStore';
import StatusMark from '../pictogram/StatusMark';

const LINK = 'text-[13px] font-semibold text-foil underline decoration-1 underline-offset-4 hover:text-slate-900 transition-colors';
const TOOL = 'inline-flex items-center gap-1.5 text-slate-500 hover:text-slate-900 transition-colors disabled:opacity-40 disabled:cursor-not-allowed';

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
  isDownloadingPDF: boolean;
  loadingStates: { [key: string]: boolean };
  isDeleting: { [key: string]: boolean };
  getAmountPaid: (user: User) => string;
  onFetchUsers: () => void;
  onDownloadPDF?: () => void;
  onImportCSV?: () => void;
  onOpenAddMember: () => void;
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
  const colCount = activeTab === 'protein-users' ? 8 : 7;

  /** Membership validity as a printed mark. */
  const validityMark = (user: User) => {
    if (user.isGuest) return <StatusMark tone="quiet">Not a member</StatusMark>;
    if (user.isFrozen) return <StatusMark tone="paused">Paused</StatusMark>;
    const daysLeft = getDaysLeft(user.endDate);
    if (daysLeft < 0) {
      const ago = Math.abs(daysLeft);
      return <StatusMark tone="late">Lapsed {ago === 1 ? 'yesterday' : `${ago} days ago`}</StatusMark>;
    }
    if (daysLeft === 0) return <StatusMark tone="due">Ends today</StatusMark>;
    if (daysLeft <= 7) return <StatusMark tone="due">Ends in {daysLeft} {daysLeft === 1 ? 'day' : 'days'}</StatusMark>;
    return <StatusMark tone="ok">{daysLeft} days left</StatusMark>;
  };

  const paymentMark = (user: User) =>
    user.paymentStatus === 'confirmed'
      ? <StatusMark tone="ok">Paid</StatusMark>
      : <StatusMark tone="due">Payment due</StatusMark>;

  const paidBy = (user: User) => (user.paymentMethod === 'online' ? 'Online' : 'Cash');

  const emptyState = () => {
    if (trimmedSearch) {
      return (
        <>
          <p className="text-[15px] text-slate-700">
            No {activeTab === 'all' ? 'members' : <>members in <span className="font-semibold">{tabLabel}</span></>} match “{trimmedSearch}”.
          </p>
          <p className="mt-1 text-[13px] text-slate-500">Search looks at names, phone numbers, emails and plans.</p>
          <span className="mt-4 inline-flex gap-5">
            {activeTab !== 'all' && (
              <button type="button" onClick={() => handleTabClick('all')} className={LINK}>Search all members</button>
            )}
            <button type="button" onClick={() => handleSearchChange('')} className={LINK}>Clear search</button>
          </span>
        </>
      );
    }
    if (memberCount === 0) {
      return (
        <>
          <p className="text-[15px] text-slate-700">No members yet.</p>
          <p className="mt-1 text-[13px] text-slate-500">Add your first member, or bring in an existing list from a CSV file.</p>
          <button type="button" onClick={onOpenAddMember} className="btn-primary mt-5"><UserPlus className="h-4 w-4" aria-hidden="true" />Add member</button>
        </>
      );
    }
    if (tabId === 'all') {
      return <p className="text-[15px] text-slate-700">No members to show.</p>;
    }
    const byTab: Record<string, string> = {
      pending: 'Nobody has a payment waiting for approval.',
      expired: 'No lapsed memberships. Everyone is current.',
      'expiring-soon': 'No memberships end in the next 7 days.',
      'protein-users': 'No protein or store customers yet.',
    };
    return (
      <>
        <p className="text-[15px] text-slate-700">{byTab[activeTab] ?? `No active members on the ${tabLabel} plan.`}</p>
        <button type="button" onClick={() => handleTabClick('all')} className={`${LINK} mt-4`}>Show all members</button>
      </>
    );
  };

  const iconBtn = 'inline-flex h-10 w-10 md:h-8 md:w-8 items-center justify-center rounded-[3px] text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40';

  return (
    <div className="space-y-6 animate-tabFade">
      {/* Heading, count, search */}
      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-[22px] font-semibold text-slate-900">Members</h1>
          <p className="mt-1 text-[13.5px] text-slate-500" aria-live="polite" aria-atomic="true">
            <span className="font-mono text-slate-900">{filteredUsers.length}</span>
            {tabId === 'all'
              ? ` ${filteredUsers.length === 1 ? 'member' : 'members'}`
              : <> of <span className="font-mono">{memberCount}</span> · {tabLabel}</>}
            {trimmedSearch && <> · matching “{trimmedSearch}”</>}
          </p>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <label className="relative block w-full sm:w-72">
            <span className="sr-only">Search members</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" aria-hidden="true" />
            <input
              type="search"
              spellCheck={false}
              autoComplete="off"
              value={localSearch}
              onChange={(e) => handleSearchChange(e.target.value)}
              placeholder="Name, phone or email"
              className="h-10 w-full rounded-[3px] border border-slate-300 bg-transparent pl-9 pr-9 [&::-webkit-search-cancel-button]:appearance-none text-[14px] text-slate-900 placeholder:text-slate-500 focus:border-foil focus:outline-none"
            />
            {localSearch && (
              <button type="button" onClick={() => handleSearchChange('')} aria-label="Clear search"
                className="absolute right-1.5 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-[3px] text-slate-500 hover:text-slate-900">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </label>
          <button type="button" onClick={onOpenAddMember} className="btn-primary shrink-0">
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            Add member
          </button>
        </div>
      </header>

      {/* Filters */}
      <div className="relative border-b border-slate-200">
        <div ref={tabsRef} role="group" aria-label="Filter members" className="no-scrollbar -mb-px flex gap-x-6 overflow-x-auto md:flex-wrap md:overflow-visible">
          {memberTabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                ref={(el) => { tabButtonRefs.current[tab.id] = el; }}
                type="button"
                aria-pressed={active}
                onClick={(e) => handleTabClick(tab.id, e.currentTarget)}
                className={`shrink-0 whitespace-nowrap border-b py-2.5 text-[14px] transition-colors focus-visible:-outline-offset-2 ${
                  active ? 'border-foil font-semibold text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Secondary tools */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px]">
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
          className={TOOL}
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" /> Export this list
        </button>
        {onImportCSV && (
          <button type="button" onClick={onImportCSV} className={TOOL}>
            <Upload className="h-3.5 w-3.5" aria-hidden="true" /> Import CSV
          </button>
        )}
        {onDownloadPDF && (
          <button type="button" onClick={onDownloadPDF} disabled={isDownloadingPDF || users.length === 0} className={TOOL}>
            {isDownloadingPDF ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <FileText className="h-3.5 w-3.5" aria-hidden="true" />}
            {isDownloadingPDF ? 'Preparing PDF…' : 'PDF report'}
          </button>
        )}
        <button type="button" onClick={onFetchUsers} disabled={isRefreshing} className={`${TOOL} sm:ml-auto`}>
          <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
          {isRefreshing ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      {/* Phone: register rows */}
      <div className="md:hidden">
        {filteredUsers.length === 0 ? (
          isRefreshing ? <MembersTableSkeleton rows={4} /> : <div className="py-14 text-center">{emptyState()}</div>
        ) : (
          <ul className="divide-y divide-slate-200 border-y border-slate-200">
            {paginatedUsers.map((user) => (
              <li key={user._id} className="py-3.5">
                <button type="button" onClick={() => onSelectUser(user)} className="flex w-full items-start gap-3 text-left">
                  <img className="h-11 w-11 shrink-0 rounded-[2px] object-cover" src={getPhotoUrl(user.photo)} alt="" onError={handleImageError} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2">
                      <span className="truncate text-[15px] font-semibold text-slate-900">{user.name}</span>
                      {user.isGuest && <span className="text-xs text-slate-500">guest</span>}
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-slate-500"><span className="font-mono">{user.phone}</span>{user.phone && user.email ? ' · ' : ''}{user.email}</span>
                    <span className="mt-0.5 block truncate text-[13px] text-slate-500">
                      {getPlanLabel(user.plan)} · <span className="font-mono">{getAmountPaid(user)}</span> · {paidBy(user)}
                    </span>
                    <span className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
                      {paymentMark(user)}
                      {validityMark(user)}
                    </span>
                    {activeTab === 'protein-users' && !!user.storeBalance && user.storeBalance > 0 && (
                      <span className="mt-1 block text-[13px] text-oxblood">Store balance due ₹{user.storeBalance.toLocaleString('en-IN')}</span>
                    )}
                  </span>
                </button>
                <div className="mt-2 flex items-center justify-end gap-1 pl-14">
                  {user.paymentStatus === 'pending' && (
                    <button type="button" disabled={loadingStates[user._id]}
                      onClick={() => onShowConfirm('approve', user._id, user.name)}
                      className="mr-auto inline-flex h-8 items-center gap-1.5 rounded-[3px] border border-emerald-500/60 px-3 text-[13px] font-semibold text-emerald-500 transition-colors hover:bg-emerald-50 disabled:opacity-40">
                      {loadingStates[user._id] ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <CheckCircle className="h-3.5 w-3.5" aria-hidden="true" />}
                      Approve payment
                    </button>
                  )}
                  {user.paymentStatus === 'confirmed' && !user.isGuest && (
                    <button type="button" onClick={() => previewMemberReceipt(user._id)} aria-label={`Receipt for ${user.name}`} className={iconBtn}>
                      <FileText className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                  {!user.isGuest && (
                    <button type="button" onClick={() => onEditUser(user)} aria-label={`Edit ${user.name}`} className={iconBtn}>
                      <Edit className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                  {!user.isGuest && canDeleteMembers && (
                    <button type="button" disabled={isDeleting[user._id]}
                      onClick={() => onShowConfirm('delete', user._id, user.name)}
                      aria-label={`Delete ${user.name}`} className={`${iconBtn} hover:!text-oxblood`}>
                      {isDeleting[user._id] ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Trash className="h-4 w-4" aria-hidden="true" />}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Desktop: the register */}
      <div className="hidden overflow-x-auto border-y border-slate-200 md:block">
        <table className="w-full border-collapse text-left">
          <caption className="sr-only">Members, {tabLabel}, page {safeCurrentPage} of {totalPages}</caption>
          <thead>
            <tr className="border-b border-foil/50 text-[13px] text-slate-500">
              <th scope="col" className="py-3 pl-3 pr-3 font-semibold">Member</th>
              <th scope="col" className="px-3 py-3 font-semibold">Plan</th>
              <th scope="col" className="px-3 py-3 font-semibold">Paid by</th>
              <th scope="col" className="px-3 py-3 font-semibold">Payment</th>
              {activeTab === 'protein-users' && <th scope="col" className="px-3 py-3 text-right font-semibold">Store balance</th>}
              <th scope="col" className="px-3 py-3 text-right font-semibold">Renewals</th>
              <th scope="col" className="px-3 py-3 font-semibold">Membership</th>
              <th scope="col" className="sticky right-0 bg-[rgb(var(--surface-50))] py-3 pl-3 pr-3 text-right font-semibold"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-[14px]">
            {filteredUsers.length === 0 ? (
              <tr>
                <td colSpan={colCount} className={isRefreshing ? 'p-4' : 'py-16 text-center'}>
                  {isRefreshing ? <MembersTableSkeleton rows={5} /> : emptyState()}
                </td>
              </tr>
            ) : (
              (() => {
                let lastLetter = '';
                return paginatedUsers.map((user) => {
                  const firstLetter = (user.name || '?').trim().charAt(0).toUpperCase();
                  const showLetter = firstLetter !== lastLetter;
                  lastLetter = firstLetter;
                  return (
                    <React.Fragment key={user._id}>
                      {showLetter && (
                        <tr aria-hidden="true">
                          <td colSpan={colCount} className="px-3 pb-1 pt-4">
                            <span className="flex items-center gap-3">
                              <span className="font-numeral text-[20px] leading-none text-foil">{firstLetter}</span>
                              <span className="h-px flex-1 bg-slate-200" />
                            </span>
                          </td>
                        </tr>
                      )}
                      <tr className="group transition-colors hover:bg-slate-200">
                        <td className="py-2.5 pl-3 pr-3">
                          <button type="button" onClick={() => onSelectUser(user)} className="flex items-center gap-3 text-left">
                            <img className="h-9 w-9 shrink-0 rounded-[2px] object-cover" src={getPhotoUrl(user.photo)} alt="" onError={handleImageError} />
                            <span className="min-w-0 max-w-[15rem]">
                              <span className="block truncate font-semibold text-slate-900 group-hover:underline group-hover:decoration-foil group-hover:underline-offset-4">
                                {user.name}
                                {user.isGuest && <span className="ml-2 text-xs font-normal text-slate-500">guest</span>}
                              </span>
                              <span className="block truncate text-xs text-slate-500"><span className="font-mono">{user.phone}</span>{user.phone && user.email ? ' · ' : ''}{user.email}</span>
                            </span>
                          </button>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <span className="block text-slate-900">{getPlanLabel(user.plan)}</span>
                          <span className="block font-mono text-xs text-slate-500">{getAmountPaid(user)}</span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-slate-700">{paidBy(user)}</td>
                        <td className="px-3 py-2.5">{paymentMark(user)}</td>
                        {activeTab === 'protein-users' && (
                          <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono">
                            {user.storeBalance && user.storeBalance > 0
                              ? <span className="text-oxblood">₹{user.storeBalance.toLocaleString('en-IN')}</span>
                              : <span className="text-slate-500">–</span>}
                          </td>
                        )}
                        <td className="px-3 py-2.5 text-right font-mono text-slate-700">{user.renewalCount || 0}</td>
                        <td className="px-3 py-2.5">{validityMark(user)}</td>
                        <td className="sticky right-0 whitespace-nowrap bg-white py-2 pl-3 pr-3 text-right transition-colors group-hover:bg-[rgb(var(--surface-50))]">
                          <span className="inline-flex items-center justify-end gap-0.5">
                            {user.paymentStatus === 'pending' && (
                              <button type="button" disabled={loadingStates[user._id]}
                                onClick={() => onShowConfirm('approve', user._id, user.name)}
                                className="mr-1 inline-flex h-8 items-center gap-1.5 rounded-[3px] border border-emerald-500/60 px-2.5 text-[13px] font-semibold text-emerald-500 transition-colors hover:bg-emerald-50 disabled:opacity-40">
                                {loadingStates[user._id] ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <CheckCircle className="h-3.5 w-3.5" aria-hidden="true" />}
                                Approve
                              </button>
                            )}
                            {user.paymentStatus === 'confirmed' && !user.isGuest && (
                              <>
                                <button type="button" onClick={() => onPrintThermal(user)} title="Print slip" aria-label={`Print slip for ${user.name}`} className={iconBtn}>
                                  <Printer className="h-4 w-4" aria-hidden="true" />
                                </button>
                                <button type="button" onClick={() => downloadMemberReceipt(user._id)} title="Download receipt" aria-label={`Download receipt for ${user.name}`} className={iconBtn}>
                                  <Download className="h-4 w-4" aria-hidden="true" />
                                </button>
                              </>
                            )}
                            {!user.isGuest && (isSubscriptionExpiring(user.endDate) || isSubscriptionExpired(user.endDate)) && (
                              <button type="button" onClick={() => onNotifyUser(user)} title="Send renewal reminder" aria-label={`Send renewal reminder to ${user.name}`} className={`${iconBtn} !text-amber-500`}>
                                <Bell className="h-4 w-4" aria-hidden="true" />
                              </button>
                            )}
                            {!user.isGuest && (
                              <button type="button" onClick={() => onEditUser(user)} title="Edit" aria-label={`Edit ${user.name}`} className={iconBtn}>
                                <Edit className="h-4 w-4" aria-hidden="true" />
                              </button>
                            )}
                            {!user.isGuest && canDeleteMembers && (
                              <button type="button" disabled={isDeleting[user._id]}
                                onClick={() => onShowConfirm('delete', user._id, user.name)}
                                title="Delete" aria-label={`Delete ${user.name}`} className={`${iconBtn} hover:!text-oxblood`}>
                                {isDeleting[user._id] ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Trash className="h-4 w-4" aria-hidden="true" />}
                              </button>
                            )}
                          </span>
                        </td>
                      </tr>
                    </React.Fragment>
                  );
                });
              })()
            )}
          </tbody>
        </table>
      </div>

      {/* Paging */}
      {filteredUsers.length > 0 && (
        <nav aria-label="Pages" className="flex flex-col items-center justify-between gap-4 text-[13px] text-slate-500 sm:flex-row">
          <div className="flex items-center gap-4">
            <span>
              <span className="font-mono text-slate-900">{startRecord}–{endRecord}</span> of <span className="font-mono">{filteredUsers.length}</span>
            </span>
            <label className="flex items-center gap-2">
              Per page
              <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))}
                className="rounded-[3px] border border-slate-300 bg-transparent px-2 py-1 font-mono text-[13px] text-slate-900 focus:border-foil focus:outline-none">
                {[10, 20, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
          </div>
          {totalPages > 1 && (
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => setCurrentPage((p) => Math.max(1, p - 1))} disabled={safeCurrentPage <= 1} aria-label="Previous page" className={iconBtn}>
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>
              {Array.from({ length: totalPages }, (_, i) => i + 1)
                .filter((p) => p === 1 || p === totalPages || Math.abs(p - safeCurrentPage) <= 1)
                .map((p, idx, arr) => (
                  <React.Fragment key={p}>
                    {idx > 0 && p - arr[idx - 1] > 1 && <span className="px-1 text-slate-500" aria-hidden="true">…</span>}
                    <button type="button" onClick={() => setCurrentPage(p)} aria-current={safeCurrentPage === p ? 'page' : undefined}
                      aria-label={`Page ${p}`}
                      className={`h-8 min-w-8 rounded-[3px] px-2 font-mono transition-colors ${safeCurrentPage === p ? 'border border-foil/70 text-slate-900' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'}`}>
                      {p}
                    </button>
                  </React.Fragment>
                ))}
              <button type="button" onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))} disabled={safeCurrentPage >= totalPages} aria-label="Next page" className={iconBtn}>
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}
        </nav>
      )}
    </div>
  );
};

export default React.memo(MembersSection);
