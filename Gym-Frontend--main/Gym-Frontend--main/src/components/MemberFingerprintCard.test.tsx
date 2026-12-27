import { afterEach, describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { json, mockFetch } from '../test/fetchMock';

const lib = vi.hoisted(() => ({
  startRegistration: vi.fn(async () => ({ id: 'att' })),
  startAuthentication: vi.fn(async () => ({ id: 'assert' })),
}));
vi.mock('@simplewebauthn/browser', () => ({ browserSupportsWebAuthn: () => true, ...lib }));
vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

import MemberFingerprintCard from './MemberFingerprintCard';

const status = (data: Record<string, unknown>) => json({ status: 'success', data: { registered: false, geofenceEnabled: false, radiusMeters: 100, ...data } });
const body = (init: RequestInit) => JSON.parse(String(init.body || '{}'));

const setup = () => {
  const onCheckedIn = vi.fn();
  render(<MemberFingerprintCard token="t1" onUnauthorized={vi.fn()} onCheckedIn={onCheckedIn} />);
  return { onCheckedIn };
};

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe('fingerprint check-in card', () => {
  test('first time: set it up on this phone, named in plain words, then it offers check-in', async () => {
    Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/126', configurable: true });
    const calls = mockFetch(status({}), json({ status: 'success', options: { challenge: 'c' } }), json({ status: 'success', message: 'ok' }));
    setup();
    await userEvent.click(await screen.findByRole('button', { name: /set up on this phone/i }));
    expect(await screen.findByRole('button', { name: /check in with your fingerprint/i })).toBeInTheDocument();
    expect(body(calls[2].init).deviceLabel).toBe('Android phone');
  });

  test('with the gym location check on, it sends where you are and how sure the phone is', async () => {
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), {
      geolocation: { getCurrentPosition: (ok: PositionCallback) => ok({ coords: { latitude: 18.52, longitude: 73.85, accuracy: 35 } } as GeolocationPosition) },
    }));
    const calls = mockFetch(
      status({ registered: true, geofenceEnabled: true }),
      json({ status: 'success', options: { challenge: 'c' } }),
      json({ status: 'success', data: { checkInTime: '2026-12-24T03:00:00.000Z' } }, 201),
    );
    const { onCheckedIn } = setup();
    expect(await screen.findByText(/only works at the gym/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /check in with your fingerprint/i }));
    await vi.waitFor(() => expect(onCheckedIn).toHaveBeenCalled());
    expect(body(calls[2].init)).toMatchObject({ latitude: 18.52, longitude: 73.85, accuracy: 35 });
  });

  test('a problem is said on the card itself, in plain words', async () => {
    mockFetch(status({ registered: true }), json({ status: 'success', options: { challenge: 'c' } }), json({ status: 'error', message: 'You are 900m away from the gym. Please check in within 100m.' }, 403));
    setup();
    await userEvent.click(await screen.findByRole('button', { name: /check in with your fingerprint/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/900m away/i);
  });

  test('closing the fingerprint prompt is not treated as an error', async () => {
    lib.startAuthentication.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'NotAllowedError' }));
    mockFetch(status({ registered: true }), json({ status: 'success', options: { challenge: 'c' } }));
    setup();
    await userEvent.click(await screen.findByRole('button', { name: /check in with your fingerprint/i }));
    expect(await screen.findByText(/no check-in made/i)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('set up on another phone: tells the member who can reset it', async () => {
    mockFetch(status({}), json({ status: 'error', message: 'Fingerprint is already registered on a device.' }, 409));
    setup();
    await userEvent.click(await screen.findByRole('button', { name: /set up on this phone/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/another phone.*front desk/i);
  });

  test('reset by the front desk while the app was open: the card switches back to setup', async () => {
    mockFetch(status({ registered: true }), json({ status: 'error', code: 'NOT_SET_UP', message: 'Fingerprint check-in isn’t set up for you any more. Set it up again on this phone.' }, 404));
    setup();
    await userEvent.click(await screen.findByRole('button', { name: /check in with your fingerprint/i }));
    expect(await screen.findByRole('button', { name: /set up on this phone/i })).toBeInTheDocument();
  });

  test('gym location turned on while the app was open: the next tap asks for location', async () => {
    let asked = 0;
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), {
      geolocation: { getCurrentPosition: (ok: PositionCallback) => { asked += 1; ok({ coords: { latitude: 1, longitude: 2, accuracy: 10 } } as GeolocationPosition); } },
    }));
    mockFetch(
      status({ registered: true }),
      json({ status: 'success', options: { challenge: 'c' } }),
      json({ status: 'error', code: 'LOCATION_NEEDED', message: 'The gym needs your location to check you in. Allow location and try again.' }, 400),
      json({ status: 'success', options: { challenge: 'c2' } }),
      json({ status: 'success', data: { checkInTime: '2026-12-24T03:00:00.000Z' } }, 201),
    );
    const { onCheckedIn } = setup();
    const btn = await screen.findByRole('button', { name: /check in with your fingerprint/i });
    await userEvent.click(btn);
    await screen.findByRole('alert');
    await userEvent.click(btn);
    await vi.waitFor(() => expect(onCheckedIn).toHaveBeenCalled());
    expect(asked).toBe(1);
  });

  test('if its status can’t load, it says so instead of offering setup', async () => {
    mockFetch(json({ status: 'error' }, 500), status({ registered: true }));
    setup();
    expect(await screen.findByText(/couldn.t check/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /set up on this phone/i })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByRole('button', { name: /check in with your fingerprint/i })).toBeInTheDocument();
  });

  test('a set-up card says what to do on a new phone', async () => {
    mockFetch(status({ registered: true }));
    setup();
    expect(await screen.findByText(/new phone\? ask the front desk/i)).toBeInTheDocument();
  });
});
