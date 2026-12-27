import { afterEach, describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { json, mockFetch } from '../../test/fetchMock';
import { useAuthStore } from '../../store/useAuthStore';

const confirm = vi.hoisted(() => vi.fn(async () => true));
vi.mock('../../store/useDialogStore', () => ({ uiConfirm: confirm }));

import MemberFingerprintStatus from './MemberFingerprintStatus';

const setUp = { status: 'success', data: { registered: true, registeredAt: '2026-11-02T05:00:00.000Z', deviceLabel: 'Android phone' } };
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); useAuthStore.setState({ staff: null } as never); });

describe('fingerprint check-in on the member page', () => {
  test('says which phone it is set up on and since when', async () => {
    mockFetch(json(setUp));
    render(<MemberFingerprintStatus memberId="m1" memberName="Ravi Kumar" />);
    expect(await screen.findByText(/android phone/i)).toBeInTheDocument();
    expect(screen.getByText(/02\/11\/2026|2 nov 2026/i)).toBeInTheDocument();
  });

  test('the owner can reset it after confirming, so the member can use a new phone', async () => {
    const calls = mockFetch(json(setUp), json({ status: 'success' }));
    render(<MemberFingerprintStatus memberId="m1" memberName="Ravi Kumar" />);
    await userEvent.click(await screen.findByRole('button', { name: /reset/i }));
    expect(confirm).toHaveBeenCalled();
    expect(calls[1].url).toMatch(/\/api\/users\/m1\/passkey$/);
    expect(calls[1].init.method).toBe('DELETE');
    expect(await screen.findByText(/not set up/i)).toBeInTheDocument();
  });

  test('other staff see the status but no reset', async () => {
    useAuthStore.setState({ staff: { role: 'receptionist' } } as never);
    mockFetch(json(setUp));
    render(<MemberFingerprintStatus memberId="m1" memberName="Ravi Kumar" />);
    await screen.findByText(/android phone/i);
    expect(screen.queryByRole('button', { name: /reset/i })).not.toBeInTheDocument();
    expect(screen.getByText(/owner can reset/i)).toBeInTheDocument();
  });

  test('if it can’t load, it says so and offers a retry', async () => {
    mockFetch(json({ status: 'error' }, 500), json(setUp));
    render(<MemberFingerprintStatus memberId="m1" memberName="Ravi Kumar" />);
    await userEvent.click(await screen.findByRole('button', { name: /try again/i }));
    expect(await screen.findByText(/android phone/i)).toBeInTheDocument();
  });
});
