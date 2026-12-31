import { describe, expect, test, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mockFetch, json } from '../../test/fetchMock';
import { ChoosePinForm, ForgotPinFlow } from './MemberPinForms';

describe('ChoosePinForm', () => {
  test('first sign-in with a PIN from reception: choose and confirm a new one', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    const calls = mockFetch(json({ status: 'success', token: 'new-session' }));
    render(<ChoosePinForm token="t" currentPin="482913" onSaved={onSaved} />);
    expect(screen.queryByLabelText(/current pin/i)).not.toBeInTheDocument();
    await user.type(screen.getByLabelText(/^new pin/i), '583920');
    await user.type(screen.getByLabelText(/confirm/i), '583920');
    await user.click(screen.getByRole('button', { name: /save pin/i }));
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ currentPin: '482913', newPin: '583920' });
    expect(onSaved).toHaveBeenCalledWith('new-session');
  });

  test('the two entries must match (no call)', async () => {
    const user = userEvent.setup();
    const calls = mockFetch(json({}));
    render(<ChoosePinForm token="t" onSaved={() => {}} />);
    await user.type(screen.getByLabelText(/current pin/i), '482913');
    await user.type(screen.getByLabelText(/^new pin/i), '583920');
    await user.type(screen.getByLabelText(/confirm/i), '583921');
    await user.click(screen.getByRole('button', { name: /save pin/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/do not match/i);
    expect(calls).toHaveLength(0);
  });

  test('the server\'s reason is shown on the field it names', async () => {
    const user = userEvent.setup();
    mockFetch(json({ status: 'error', field: 'newPin', message: 'Choose a PIN different from the current one.' }, 400));
    render(<ChoosePinForm token="t" currentPin="482913" onSaved={() => {}} />);
    await user.type(screen.getByLabelText(/^new pin/i), '583920');
    await user.type(screen.getByLabelText(/confirm/i), '583920');
    await user.click(screen.getByRole('button', { name: /save pin/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/different from the current/i);
    expect(screen.getByLabelText(/^new pin/i)).toHaveAttribute('aria-invalid', 'true');
  });

  test('an easy-to-guess PIN is turned down here, under the field, before anything is sent', async () => {
    const user = userEvent.setup();
    const calls = mockFetch(json({}));
    render(<ChoosePinForm token="t" currentPin="482913" phone="9845671230" onSaved={() => {}} />);
    const pin = screen.getByLabelText(/^new pin/i);
    await user.type(pin, '123456');
    await user.type(screen.getByLabelText(/confirm/i), '123456');
    await user.click(screen.getByRole('button', { name: /save pin/i }));
    expect(pin).toHaveAttribute('aria-invalid', 'true');
    expect(pin).toHaveAccessibleDescription(/straight run/i);
    await waitFor(() => expect(pin).toHaveFocus());
    await user.clear(pin);
    await user.type(pin, '456712'); // digits from the member's own number
    await user.click(screen.getByRole('button', { name: /save pin/i }));
    expect(pin).toHaveAccessibleDescription(/mobile number/i);
    expect(calls).toHaveLength(0);
  });

  test('a wrong current PIN is shown under Current PIN; PIN fields use numeric keyboards', async () => {
    const user = userEvent.setup();
    mockFetch(json({ status: 'error', field: 'currentPin', message: 'Your current PIN is not right.' }, 401));
    render(<ChoosePinForm token="t" onSaved={() => {}} />);
    const current = screen.getByLabelText(/current pin/i);
    expect(current).toHaveAttribute('inputMode', 'numeric');
    expect(current).toHaveAttribute('autoComplete', 'current-password');
    expect(screen.getByLabelText(/^new pin/i)).toHaveAttribute('autoComplete', 'one-time-code');
    await user.type(current, '482913');
    await user.type(screen.getByLabelText(/^new pin/i), '583920');
    await user.type(screen.getByLabelText(/confirm/i), '583920');
    await user.click(screen.getByRole('button', { name: /save pin/i }));
    await waitFor(() => expect(current).toHaveAttribute('aria-invalid', 'true'));
    expect(current).toHaveAccessibleDescription(/not right/i);
  });
});

describe('ForgotPinFlow', () => {
  test('number, then the emailed code and a new PIN; then it hands back phone + PIN to sign in', async () => {
    const user = userEvent.setup();
    const onDone = vi.fn();
    const calls = mockFetch(
      json({ status: 'success', message: 'If this number belongs to a member with an email on file, a 6-digit code is on its way.' }),
      json({ status: 'success', message: 'Your PIN is set.' }),
    );
    render(<ForgotPinFlow initialPhone="" onDone={onDone} onCancel={() => {}} />);
    await user.type(screen.getByLabelText(/mobile number/i), '9876543210');
    await user.click(screen.getByRole('button', { name: /send code/i }));
    expect(await screen.findByText(/code is on its way/i)).toBeInTheDocument();
    await user.type(screen.getByLabelText(/code from the email/i), '123456');
    await user.type(screen.getByLabelText(/^new pin/i), '583920');
    await user.type(screen.getByLabelText(/confirm/i), '583920');
    await user.click(screen.getByRole('button', { name: /set pin/i }));
    expect(JSON.parse(String(calls[1].init.body))).toEqual({ phone: '9876543210', code: '123456', newPin: '583920' });
    expect(onDone).toHaveBeenCalledWith('9876543210', '583920');
  });

  test('a wrong code shows the reason and stays on the step', async () => {
    const user = userEvent.setup();
    mockFetch(json({ status: 'success', message: 'sent' }), json({ status: 'error', message: 'That code is wrong or has expired.' }, 400));
    render(<ForgotPinFlow initialPhone="9876543210" onDone={() => {}} onCancel={() => {}} />);
    await user.click(screen.getByRole('button', { name: /send code/i }));
    await user.type(await screen.findByLabelText(/code from the email/i), '000000');
    await user.type(screen.getByLabelText(/^new pin/i), '583920');
    await user.type(screen.getByLabelText(/confirm/i), '583920');
    await user.click(screen.getByRole('button', { name: /set pin/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/wrong or has expired/i);
  });
});
