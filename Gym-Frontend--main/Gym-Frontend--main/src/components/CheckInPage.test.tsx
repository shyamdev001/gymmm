import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { json } from '../test/fetchMock';
import CheckInPage from './CheckInPage';
import { useGymInfoStore } from '../store/useGymInfoStore';

vi.mock('../hooks/useBrand', () => ({ useBrand: () => ({ name: 'Ironside Fitness', logoUrl: '' }) }));

const bodies: unknown[] = [];
const kioskHeadersSeen: (string | null)[] = [];
// The kiosk's own housekeeping calls (is this screen paired? the live entrance code) are
// answered here and never take an answer meant for a check-in.
const serve = (...answers: Response[]) => {
  bodies.length = 0;
  kioskHeadersSeen.length = 0;
  const queue = [...answers];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    if (String(url).includes('/kiosk/session')) return json({ status: 'success', data: { paired: true } });
    if (String(url).includes('/kiosk/door-code')) return json({ status: 'error', code: 'FEATURE_OFF' }, 404);
    kioskHeadersSeen.push(new Headers(init.headers).get('X-Kiosk-Token'));
    if (typeof init.body === 'string') bodies.push(JSON.parse(init.body));
    return (queue.length > 1 ? queue.shift()! : queue[0]).clone();
  }));
};
// Every test below runs on the gym's paired tablet unless it says otherwise
beforeEach(() => window.localStorage.setItem('gym.kioskToken', 'paired-kiosk-key'));
afterEach(() => { vi.unstubAllGlobals(); window.localStorage.clear(); });

const member = { name: 'Ravi Kumar', plan: '3months', daysLeft: 23, photo: '' };

