import { afterEach, describe, expect, test, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { json } from '../test/fetchMock';

type Reply = () => Response;
let registerReply: Reply = () => json({ status: 'success', data: {} });
let registerBodies: FormData[] = [];

const stubServer = () => {
  registerBodies = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const u = String(url);
    if (u.includes('/api/settings/pricing')) return json({ data: { planPricing: { '1month': 1000, '3months': 2700 } } });
    if (u.includes('/api/settings/offers')) return json({ data: { offers: [] } });
    if (u.includes('/api/users/register')) { registerBodies.push(init.body as FormData); return registerReply(); }
    return json({ status: 'error', message: 'not used here' }, 404);
  }));
};

const renderJoin = async () => {
  vi.resetModules();
  const { default: RegistrationForm } = await import('./RegistrationForm');
  render(<MemoryRouter initialEntries={['/join']}><RegistrationForm /></MemoryRouter>);
  await waitFor(() => expect(document.querySelector('input[name="plan"][value="1month"]')).toBeChecked());
};

const fillValid = async () => {
  await userEvent.type(screen.getByLabelText(/full name/i), '  Ravi Kumar ');
  await userEvent.type(screen.getByLabelText(/^email/i), 'Ravi@Example.com');
  await userEvent.type(screen.getByLabelText(/mobile number/i), '+91 98765 43210');
  await userEvent.click(screen.getByRole('radio', { name: 'Male' }));
  await userEvent.type(screen.getByLabelText(/^address/i), 'MG Road, Pune');
  await userEvent.click(screen.getByRole('radio', { name: /cash at the desk/i }));
};

afterEach(() => { localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals(); registerReply = () => json({ status: 'success', data: {} }); });

describe('join form validation', () => {
  test('an empty form shows an error next to each required field, focuses the first, and sends nothing', async () => {
    stubServer();
    await renderJoin();
    await userEvent.click(screen.getByRole('button', { name: /send my registration/i }));
    const name = screen.getByLabelText(/full name/i);
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveAccessibleDescription(/enter your name/i);
    expect(screen.getByLabelText(/^email/i)).toHaveAccessibleDescription(/enter your email/i);
    expect(screen.getByLabelText(/mobile number/i)).toHaveAccessibleDescription(/enter your mobile/i);
    expect(screen.getByLabelText(/^address/i)).toHaveAccessibleDescription(/enter your address/i);
    expect(screen.getByText(/please choose one/i)).toBeInTheDocument();
    await waitFor(() => expect(name).toHaveFocus());
    expect(registerBodies).toHaveLength(0);
  });

  test('an error shows when leaving a field, and clears once it is fixed', async () => {
    stubServer();
    await renderJoin();
    const email = screen.getByLabelText(/^email/i);
    await userEvent.type(email, 'ravi@');
    await userEvent.tab();
    expect(email).toHaveAttribute('aria-invalid', 'true');
    expect(email).toHaveAccessibleDescription(/name@example\.com/);
    await userEvent.type(email, 'example.com');
    expect(email).toHaveAttribute('aria-invalid', 'false');
    expect(email).not.toHaveAccessibleDescription(/name@example\.com/);
  });

  test('required fields are marked, with caps and phone-friendly keyboards', async () => {
    stubServer();
    await renderJoin();
    expect(screen.getByLabelText(/full name/i)).toHaveAttribute('maxLength', '80');
    const phone = screen.getByLabelText(/mobile number/i);
    expect(phone).toHaveAttribute('type', 'tel');
    expect(phone).toHaveAttribute('autoComplete', 'tel');
    expect(phone).toBeRequired();
    expect(screen.getByLabelText(/start date/i)).toHaveAttribute('min');
    expect(screen.getByLabelText(/start date/i)).toHaveAttribute('max');
  });

  test('a pasted +91 number is sent as 10 digits; name, email and address are cleaned', async () => {
    stubServer();
    await renderJoin();
    await fillValid();
    expect(screen.getByLabelText(/mobile number/i)).toHaveValue('9876543210'); // cleaned on leaving the field
    await userEvent.click(screen.getByRole('button', { name: /send my registration/i }));
    await waitFor(() => expect(registerBodies).toHaveLength(1));
    const body = registerBodies[0];
    expect(body.get('phone')).toBe('9876543210');
    expect(body.get('email')).toBe('ravi@example.com');
    expect(body.get('name')).toBe('Ravi Kumar');
    expect(body.get('address')).toBe('MG Road, Pune');
  });

  test('a server 400 about a field is shown on that field', async () => {
    stubServer();
    registerReply = () => json({ status: 'error', field: 'email', message: 'email already exists' }, 400);
    await renderJoin();
    await fillValid();
    await userEvent.click(screen.getByRole('button', { name: /send my registration/i }));
    const email = screen.getByLabelText(/^email/i);
    await waitFor(() => expect(email).toHaveAttribute('aria-invalid', 'true'));
    expect(email).toHaveAccessibleDescription(/already registered/i);
  });

  test('details already on file: the server\'s neutral words are shown, and no field is singled out', async () => {
    stubServer();
    const neutral = "We couldn't use these details. If you're already a member, sign in to the member app or ask the front desk.";
    registerReply = () => json({ status: 'error', code: 'CONTACT_UNAVAILABLE', message: neutral }, 400);
    const toastError = vi.fn();
    vi.doMock('react-hot-toast', async (orig) => {
      const real = await orig<typeof import('react-hot-toast')>();
      const t = Object.assign((...a: Parameters<typeof real.default>) => real.default(...a), real.default, { error: toastError });
      return { ...real, default: t, toast: t };
    });
    await renderJoin();
    await fillValid();
    await userEvent.click(screen.getByRole('button', { name: /send my registration/i }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(neutral));
    expect(screen.getByLabelText(/^email/i)).not.toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText(/mobile number/i)).not.toHaveAttribute('aria-invalid', 'true');
    vi.doUnmock('react-hot-toast');
  });
});
