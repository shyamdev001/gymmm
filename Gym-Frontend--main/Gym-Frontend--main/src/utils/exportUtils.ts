import { User } from '../types/user';
import { formatDateDMY, getPlanDisplayName, latestPaidOrPendingEntry } from './helpers';

/**
 * Escape CSV field to handle commas, quotes, and newlines safely,
 * and prevent CSV formula injection (=, +, -, @, \t, \r)
 */
export const escapeCsvField = (field: string | number | undefined | null): string => {
  if (field === null || field === undefined) return '""';
  let stringValue = String(field);

  // Prevent CSV Formula Injection in Excel/Calc:
  // If the cell starts with =, +, -, @, tab, or carriage return, prepend a single quote
  if (/^[=+\-@\t\r]/.test(stringValue)) {
    stringValue = `'${stringValue}`;
  }

  return `"${stringValue.replace(/"/g, '""')}"`;
};

/**
 * Export member directory list as an Excel-compatible CSV file
 */
export const exportMembersToCSV = (users: User[], filename = 'members_export.csv') => {
  const headers = [
    'Name',
    'Email',
    'Phone',
    'Gender',
    'Plan',
    'Start Date',
    'End Date',
    'Payment Status',
    'Amount (INR)',
    'Payment Method',
    'Renewals Count',
    'Address'
  ];

  const rows = users.map(user => {
    // Extract actual locked amount from membership history or plan fallback
    const amount = latestPaidOrPendingEntry(user.membershipHistory)?.amount ?? 0;

    return [
      escapeCsvField(user.name),
      escapeCsvField(user.email),
      escapeCsvField(user.phone),
      escapeCsvField(user.gender || 'N/A'),
      escapeCsvField(getPlanDisplayName(user.plan)),
      escapeCsvField(formatDateDMY(user.startDate)),
      escapeCsvField(formatDateDMY(user.endDate)),
      escapeCsvField(user.paymentStatus === 'confirmed' ? 'Paid' : 'Pending'),
      escapeCsvField(amount),
      escapeCsvField(user.paymentMethod || 'cash'),
      escapeCsvField(user.renewalCount || 0),
      escapeCsvField(user.address || '')
    ].join(',');
  });

  // Include UTF-8 BOM so Microsoft Excel renders Indian currency, names, and special characters cleanly
  const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};
