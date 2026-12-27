import { describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ThermalReceiptModal from './ThermalReceiptModal';
import type { User } from '../../types/user';

vi.mock('../../hooks/useBrand', () => ({
  useBrand: () => ({ name: 'Ironside Fitness', shortName: 'IRONSIDE', address: '12 Mill Road, Pune', phone: '9800012345', tagline: '' }),
}));

const base = {
  _id: '65f0c0ffee0000000000abcd', name: 'Kabir Shah', email: 'k@example.test', phone: '9811111111', dob: '', photo: '',
  plan: '3month', startDate: '2026-11-01T00:00:00Z', endDate: '2027-02-01T00:00:00Z', paymentMethod: 'cash',
  paymentStatus: 'confirmed', subscriptionStatus: 'active',
} as User;

const paid = { ...base, membershipHistory: [
  { type: 'join', date: '2026-11-01T06:00:00Z', duration: '3 Months', amount: 2700, paymentMode: 'upi', plan: '3month', paymentStatus: 'confirmed' },
] } as User;

const slip = () => document.getElementById('thermal-receipt-content') as HTMLElement;

describe('Receipt slip', () => {
  test('prints this gym, the real payment and nothing invented', () => {
    render(<ThermalReceiptModal user={paid} onClose={() => {}} />);
    const s = slip();
    expect(s).toHaveTextContent('Ironside Fitness');
    expect(s).toHaveTextContent('12 Mill Road, Pune');
    expect(s).toHaveTextContent('RCP-0000ABCD');
    expect(s).toHaveTextContent('₹2,700');
    expect(s).toHaveTextContent(/upi/i);
    expect(s).toHaveTextContent(/1 Nov 2026/);
    expect(s).toHaveTextContent(/Kabir Shah/);
    expect(s.textContent).not.toMatch(/star gym|tax invoice|gst|free|locker|non-refundable|front desk admin/i);
  });

  test('an unpaid entry is clearly not a receipt of money', () => {
    const pending = { ...base, paymentStatus: 'pending', membershipHistory: [
      { type: 'join', date: '2026-11-01T06:00:00Z', duration: '3 Months', amount: 2700, paymentMode: 'cash', plan: '3month', paymentStatus: 'pending' },
    ] } as User;
    render(<ThermalReceiptModal user={pending} onClose={() => {}} />);
    expect(slip()).toHaveTextContent(/not paid yet/i);
    expect(slip().textContent).not.toMatch(/received|paid on/i);
  });

  test('with no payment on record it says so rather than printing a list price', () => {
    render(<ThermalReceiptModal user={{ ...base, membershipHistory: [] } as User} onClose={() => {}} />);
    expect(screen.getByText(/no payment on record/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /print/i })).not.toBeInTheDocument();
  });

  test('is a labelled dialog that closes on Escape and the Close button', async () => {
    const onClose = vi.fn();
    render(<ThermalReceiptModal user={paid} onClose={onClose} />);
    expect(screen.getByRole('dialog', { name: /receipt slip/i })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getAllByRole('button', { name: /close/i })[0]);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  test('renders nothing without a member', () => {
    const { container } = render(<ThermalReceiptModal user={null} onClose={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  test('an advance renewal shows the day it was paid and when it starts, not the current period', () => {
    const advance = { ...paid, membershipHistory: [
      ...paid.membershipHistory!,
      { type: 'renewal', date: '2027-02-01T00:00:00Z', paidAt: '2026-12-20T06:00:00Z', duration: '1 Month', amount: 900, paymentMode: 'cash', plan: '1month', paymentStatus: 'confirmed' },
    ] } as User;
    render(<ThermalReceiptModal user={advance} onClose={() => {}} />);
    const s = slip();
    expect(s).toHaveTextContent(/paid on\s*20 Dec 2026/i);
    expect(s).toHaveTextContent(/starts\s*1 Feb 2027/i);
    expect(s).toHaveTextContent('₹900');
    expect(s.textContent).not.toMatch(/valid/i);
  });

  test('a renewal waiting for payment after a paid join prints the paid join', () => {
    const waiting = { ...paid, membershipHistory: [
      ...paid.membershipHistory!,
      { type: 'renewal', date: '2027-02-01T00:00:00Z', duration: '1 Month', amount: 900, paymentMode: 'cash', plan: '1month', paymentStatus: 'pending' },
    ] } as User;
    render(<ThermalReceiptModal user={waiting} onClose={() => {}} />);
    expect(slip()).toHaveTextContent('₹2,700');
    expect(slip()).toHaveTextContent(/receipt no/i);
  });
});
