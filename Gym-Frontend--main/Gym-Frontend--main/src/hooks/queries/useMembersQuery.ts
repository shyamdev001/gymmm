import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-hot-toast';
import { apiClient } from '../../utils/apiClient';
import { User } from '../../types/user';

export const MEMBERS_QUERY_KEY = ['members'];
/** The member list stays fresh this long (mutations invalidate it straight away). */
export const MEMBERS_STALE_MS = 5 * 60 * 1000;
export const DASHBOARD_STATS_QUERY_KEY = ['dashboard-stats'];

interface DashboardStats {
  total: number;
  paid: number;
  pending: number;
  expired: number;
  monthly: number;
  twoMonth: number;
  threeMonth: number;
  sixMonth: number;
  yearly: number;
  expiringSoon: number;
  totalRevenue: number;
}

/**
 * Hook to fetch all members with automatic background caching & refetch
 */

// Keys so AdminPanel can show per-row "working…" state for in-flight mutations (useMutationState)
export const MEMBER_MUTATION_KEYS = {
  approve: ['member-mutation', 'approve'],
  delete: ['member-mutation', 'delete'],
  approveRenewal: ['member-mutation', 'approve-renewal'],
  rejectRenewal: ['member-mutation', 'reject-renewal'],
} as const;

const statusFromEnd = (endDate?: string) => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const end = endDate ? new Date(endDate) : null;
  return end && !isNaN(end.getTime()) && end >= today ? 'active' : 'expired';
};

/** Mirrors userController.approvePayment so the row, history and renewals are right before the refetch */
const applyApprovalOptimistically = (u: User): User => {
  const pr = (u as any).pendingRenewal;
  let next: any = { ...u, paymentStatus: 'confirmed' };
  if (pr?.requestedPlan) {
    next = {
      ...next,
      plan: pr.requestedPlan,
      startDate: pr.requestedStartDate || u.startDate,
      endDate: pr.calculatedEndDate || u.endDate,
      renewals: [...(u.renewals || []), {
        plan: pr.requestedPlan,
        startDate: pr.requestedStartDate,
        endDate: pr.calculatedEndDate,
        paymentMethod: pr.paymentMethod || u.paymentMethod,
        renewedAt: new Date().toISOString(),
        previousPlan: pr.previousPlan,
        previousAmount: 0,
        newAmount: pr.amount || 0,
      }],
      pendingRenewal: undefined,
    };
  }
  if (u.membershipHistory?.length) {
    let done = false;
    next.membershipHistory = u.membershipHistory.map((h) => {
      if (!done && h.paymentStatus === 'pending') { done = true; return { ...h, paymentStatus: 'confirmed' }; }
      return h;
    });
  }
  next.subscriptionStatus = statusFromEnd(next.endDate);
  return next as User;
};

/** Mirrors userController.rejectRenewal (was a blanket 'expired', wrong for members still in date) */
const applyRejectionOptimistically = (u: User): User => {
  const pr = (u as any).pendingRenewal;
  const endDate = pr?.previousEndDate || u.endDate;
  return {
    ...u,
    endDate,
    subscriptionStatus: statusFromEnd(endDate),
    membershipHistory: u.membershipHistory?.filter((h) => !(h.type === 'renewal' && h.paymentStatus === 'pending')),
    pendingRenewal: undefined,
  } as User;
};

export function useMembersQuery(skipBalances = false) {
  return useQuery<User[]>({
    queryKey: [...MEMBERS_QUERY_KEY, { skipBalances }],
    queryFn: async ({ signal }) => {
      const url = skipBalances ? `/api/users?skipBalances=true` : `/api/users`;
      const response = await apiClient(url, { method: 'GET', signal });
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.message || 'Failed to fetch users');
      }
      const data = await response.json();
      return data.data?.users || [];
    },
    // The whole member list is the heaviest admin request: don't refetch it on every tab
    // switch / window focus. Every member mutation invalidates MEMBERS_QUERY_KEY, and screens
    // still have their refresh buttons; it refreshes on remount once 5 minutes old.
    staleTime: MEMBERS_STALE_MS,
    refetchOnWindowFocus: false,
  });
}

/**
 * Hook to fetch dashboard statistics summary
 */
export function useDashboardStatsQuery(enabled = true) {
  return useQuery<DashboardStats>({
    enabled,
    queryKey: DASHBOARD_STATS_QUERY_KEY,
    queryFn: async ({ signal }) => {
      const response = await apiClient('/api/users/dashboard-summary', { method: 'GET', signal });
      if (!response.ok) throw new Error('Failed to fetch dashboard summary');
      const data = await response.json();
      return (
        data.data || {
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
        }
      );
    },
    refetchInterval: 5 * 60 * 1000, // 5 min auto background sync
  });
}

/**
 * Optimistic Payment Approval Mutation
 */
