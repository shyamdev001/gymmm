import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient, Expense, getExpenses } from '../utils/apiClient';
import { getAllSalesPaged, getCategories, getProducts, getSales, Product, ProductCategory, StoreSale } from '../utils/storeApi';

/**
 * Shared React Query hooks for admin sections.
 *
 * AdminPanel unmounts a section when you leave it. Keeping server data in the shared
 * QueryClient (instead of component useState) means coming back shows the cached data
 * instantly and refreshes it in the background, with no full-page spinner.
 *
 * Keys are grouped so a mutation can invalidate one family (e.g. ['expenses']) and every
 * section that shows that data refreshes.
 */
export const adminKeys = {
  expenses: ['expenses'] as const,
  expensesYear: (year: number) => ['expenses', 'year', year] as const,
  expensesMonth: (year: number, month: number) => ['expenses', 'month', year, month] as const,
  storeSales: ['storeSales'] as const,
  storeSalesYear: (year: number, view: SalesView) => ['storeSales', year, view] as const,
  storeProducts: (includeInactive: boolean) => ['storeProducts', includeInactive] as const,
  storeCategories: ['storeCategories'] as const,
  attendance: (date: string) => ['attendance', date] as const,
};

// Admin data changes rarely while a page is open; data is still refreshed on revisit
// once stale, on window focus, and immediately after a mutation via invalidation.
const STALE = 60 * 1000;
const GC = 30 * 60 * 1000;

export const useExpensesYear = (year: number, enabled = true) =>
  useQuery<Expense[]>({
    queryKey: adminKeys.expensesYear(year),
    queryFn: () => getExpenses(undefined, year),
    staleTime: STALE,
    gcTime: GC,
    enabled,
  });

export const useExpensesMonth = (month: number, year: number) =>
  useQuery<Expense[]>({
    queryKey: adminKeys.expensesMonth(year, month),
    queryFn: () => getExpenses(month, year),
    staleTime: STALE,
    gcTime: GC,
    placeholderData: keepPreviousData,
  });

/** 'light' = totals only, 'revenue' = + items/paymentMode, 'full' = populated records */
export type SalesView = 'light' | 'revenue' | 'full';

export const useStoreSalesYear = (
  year: number,
  { view = 'light', enabled = true }: { view?: SalesView; enabled?: boolean } = {}
) =>
  useQuery<StoreSale[]>({
    queryKey: adminKeys.storeSalesYear(year, view),
    // The full list (member + product names) comes in bounded pages; the lean totals views
    // (light / revenue, used by Reports and Store Revenue) stay one unpaged answer for the year.
    queryFn: () => (view === 'full'
      ? getAllSalesPaged(year)
      : getSales({
        year,
        lightweight: view === 'light',
        view: view === 'revenue' ? 'revenue' : undefined,
      })),
    staleTime: STALE,
    gcTime: GC,
    enabled,
    placeholderData: keepPreviousData,
  });

export const useStoreProducts = (includeInactive = false, enabled = true) =>
  useQuery<Product[]>({
    queryKey: adminKeys.storeProducts(includeInactive),
    queryFn: () => getProducts(includeInactive),
    staleTime: STALE,
    gcTime: GC,
    enabled,
  });

export const useStoreCategories = (enabled = true) =>
  useQuery<ProductCategory[]>({
    queryKey: adminKeys.storeCategories,
    queryFn: getCategories,
    staleTime: 5 * 60 * 1000,
    gcTime: GC,
    enabled,
  });

export interface MemberAttendanceLog {
  _id: string;
  date: string;
  checkInTime: string;
  method?: string;
  status?: string;
}

export interface MemberAttendanceStats {
  memberId: string;              // added client-side to tell apart placeholder data from another member
  totalDays: number;
  monthDays: number;
  recentLogs: MemberAttendanceLog[]; // latest 30 visits
  calendarMonth: string;             // YYYY-MM covered by monthLogs
  monthLogs: MemberAttendanceLog[];  // every visit in calendarMonth
}

export const monthKeyOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

/**
 * GET /api/attendance/member/:id?month=YYYY-MM — shared by MemberDetailPage and
 * UserViewModal, so opening either after the other is instant.
 */
export const useMemberAttendanceStats = (userId: string | undefined, monthKey: string) => {
  const q = useQuery<MemberAttendanceStats>({
    queryKey: ['memberAttendanceStats', userId, monthKey],
    enabled: Boolean(userId),
    staleTime: STALE,
    gcTime: GC,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await apiClient(`/api/attendance/member/${userId}?month=${monthKey}`, { method: 'GET' });
      const data = await res.json();
      if (!res.ok || data.status !== 'success') throw new Error(data.message || 'Failed to load attendance');
      return { ...data.data, memberId: userId as string };
    },
  });
  // keepPreviousData spans key changes: never show another member's numbers
  const data = q.data && q.data.memberId !== userId ? undefined : q.data;
  return { ...q, data };
};

/** Invalidators for mutations: refresh every cached view of that data. */
export const useAdminInvalidate = () => {
  const qc = useQueryClient();
  return {
    expenses: () => qc.invalidateQueries({ queryKey: adminKeys.expenses }),
    store: () => Promise.all([
      qc.invalidateQueries({ queryKey: adminKeys.storeSales }),
      qc.invalidateQueries({ queryKey: ['storeProducts'] }),
      qc.invalidateQueries({ queryKey: adminKeys.storeCategories }),
    ]),
    storeSales: () => qc.invalidateQueries({ queryKey: adminKeys.storeSales }),
    attendance: () => qc.invalidateQueries({ queryKey: ['attendance'] }),
    memberAttendance: (id?: string) => qc.invalidateQueries({ queryKey: id ? ['memberAttendanceStats', id] : ['memberAttendanceStats'] }),
  };
};
