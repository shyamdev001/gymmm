import { describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import NotificationModal from './NotificationModal';
import type { User } from '../../types/user';

const dayFromToday = (n: number) => new Date(Date.now() + n * 864e5).toISOString();
const member = (over: Partial<User>) => ({
  _id: 'u1', name: 'Asha Rao', email: 'asha@example.com', phone: '9800000001', dob: '', photo: '', plan: '1month',
  startDate: dayFromToday(-25), endDate: dayFromToday(4), paymentMethod: 'cash', paymentStatus: 'confirmed', subscriptionStatus: 'active', ...over,
} as User);

describe('Membership reminder', () => {
  test('ending soon: says when, and how it is sent', async () => {
    const send = vi.fn();
    render(<NotificationModal user={member({})} isOpen isNotifying={false} onClose={() => {}} onSendNotification={send} />);
    expect(screen.getByRole('dialog', { name: /remind asha rao/i })).toBeInTheDocument();
    expect(screen.getByText(/ends in 4 days/i)).toBeInTheDocument();
    expect(screen.getByText(/asha@example\.com/)).toBeInTheDocument();
    expect(screen.getByText('9800000001').closest('p')).toHaveTextContent(/on whatsapp to 9800000001, if whatsapp is set up/i);
    await userEvent.click(screen.getByRole('button', { name: /send reminder/i }));
    expect(send).toHaveBeenCalledWith('u1', 'asha@example.com', 'Asha Rao');
  });

  test('ended: mentions the renewal link', () => {
    render(<NotificationModal user={member({ endDate: dayFromToday(-3) })} isOpen isNotifying={false} onClose={() => {}} onSendNotification={() => {}} />);
    expect(screen.getByText(/ended 3 days ago/i)).toBeInTheDocument();
    expect(screen.getByText(/link to renew/i)).toBeInTheDocument();
  });

  test('a phone-only member never shows the placeholder address', () => {
    render(<NotificationModal user={member({ email: 'walkin.9800000001@noemail.local' })} isOpen isNotifying={false} onClose={() => {}} onSendNotification={() => {}} />);
    expect(screen.queryByText(/noemail/)).not.toBeInTheDocument();
    expect(screen.getByText(/no email on file/i)).toBeInTheDocument();
  });

  test('while sending, the button says so and a second press does nothing', async () => {
    const send = vi.fn();
    render(<NotificationModal user={member({})} isOpen isNotifying onClose={() => {}} onSendNotification={send} />);
    const btn = screen.getByRole('button', { name: /sending/i });
    expect(btn).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(btn);
    expect(send).not.toHaveBeenCalled();
  });
});