describe('check-in kiosk', () => {
  test('when the gym has switched front-desk check-in off, the kiosk says so and asks nothing', () => {
    useGymInfoStore.setState({ gymInfo: { features: { checkinKiosk: false } } as never });
    try {
      render(<CheckInPage />);
      expect(screen.getByRole('heading', { name: /check-in here is turned off/i })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^check in$/i })).not.toBeInTheDocument();
    } finally {
      useGymInfoStore.setState({ gymInfo: null });
    }
  });

  test('if the server says it was switched off meanwhile, the kiosk shows the same note', async () => {
    serve(json({ status: 'error', code: 'FEATURE_OFF', message: 'Front-desk check-in is turned off at this gym.' }, 403));
    render(<CheckInPage />);
    await userEvent.keyboard('4321{Enter}');
    expect(await screen.findByRole('heading', { name: /check-in here is turned off/i })).toBeInTheDocument();
  });

  test('once check-in is turned back on, the tablet comes back by itself within a minute', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      serve(
        json({ status: 'error', code: 'FEATURE_OFF', message: 'Front-desk check-in is turned off at this gym.' }, 403),
        json({ status: 'success', data: { gymInfo: { name: 'Ironside Fitness', features: {} } } }),
      );
      render(<CheckInPage />);
      await userEvent.keyboard('4321{Enter}');
      await screen.findByRole('heading', { name: /check-in here is turned off/i });
      await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
      expect(await screen.findByRole('button', { name: /^check in$/i })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
      useGymInfoStore.setState({ gymInfo: null });
    }
  });

  test('the keypad fills the digits and Check in waits for all four', async () => {
    serve(json({ status: 'success', message: 'Welcome', user: member }));
    render(<CheckInPage />);
    const go = screen.getByRole('button', { name: /^check in$/i });
    expect(go).toHaveAttribute('aria-disabled', 'true');
    for (const d of ['9', '8', '7']) await userEvent.click(screen.getByRole('button', { name: d }));
    expect(screen.getByText(/3 of 4 digits/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /delete the last digit/i }));
    await userEvent.click(screen.getByRole('button', { name: '7' }));
    await userEvent.click(screen.getByRole('button', { name: '6' }));
    expect(go).toHaveAttribute('aria-disabled', 'false');
    await userEvent.click(go);
    expect(bodies[0]).toEqual({ identifier: '9876' });
  });

  test('a keyboard works too, and success shows who checked in', async () => {
    serve(json({ status: 'success', message: 'Welcome', user: member }));
    render(<CheckInPage />);
    await userEvent.keyboard('4321{Enter}');
    expect(bodies[0]).toEqual({ identifier: '4321' });
    const result = await screen.findByRole('status', { name: /checked in/i });
    expect(within(result).getByRole('heading', { name: 'Ravi Kumar' })).toBeInTheDocument();
    expect(result).toHaveTextContent(/23\s*days left/i);
    await userEvent.click(within(result).getByRole('button', { name: /done/i }));
    expect(screen.getByRole('button', { name: /^check in$/i })).toBeInTheDocument();
  });

  test('an ended membership gets its own screen, never "Checked in"', async () => {
    serve(json({ status: 'success', message: 'Checked in', user: { ...member, daysLeft: -3, endDate: '2026-12-20T00:00:00.000Z' } }));
    render(<CheckInPage />);
    await userEvent.keyboard('4321{Enter}');
    const result = await screen.findByRole('status', { name: /membership has ended/i });
    expect(within(result).getByRole('heading', { name: /ravi kumar, your membership has ended/i })).toBeInTheDocument();
    expect(result).toHaveTextContent(/ended on 20 Dec 2026/i);
    expect(result).toHaveTextContent(/see the front desk to renew/i);
    expect(screen.queryByRole('status', { name: /^checked in$/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/days left/i)).not.toBeInTheDocument();
  });

  test('a lapsed member who tries again is still told to renew, not "already checked in"', async () => {
    serve(json({ status: 'success', alreadyCheckedIn: true, message: 'Ravi Kumar is already checked in', user: { ...member, daysLeft: -3, endDate: '2026-12-20T00:00:00.000Z' } }));
    render(<CheckInPage />);
    await userEvent.keyboard('4321{Enter}');
    const result = await screen.findByRole('status', { name: /membership has ended/i });
    expect(result).toHaveTextContent(/see the front desk to renew/i);
    expect(screen.queryByRole('status', { name: /already checked in/i })).not.toBeInTheDocument();
  });

  test('with no usable end date it does not invent how long ago it ended', async () => {
    serve(json({ status: 'success', message: 'x', user: { ...member, daysLeft: -20000, endDate: null } }));
    render(<CheckInPage />);
    await userEvent.keyboard('4321{Enter}');
    const result = await screen.findByRole('status', { name: /membership has ended/i });
    expect(result).not.toHaveTextContent(/days ago|20000|20,000/);
  });

  test('a membership ending today still checks in, and says it ends today', async () => {
    serve(json({ status: 'success', message: 'Welcome', user: { ...member, daysLeft: 0 } }));
    render(<CheckInPage />);
    await userEvent.keyboard('4321{Enter}');
    const result = await screen.findByRole('status', { name: /^checked in$/i });
    expect(result).toHaveTextContent(/ends today/i);
  });

  test('the Clear key is set in the keypad\'s own type, not a stray font', () => {
    serve(json({}));
    render(<CheckInPage />);
    const clear = screen.getByRole('button', { name: /^clear$/i });
    expect(clear.className).not.toMatch(/\bfont-sans\b|\bfont-mono\b/);
  });

  test('when two members share the digits it asks for one more', async () => {
    serve(json({ status: 'collision', requiredLength: 5, message: 'Two members share those digits.' }));
    render(<CheckInPage />);
    await userEvent.keyboard('4321{Enter}');
    expect(await screen.findByRole('heading', { name: /type the last 5 digits/i })).toBeInTheDocument();
    expect(screen.getByText(/0 of 5 digits/i)).toBeInTheDocument();
  });

  test('a member with no photo is asked for one in a labelled sheet', async () => {
    serve(json({ status: 'photo_required', photoToken: 'tok', name: 'Ravi Kumar' }));
    render(<CheckInPage />);
    await userEvent.keyboard('4321{Enter}');
    const sheet = await screen.findByRole('dialog', { name: /photo of your face/i });
    expect(within(sheet).getByText(/ravi kumar/i)).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: /take a photo/i })).toBeInTheDocument();
  });

  test('a failed check-in is announced with a way back', async () => {
    serve(json({ status: 'error', message: 'Your membership is paused. Please see the front desk.' }, 403));
    render(<CheckInPage />);
    await userEvent.keyboard('4321{Enter}');
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(/paused/i)).toBeInTheDocument();
    expect(within(alert).getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  test('Enter on a key reached with Tab presses that key, it does not check in', async () => {
    serve(json({ status: 'success', message: 'Welcome', user: member }));
    render(<CheckInPage />);
    await userEvent.keyboard('4321');
    const clear = screen.getByRole('button', { name: /^clear$/i });
    while (document.activeElement !== clear) await userEvent.tab();
    await userEvent.keyboard('{Enter}');
    expect(bodies).toHaveLength(0);
    expect(screen.getByText(/0 of 4 digits/i)).toBeInTheDocument();
  });

  test('half-typed digits and a forgotten photo step clear themselves', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      serve(json({ status: 'photo_required', photoToken: 'tok', name: 'Ravi Kumar' }));
      render(<CheckInPage />);
      await user.keyboard('43');
      act(() => { vi.advanceTimersByTime(31000); });
      expect(screen.getByText(/0 of 4 digits/i)).toBeInTheDocument();

      await user.keyboard('4321{Enter}');
      await screen.findByRole('dialog', { name: /photo of your face/i });
      act(() => { vi.advanceTimersByTime(61000); });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.queryByText(/ravi kumar/i)).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('kiosk pairing and refusals', () => {
  test('LOOPHOLE: a screen nobody paired cannot check anyone in; it points members to the app', async () => {
    window.localStorage.removeItem('gym.kioskToken');
    serve(json({ status: 'success' }));
    render(<CheckInPage />);
    expect(screen.getByRole('heading', { name: /checking in\?/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /open the member app/i })).toHaveAttribute('href', '/member');
    expect(screen.queryByRole('button', { name: /^check in$/i })).not.toBeInTheDocument();
    await userEvent.keyboard('4321{Enter}');
    expect(bodies).toEqual([]); // typing digits sends nothing
  });

  test('staff pair the tablet with the 6-digit code and the keypad appears', async () => {
    window.localStorage.removeItem('gym.kioskToken');
    serve(json({ status: 'success', kioskToken: 'new-kiosk-key' }));
    render(<CheckInPage />);
    await userEvent.type(screen.getByLabelText(/pairing code/i), '123456');
    await userEvent.click(screen.getByRole('button', { name: /set up this screen/i }));
    expect(await screen.findByRole('button', { name: /^check in$/i })).toBeInTheDocument();
    expect(bodies).toEqual([{ code: '123456', label: 'Check-in kiosk' }]);
    expect(window.localStorage.getItem('gym.kioskToken')).toBe('new-kiosk-key');
  });

  test('a wrong pairing code says how many tries are left', async () => {
    window.localStorage.removeItem('gym.kioskToken');
    serve(json({ status: 'error', message: 'That code isn’t right. 4 tries left.' }, 401));
    render(<CheckInPage />);
    await userEvent.type(screen.getByLabelText(/pairing code/i), '000000');
    await userEvent.click(screen.getByRole('button', { name: /set up this screen/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/4 tries left/i);
  });

  test('every check-in carries the kiosk key', async () => {
    serve(json({ status: 'success', alreadyCheckedIn: false, message: 'Welcome', user: member }, 201));
    render(<CheckInPage />);
    await screen.findByRole('button', { name: /^check in$/i });
    await userEvent.keyboard('4321{Enter}');
    await screen.findByRole('status', { name: /checked in/i });
    expect(kioskHeadersSeen).toEqual(['paired-kiosk-key']);
  });

  test('if staff signed the kiosks out, the screen goes back to the set-up step', async () => {
    serve(json({ status: 'error', code: 'KIOSK_NOT_PAIRED', message: 'Not set up' }, 401));
    render(<CheckInPage />);
    await screen.findByRole('button', { name: /^check in$/i });
    await userEvent.keyboard('4321{Enter}');
    expect(await screen.findByRole('heading', { name: /checking in\?/i })).toBeInTheDocument();
    expect(window.localStorage.getItem('gym.kioskToken')).toBeNull();
  });

  test('an ended plan is refused by name and the member is sent to the desk', async () => {
    serve(json({ status: 'denied', code: 'ENDED', message: 'Your membership ended on 2 Mar 2026. Please renew at the front desk.', user: { name: 'Ravi Kumar' } }, 403));
    render(<CheckInPage />);
    await screen.findByRole('button', { name: /^check in$/i });
    await userEvent.keyboard('4321{Enter}');
    const box = await screen.findByRole('alert', { name: /can’t check in yet/i });
    expect(within(box).getByRole('heading')).toHaveTextContent(/ravi kumar, please see the front desk/i);
    expect(box).toHaveTextContent(/nothing was recorded/i);
  });
});

