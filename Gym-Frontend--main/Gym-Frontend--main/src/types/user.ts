/** Self-service renewal waiting for admin approval / online payment (server: user.pendingRenewal). */
export interface PendingRenewal {
  requestedPlan: string;
  requestedStartDate?: string;
  calculatedEndDate?: string;
  previousPlan?: string;
  previousEndDate?: string;
  amount?: number;
  paymentMethod?: string;
  orderId?: string | null;
  requestedAt?: string;
}

/** True for a self-service renewal request (pendingRenewal) or a legacy pending/pending member. */
export const hasPendingRenewal = (u: Pick<User, 'pendingRenewal' | 'subscriptionStatus' | 'paymentStatus'>): boolean =>
  Boolean(u.pendingRenewal?.requestedPlan) ||
  (u.subscriptionStatus === 'pending' && u.paymentStatus === 'pending');

export interface User {
  _id: string;
  assignedTrainer?: string | null;
  pendingRenewal?: PendingRenewal | null;
  name: string;
  email: string;
  phone: string;
  gender?: string;
  address?: string;
  dob: string;
  photo: string;
  plan: string;
  startDate: string;
  endDate: string;
  paymentMethod: string;
  paymentStatus: string;
  subscriptionStatus: string;
  isFrozen?: boolean;
  freezeReason?: string;
  frozenAt?: string;
  freezeHistory?: {
    frozenAt: string;
    resumedAt?: string;
    daysFrozen?: number;
    reason?: string;
    originalEndDate?: string;
    newEndDate?: string;
  }[];
  originalJoinDate?: string;
  monthlyRevenue?: {
    month: number;
    year: number;
    amount: number;
    isRenewal: boolean;
    plan: string;
    startDate: string;
  }[];
  renewals?: {
    plan: string;
    startDate: string;
    endDate: string;
    paymentMethod: string;
    renewedAt?: string;
    previousAmount: number;
    newAmount: number;
    previousPlan?: string;
  }[];
  renewalCount?: number;
  isProteinUser?: boolean;
  storeBalance?: number;
  isGuest?: boolean;
  pin?: string;
  hasCustomPin?: boolean;
  membershipHistory?: {
    type: 'join' | 'renewal';
    date: string;
    duration: string;
    amount: number;
    paymentMode: string;
    plan: string;
    paymentStatus: string;
    /** When the money arrived; for renewals `date` is the start day, which can be later */
    paidAt?: string | null;
    transactionId?: string;
    notes?: string;
  }[];
}
