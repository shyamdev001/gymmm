/** Whole rupees, Indian digit grouping: 125000.4 → "₹1,25,000". */
export const formatINR = (amount: number | null | undefined): string =>
  `₹${Math.round(Number(amount) || 0).toLocaleString('en-IN')}`;