export function useApprovePaymentMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: MEMBER_MUTATION_KEYS.approve,
    mutationFn: async (userId: string) => {
      const response = await apiClient(`/api/users/approve/${userId}`, {
        method: 'PATCH',
      });

      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.message || 'Failed to approve payment');
      }
      return response.json();
    },
    // Instant Optimistic Update
    onMutate: async (userId: string) => {
      await queryClient.cancelQueries({ queryKey: MEMBERS_QUERY_KEY });

      const previousQueries = queryClient.getQueriesData<User[]>({ queryKey: MEMBERS_QUERY_KEY });

      queryClient.setQueriesData<User[]>({ queryKey: MEMBERS_QUERY_KEY }, (old) => {
        if (!old) return [];
        return old.map((user) =>
          user._id === userId ? applyApprovalOptimistically(user) : user
        );
      });

      return { previousQueries };
    },
    onError: (err: any, _userId, context) => {
      if (context?.previousQueries) {
        context.previousQueries.forEach(([queryKey, data]) => {
          queryClient.setQueryData(queryKey, data);
        });
      }
      toast.error(err.message || 'Failed to approve payment');
    },
    onSuccess: () => {
      toast.success('Payment approved successfully!');
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: MEMBERS_QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: DASHBOARD_STATS_QUERY_KEY });
    },
  });
}

/**
 * Optimistic Member Delete Mutation
 */
export type DeleteMemberReason = 'left' | 'mistake';
export type DeleteMemberInput = string | { userId: string; reason?: DeleteMemberReason };

export function useDeleteMemberMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: MEMBER_MUTATION_KEYS.delete,
    mutationFn: async (input: DeleteMemberInput) => {
      const userId = typeof input === 'string' ? input : input.userId;
      const reason = typeof input === 'string' ? 'left' : (input.reason || 'left');
      const response = await apiClient(`/api/users/${userId}?reason=${reason}`, {
        method: 'DELETE',
      });

      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.message || 'Failed to delete member');
      }
      return response.json();
    },
    // Instant Optimistic Update
    onMutate: async (input: DeleteMemberInput) => {
      const userId = typeof input === 'string' ? input : input.userId;
      await queryClient.cancelQueries({ queryKey: MEMBERS_QUERY_KEY });

      const previousQueries = queryClient.getQueriesData<User[]>({ queryKey: MEMBERS_QUERY_KEY });

      queryClient.setQueriesData<User[]>({ queryKey: MEMBERS_QUERY_KEY }, (old) => {
        if (!old) return [];
        return old.filter((user) => user._id !== userId);
      });

      return { previousQueries };
    },
    onError: (err: any, _userId, context) => {
      if (context?.previousQueries) {
        context.previousQueries.forEach(([queryKey, data]) => {
          queryClient.setQueryData(queryKey, data);
        });
      }
      toast.error(err.message || 'Failed to delete member');
    },
    onSuccess: (data: any) => {
      toast.success(data?.message || 'Member deleted successfully');
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: MEMBERS_QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: DASHBOARD_STATS_QUERY_KEY });
    },
  });
}

/**
 * Optimistic Renewal Approval Mutation
 */
export function useRenewalApprovalMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: MEMBER_MUTATION_KEYS.approveRenewal,
    mutationFn: async (userId: string) => {
      const response = await apiClient(`/api/users/approve/${userId}`, {
        method: 'PATCH',
      });

      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.message || 'Failed to approve renewal');
      }
      return response.json();
    },
    onMutate: async (userId: string) => {
      await queryClient.cancelQueries({ queryKey: MEMBERS_QUERY_KEY });
      const previousQueries = queryClient.getQueriesData<User[]>({ queryKey: MEMBERS_QUERY_KEY });

      queryClient.setQueriesData<User[]>({ queryKey: MEMBERS_QUERY_KEY }, (old) => {
        if (!old) return [];
        return old.map((u) =>
          u._id === userId ? applyApprovalOptimistically(u) : u
        );
      });

      return { previousQueries };
    },
    onError: (err: any, _userId, context) => {
      if (context?.previousQueries) {
        context.previousQueries.forEach(([queryKey, data]) => {
          queryClient.setQueryData(queryKey, data);
        });
      }
      toast.error(err.message || 'Failed to approve renewal');
    },
    onSuccess: () => {
      toast.success('Renewal approved successfully!');
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: MEMBERS_QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: DASHBOARD_STATS_QUERY_KEY });
    },
  });
}

/**
 * Optimistic Renewal Rejection Mutation
 */
export function useRenewalRejectionMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: MEMBER_MUTATION_KEYS.rejectRenewal,
    mutationFn: async (userId: string) => {
      const response = await apiClient(`/api/users/reject-renewal/${userId}`, {
        method: 'PATCH',
      });

      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.message || 'Failed to reject renewal');
      }
      return response.json();
    },
    onMutate: async (userId: string) => {
      await queryClient.cancelQueries({ queryKey: MEMBERS_QUERY_KEY });
      const previousQueries = queryClient.getQueriesData<User[]>({ queryKey: MEMBERS_QUERY_KEY });

      queryClient.setQueriesData<User[]>({ queryKey: MEMBERS_QUERY_KEY }, (old) => {
        if (!old) return [];
        return old.map((u) =>
          u._id === userId ? applyRejectionOptimistically(u) : u
        );
      });

      return { previousQueries };
    },
    onError: (err: any, _userId, context) => {
      if (context?.previousQueries) {
        context.previousQueries.forEach(([queryKey, data]) => {
          queryClient.setQueryData(queryKey, data);
        });
      }
      toast.error(err.message || 'Failed to reject renewal');
    },
    onSuccess: () => {
      toast.success('Renewal rejected successfully!');
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: MEMBERS_QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: DASHBOARD_STATS_QUERY_KEY });
    },
  });
}
