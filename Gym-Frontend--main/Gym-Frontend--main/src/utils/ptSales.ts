import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { apiClient } from './apiClient';
import { istParts } from './helpers';

/** One PT package sold: its price, dated by the day it was sold (cancelled ones are left out by the server). */
export interface PtSale { _id: string; date: string; amount: number; paymentMode?: 'cash' | 'online' }

export const ptSalesKey = (year: number) => ['ptSales', year] as const;

/**
 * PT package money for a year (GET /api/pt/commissions?view=sales). A user who may not see
 * PT money (403) gets an empty list rather than an error: their takings just leave PT out.
 */
export const getPtSales = async (year: number): Promise<PtSale[]> => {
  const res = await apiClient(`/api/pt/commissions?view=sales&year=${year}`);
  if (res.status === 403 || res.status === 404) return [];
  let body: unknown = null;
  try { body = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) {
    const msg = (body as { message?: string } | null)?.message;
    throw new Error(msg || 'Couldn’t load PT packages');
  }
  const data = (body as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];
  return data
    .filter((r): r is PtSale => !!r && typeof r === 'object' && typeof (r as PtSale).date === 'string')
    .map((r) => ({ ...r, amount: Number(r.amount) || 0 }));
};

export const usePtSalesYear = (year: number, enabled = true) =>
  useQuery<PtSale[]>({
    queryKey: ptSalesKey(year),
    queryFn: () => getPtSales(year),
    staleTime: 60 * 1000,
    gcTime: 30 * 60 * 1000,
    enabled,
    placeholderData: keepPreviousData,
  });

/** PT money in one IST month (month 0-11) */
export const ptTotalForMonth = (sales: PtSale[] | undefined, year: number, month: number): number =>
  (sales ?? []).reduce((sum, s) => {
    const p = istParts(s.date);
    return p.year === year && p.month === month ? sum + (Number(s.amount) || 0) : sum;
  }, 0);
