import { afterEach, describe, expect, test, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { json } from '../test/fetchMock';

const day = 864e5;
const member = {
  id: 'm1', name: 'Ravi Kumar', phone: '9876543210', email: 'ravi@example.test', gender: 'Male', address: 'MG Road, Pune',
  plan: '1month', startDate: new Date().toISOString(), endDate: new Date(Date.now() + 10 * day).toISOString(), daysLeft: 10,
  subscriptionState: 'active', paymentStatus: 'confirmed', paymentMethod: 'cash', hasCustomPin: true,
  stats: { totalDays: 1, monthDays: 1, checkedInToday: false }, renewals: [], membershipHistory: [], mustChangePin: false,
};

type Handler = (url: string, init: RequestInit) => Response;
const route = (handlers: Record<string, Handler>) => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const u = String(url);
    calls.push({ url: u, init });
    const key = Object.keys(handlers).find((k) => u.includes(k));
    return key ? handlers[key](u, init) : json({ status: 'error', message: 'not used here' }, 404);
  }));
  return calls;
};

const renderPortal = async () => {
  vi.resetModules();
  const { default: MemberPortal } = await import('./MemberPortal');
  return render(<MemoryRouter initialEntries={['/member']}><MemberPortal /></MemoryRouter>);
};

afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); });

describe('member sign-in validation', () => {
  test('a short number and PIN get an error under each field, focus goes to the first, nothing is sent', async () => {
    const calls = route({});
    await renderPortal();
    const phone = await screen.findByLabelText(/mobile number/i);
    await userEvent.type(phone, '98765');
    await userEvent.type(screen.getByLabelText(/login pin/i), '12');
    await userEvent.click(screen.getByRole('button', { name: /^sign in$/i }));
    expect(phone).toHaveAttribute('aria-invalid', 'true');
    expect(phone).toHaveAccessibleDescription(/10-digit/);
    expect(screen.getByLabelText(/login pin/i)).toHaveAccessibleDescription(/6-digit pin/i);
    await waitFor(() => expect(phone).toHaveFocus());
    expect(calls.filter((c) => c.url.includes('/api/member/login'))).toHaveLength(0);
  });

  test('a pasted +91 number signs in as the 10 digits', async () => {
    const calls = route({ '/api/member/login': () => json({ status: 'success', token: 't1', member, mustChangePin: false }), '/api/member/profile': () => json({ status: 'success', member }) });
    await renderPortal();
    await userEvent.type(await screen.findByLabelText(/mobile number/i), '+91 98765 43210');
    await userEvent.type(screen.getByLabelText(/login pin/i), '482913');
    await userEvent.click(screen.getByRole('button', { name: /^sign in$/i }));
    await waitFor(() => expect(calls.some((c) => c.url.includes('/api/member/login'))).toBe(true));
    const login = calls.find((c) => c.url.includes('/api/member/login'))!;
    expect(JSON.parse(String(login.init.body))).toEqual({ phone: '9876543210', pin: '482913' });
  });
});

describe('profile edit validation', () => {
  const signedIn = (profileReply: Handler = () => json({ status: 'success', member })) => {
    localStorage.setItem('member_session', '1');
    return route({
      '/api/member/session': () => json({ status: 'success', token: 't1', mustChangePin: false }),
      '/api/member/profile': (u, init) => (init.method === 'PATCH' ? profileReply(u, init) : json({ status: 'success', member })),
      '/api/member/attendance-calendar': () => json({ status: 'success', attendance: [] }),
    });
  };
  const openEdit = async () => {
    await renderPortal();
    const nav = await screen.findByRole('navigation', { name: /member app/i });
    await userEvent.click(within(nav).getByRole('button', { name: /^me/i }));
    await userEvent.click(await screen.findByRole('button', { name: /edit details/i }));
    return screen.findByRole('dialog', { name: /edit your details/i });
  };

  test('an empty name and a bad email are shown under their fields and nothing is saved', async () => {
    const calls = signedIn();
    const dialog = await openEdit();
    const name = within(dialog).getByLabelText(/^name/i);
    const email = within(dialog).getByLabelText(/^email/i);
    expect(name).toBeRequired();
    expect(name).toHaveAttribute('maxLength', '80');
    await userEvent.clear(name);
    await userEvent.clear(email);
    await userEvent.type(email, 'ravi@');
    await userEvent.click(within(dialog).getByRole('button', { name: /^save$/i }));
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveAccessibleDescription(/enter your name/i);
    expect(email).toHaveAccessibleDescription(/name@example\.com/);
    await waitFor(() => expect(name).toHaveFocus());
    expect(calls.filter((c) => c.init.method === 'PATCH')).toHaveLength(0);
    await userEvent.type(name, 'Ravi');
    expect(name).not.toHaveAttribute('aria-invalid');
  });

  test('changing the email asks for the PIN, and a wrong PIN from the server is shown under it', async () => {
    signedIn(() => json({ status: 'error', field: 'currentPin', message: 'Your PIN is not right.' }, 401));
    const dialog = await openEdit();
    const email = within(dialog).getByLabelText(/^email/i);
    await userEvent.clear(email);
    await userEvent.type(email, 'new@example.test');
    await userEvent.click(within(dialog).getByRole('button', { name: /^save$/i }));
    const pin = within(dialog).getByLabelText(/your app pin/i);
    expect(pin).toHaveAccessibleDescription(/6-digit pin/i);
    await userEvent.type(pin, '482913');
    await userEvent.click(within(dialog).getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(pin).toHaveAccessibleDescription(/not right/i));
    expect(pin).toHaveAttribute('aria-invalid', 'true');
  });

  test('the photo picker only offers the types the server takes', async () => {
    signedIn();
    const dialog = await openEdit();
    expect(dialog.querySelector('input[type="file"]')).toHaveAttribute('accept', 'image/jpeg,image/png,image/webp');
  });
});
