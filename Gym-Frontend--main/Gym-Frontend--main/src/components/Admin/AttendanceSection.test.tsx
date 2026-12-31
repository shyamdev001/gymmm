import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { json } from '../../test/fetchMock';
import { useAuthStore } from '../../store/useAuthStore';
import { toISTDateString } from '../../utils/helpers';
import AttendanceSection from './AttendanceSection';

vi.mock('./KioskSetup', () => ({ default: () => null }));

const today = toISTDateString(new Date());
const punch = {
  _id: 'a1', userId: 'm1', userName: 'Asha Rao', userPhone: '9876543210', plan: '1month', date: today,
  checkInTime: new Date().toISOString(), status: 'active', paymentStatus: 'confirmed', method: 'manual_punch',
};
const photo = { userId: 'm2', userName: 'Ravi', pendingPhoto: 'data:image/png;base64,AA==' };

let todayReply: () => Response;
beforeEach(() => {
  todayReply = () => json({ status: 'success', data: [punch] });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const u = String(url);
    if (u.includes('/api/attendance/today')) return todayReply();
    if (u.includes('/api/attendance/pending-photos')) return json({ status: 'success', data: [photo] });
    if (init.method === 'POST' && u.includes('/check-in')) return json({ message: 'No member found' }, 404);
    return json({ status: 'success', data: {} });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); sessionStorage.clear(); useAuthStore.setState({ staff: null }); });

const renderDesk = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AttendanceSection />
  </QueryClientProvider>,
);

describe('Attendance desk', () => {
  test('a failed register load says so with Retry, not "No check-ins yet"', async () => {
    todayReply = () => json({ status: 'error', message: 'down' }, 500);
    renderDesk();
    expect(await screen.findByText(/the register didn.t load/i)).toBeInTheDocument();
    expect(screen.queryByText(/no check-ins yet today/i)).not.toBeInTheDocument();
    todayReply = () => json({ status: 'success', data: [punch] });
    await userEvent.click(screen.getByRole('button', { name: /^retry$/i }));
    expect((await screen.findAllByText('Asha Rao')).length).toBeGreaterThan(0);
  });

  test('reception can remove a check-in and review kiosk photos', async () => {
    useAuthStore.setState({ staff: { id: 'r1', name: 'Desk', role: 'receptionist' } });
    renderDesk();
    expect(await screen.findByRole('button', { name: /remove asha rao's check-in/i })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /^approve$/i })).toBeInTheDocument();
  });

  test('a trainer is not offered removing check-ins or photo approval (the server refuses both)', async () => {
    useAuthStore.setState({ staff: { id: 't1', name: 'Tara', role: 'trainer' } });
    renderDesk();
    expect((await screen.findAllByText('Asha Rao')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /remove .*check-in/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^approve$/i })).not.toBeInTheDocument();
  });

  test('a failed manual check-in keeps the typed number', async () => {
    renderDesk();
    await userEvent.click(screen.getByRole('button', { name: /check in a member/i }));
    const box = screen.getByLabelText(/phone number or member id/i);
    await userEvent.type(box, '9800000000');
    await userEvent.click(screen.getByRole('button', { name: /^check in$/i }));
    await vi.waitFor(() => expect(screen.getByRole('button', { name: /^check in$/i })).toBeEnabled());
    expect(box).toHaveValue('9800000000');
  });
});

// Polls of the register per minute, measured with fake timers. Before: every 3 s (20/min) even
// with the live stream connected. After: 30 s while the stream is up, 3 s only while it is down.
describe('Attendance desk polling', () => {
  class FakeEventSource {
    static last: FakeEventSource | null = null;
    onopen: (() => void) | null = null;
    onmessage: ((e: { data: string }) => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(public url: string) { FakeEventSource.last = this; }
    close() {}
  }
  const todayCalls = () => (fetch as unknown as { mock: { calls: [string][] } }).mock.calls
    .filter(([u]) => String(u).includes('/api/attendance/today')).length;

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: false, toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] });
    FakeEventSource.last = null;
    vi.stubGlobal('EventSource', FakeEventSource);
    const base = fetch as unknown as (u: string, i?: RequestInit) => Promise<Response>;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => (
      String(url).includes('/stream-ticket') ? json({ ticket: 't' }) : base(url, init)
    )));
    useAuthStore.setState({ isAuthenticated: true });
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => { vi.mocked(console.error).mockRestore(); vi.useRealTimers(); useAuthStore.setState({ isAuthenticated: false }); });

  test('polls every 30 s while the live stream is connected, every 3 s when it drops; no cache buster', async () => {
    renderDesk();
    await vi.advanceTimersByTimeAsync(100);
    expect(FakeEventSource.last).not.toBeNull();
    FakeEventSource.last!.onopen?.();
    const start = todayCalls();
    await vi.advanceTimersByTimeAsync(60_000);
    const live = todayCalls() - start;
    expect(live).toBeLessThanOrEqual(2); // was 20 per minute

    FakeEventSource.last!.onerror?.(); // stream down: fast polling until it reconnects
    const afterDrop = todayCalls();
    // keep the reconnect from succeeding so the stream stays down
    vi.stubGlobal('EventSource', class { constructor() { throw new Error('down'); } });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(todayCalls() - afterDrop).toBeGreaterThanOrEqual(15);

    const urls = (fetch as unknown as { mock: { calls: [string][] } }).mock.calls.map(([u]) => String(u));
    expect(urls.filter((u) => u.includes('/api/attendance/today')).every((u) => !u.includes('_='))).toBe(true);
  });
});
