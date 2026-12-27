import { describe, expect, test, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockFetch, json } from '../../test/fetchMock';
import { useAuthStore } from '../../store/useAuthStore';
import MemberAppPinButton from './MemberAppPinButton';

describe('reception gives a member a one-time app PIN', () => {
  test('asks first, then shows the PIN once with a WhatsApp message ready', async () => {
    useAuthStore.getState().login('staff-jwt', { id: 's', name: 'Desk', role: 'receptionist' });
    const user = userEvent.setup();
    const calls = mockFetch(json({ status: 'success', data: { pin: '582941', phone: '9876543210', name: 'Ravi Kumar' } }));
    render(<MemberAppPinButton memberId="m1" memberName="Ravi Kumar" phone="9876543210" />);

    await user.click(screen.getByRole('button', { name: /app pin/i }));
    expect(screen.getByRole('dialog')).toHaveTextContent(/signed-in phones/i);
    expect(calls).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: /create pin/i }));
    expect(calls[0].url).toMatch(/\/api\/users\/m1\/member-pin$/);
    expect(calls[0].init.method).toBe('POST');
    expect(await screen.findByText('582941')).toBeInTheDocument();

    const wa = screen.getByRole('link', { name: /send on whatsapp/i });
    const href = decodeURIComponent(wa.getAttribute('href') || '');
    expect(href).toMatch(/^https:\/\/wa\.me\/919876543210\?text=/);
    expect(href).toContain('582941');
    expect(href).toContain('/member');

    await user.click(screen.getByRole('button', { name: /done/i }));
    expect(screen.queryByText('582941')).not.toBeInTheDocument();
  });

  test('no mobile number: explains instead of calling', async () => {
    const user = userEvent.setup();
    const calls = mockFetch(json({}));
    render(<MemberAppPinButton memberId="m1" memberName="Ravi" phone="" />);
    await user.click(screen.getByRole('button', { name: /app pin/i }));
    expect(screen.getByRole('dialog')).toHaveTextContent(/mobile number/i);
    expect(screen.queryByRole('button', { name: /create pin/i })).not.toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  test('a server refusal is shown', async () => {
    const user = userEvent.setup();
    mockFetch(json({ status: 'error', message: 'You do not have access to Members.' }, 403));
    render(<MemberAppPinButton memberId="m1" memberName="Ravi" phone="9876543210" />);
    await user.click(screen.getByRole('button', { name: /app pin/i }));
    await user.click(screen.getByRole('button', { name: /create pin/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/do not have access/i);
  });
});

describe('the PIN box behaves like a dialog', () => {
  test('Escape closes it and focus returns to the button; it cannot be closed while creating', async () => {
    const user = userEvent.setup();
    let finish!: (r: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((r) => { finish = r; })));
    render(<MemberAppPinButton memberId="m1" memberName="Ravi" phone="9876543210" />);
    const opener = screen.getByRole('button', { name: /app pin/i });
    await user.click(opener);
    expect(screen.getByRole('button', { name: /create pin/i })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();

    await user.click(opener);
    await user.click(screen.getByRole('button', { name: /create pin/i }));
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /close/i })).toBeDisabled();
    await act(async () => { finish(json({ status: 'success', data: { pin: '582941' } })); });
    expect(await screen.findByText('582941')).toBeInTheDocument();
  });
});
