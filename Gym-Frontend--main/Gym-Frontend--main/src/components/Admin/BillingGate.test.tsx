import { beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { json } from '../../test/fetchMock';
import BillingGate, { type BillingState } from './BillingGate';

const contact = { name: 'Your software provider', phone: '9800099999', email: 'help@example.test', payUrl: 'https://pay.example.test/gym' };
const state = (over: Partial<BillingState>): BillingState => ({ enforced: true, state: 'active', daysLeft: null, expiryDate: '2027-01-10T00:00:00Z', contact, ...over });

let replies: (BillingState | 'fail')[] = [];
beforeEach(() => {
  sessionStorage.clear();
  replies = [];
  vi.stubGlobal('fetch', vi.fn(async () => {
    const r = replies.length > 1 ? replies.shift()! : replies[0];
    return r === 'fail' ? new Response('', { status: 500 }) : json({ status: 'success', data: r });
  }));
});

const app = <BillingGate><p>The app</p></BillingGate>;

describe('Billing', () => {
  test('active: just the app', async () => {
    replies = [state({})];
    render(app);
    expect(await screen.findByText('The app')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /subscription/i })).not.toBeInTheDocument();
  });

  test('due soon: a plain notice that can be hidden for this session', async () => {
    replies = [state({ state: 'due_soon', daysLeft: 5 })];
    render(app);
    const bar = await screen.findByRole('region', { name: /subscription/i });
    expect(bar).toHaveTextContent(/due on 10 Jan 2027, in 5 days/i);
    expect(bar).not.toHaveTextContent(/renews/i);
    await userEvent.click(screen.getByRole('button', { name: /hide/i }));
    expect(screen.queryByRole('region', { name: /subscription/i })).not.toBeInTheDocument();
    expect(sessionStorage.getItem('billing:dismissed')).toBe('1');
  });

  test('grace: says when access pauses and cannot be hidden', async () => {
    replies = [state({ state: 'grace', daysLeft: 2 })];
    render(app);
    const bar = await screen.findByRole('region', { name: /subscription/i });
    expect(bar).toHaveTextContent(/ended on 10 Jan 2027.*pauses in 2 days/i);
    expect(screen.queryByRole('button', { name: /hide/i })).not.toBeInTheDocument();
  });

  test('locked: replaces the app, and "check again" says what it found', async () => {
    replies = [state({ state: 'locked', reason: 'expired' }), state({ state: 'locked', reason: 'expired' })];
    render(app);
    expect(await screen.findByRole('heading', { level: 1, name: /admin access is paused/i })).toBeInTheDocument();
    expect(screen.queryByText('The app')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /9800099999/ })).toHaveAttribute('href', 'tel:9800099999');
    expect(screen.getByRole('button', { name: /sign out/i })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /check again/i }));
    expect(await screen.findByRole('status')).toHaveTextContent(/still shows as unpaid/i);
  });

  test('locked, then paid: "check again" opens the app', async () => {
    replies = [state({ state: 'locked' }), state({ state: 'active' })];
    render(app);
    await userEvent.click(await screen.findByRole('button', { name: /check again/i }));
    expect(await screen.findByText('The app')).toBeInTheDocument();
  });

  test('a failed check never locks anyone out', async () => {
    replies = ['fail'];
    render(app);
    expect(await screen.findByText('The app')).toBeInTheDocument();
  });
});
