import { afterEach, describe, expect, test, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { json } from '../test/fetchMock';

const day = 864e5;
const base = {
  id: '64f0c0ffee0000000000a1b2', name: 'Ravi Kumar', phone: '9876543210', email: 'ravi@example.test', address: 'MG Road, Pune',
  plan: '3months', startDate: new Date(Date.now() - 20 * day).toISOString(), endDate: new Date(Date.now() + 23 * day).toISOString(),
  daysLeft: 23, subscriptionState: 'active', paymentStatus: 'confirmed', paymentMethod: 'cash', hasCustomPin: true,
  stats: { totalDays: 40, monthDays: 1, checkedInToday: true, todayCheckInTime: new Date().toISOString() }, renewals: [], mustChangePin: false,
};

let saved: FormData | null = null;
const signedInAs = (member: Record<string, unknown>) => {
  localStorage.setItem('member_session', '1');
  saved = null;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const u = String(url);
    if (u.includes('/api/member/session')) return json({ status: 'success', token: 't1', mustChangePin: false });
    if (u.includes('/api/member/profile') && init.method === 'PATCH') {
      saved = init.body as FormData;
      return json({ status: 'success', member });
    }
    if (u.includes('/api/member/profile')) return json({ status: 'success', member });
    if (u.includes('/api/member/attendance-calendar')) return json({ status: 'success', attendance: [] });
    return json({ status: 'error', message: 'not used here' }, 404);
  }));
};

const openEdit = async () => {
  vi.resetModules();
  const { default: MemberPortal } = await import('./MemberPortal');
  render(<MemoryRouter initialEntries={['/member']}><MemberPortal /></MemoryRouter>);
  const nav = await screen.findByRole('navigation', { name: /member app/i });
  await userEvent.click(within(nav).getByRole('button', { name: /^me/i }));
  await userEvent.click(await screen.findByRole('button', { name: /edit details/i }));
  return screen.findByRole('dialog', { name: /edit your details/i });
};

afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); });

describe('member app: gender in edit details', () => {
  test('a member with no gender saved gets none picked, and saving does not send one', async () => {
    signedInAs(base);
    const dialog = await openEdit();
    for (const g of ['Male', 'Female', 'Other']) {
      expect(within(dialog).getByRole('radio', { name: g })).not.toBeChecked();
    }
    await userEvent.click(within(dialog).getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(saved).not.toBeNull());
    expect(saved!.has('gender')).toBe(false);
    expect(saved!.get('name')).toBe('Ravi Kumar');
  });

  test('a gender the member picks is sent', async () => {
    signedInAs(base);
    const dialog = await openEdit();
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Female' }));
    await userEvent.click(within(dialog).getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(saved).not.toBeNull());
    expect(saved!.get('gender')).toBe('Female');
  });
});
