import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import DayStrip from './DayStrip';
import { json } from '../../test/fetchMock';

// 10:00 am IST today
const NOW = new Date('2026-12-24T04:30:00Z');
const at = (hhmm: string) => new Date(`2026-12-24T${hhmm}:00+05:30`).toISOString();
const arrivals = [
  { _id: 'a', userName: 'Asha Rao', checkInTime: at('06:05') },
  { _id: 'b', userName: 'Vikram Shah', checkInTime: at('07:10') },
  { _id: 'c', userName: 'Neha Iyer', checkInTime: at('09:40') },
];
const usual = { status: 'success', date: '2026-12-24', days: 3, startHour: 5, binMinutes: 30, early: 1, bins: [0, 0, 4, 0, 0, 0, 6, ...new Array(29).fill(0)] };

const serve = (routes: Record<string, () => Response>) =>
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const key = Object.keys(routes).find((k) => String(url).includes(k));
    return key ? routes[key]() : json({ status: 'error' }, 404);
  }));

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('the day note on the dashboard', () => {
  test('prints today’s count beside what is usual by this time of day', async () => {
    serve({
      '/api/attendance/today': () => json({ status: 'success', data: arrivals }),
      '/api/attendance/usual-day': () => json(usual),
    });
    render(<DayStrip takenToday={4500} moneyState="loaded" />);
    expect(await screen.findByText('Usually about 11 by this time.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Checked in today' })).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('4,500')).toBeInTheDocument();
  });

  test('without the usual day it still shows today, with no comparison', async () => {
    serve({
      '/api/attendance/today': () => json({ status: 'success', data: arrivals }),
      '/api/attendance/usual-day': () => json({ status: 'error' }, 500),
    });
    render(<DayStrip takenToday={null} moneyState="idle" />);
    expect(await screen.findByRole('slider', { name: /3 in all/ })).toBeInTheDocument();
    expect(screen.queryByText(/Usually about/)).not.toBeInTheDocument();
  });

  test('a week of history is not enough to call anything usual', async () => {
    serve({
      '/api/attendance/today': () => json({ status: 'success', data: arrivals }),
      '/api/attendance/usual-day': () => json({ ...usual, days: 1 }),
    });
    render(<DayStrip takenToday={null} moneyState="idle" />);
    expect(await screen.findByRole('slider', { name: /3 in all/ })).toBeInTheDocument();
    expect(screen.queryByText(/Usually about/)).not.toBeInTheDocument();
  });

  test('before anyone has come in, the dashed line is still explained', async () => {
    serve({
      '/api/attendance/today': () => json({ status: 'success', data: [] }),
      '/api/attendance/usual-day': () => json(usual),
    });
    render(<DayStrip takenToday={null} moneyState="idle" />);
    expect(await screen.findByText(/dashed line is a usual Thursday/)).toBeInTheDocument();
  });

  test('staff without attendance access get no unexplained usual line', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(String(url));
      return String(url).includes('/today') ? json({ status: 'error' }, 403) : json(usual);
    }));
    render(<DayStrip takenToday={null} moneyState="idle" />);
    expect(await screen.findByText(/staff with attendance access/)).toBeInTheDocument();
    expect(screen.queryByText(/dashed line/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Usually about/)).not.toBeInTheDocument();
  });

  test('a usual day for another date (server just past midnight) is not used', async () => {
    serve({
      '/api/attendance/today': () => json({ status: 'success', data: arrivals }),
      '/api/attendance/usual-day': () => json({ ...usual, date: '2026-12-23' }),
    });
    render(<DayStrip takenToday={null} moneyState="idle" />);
    expect(await screen.findByRole('slider', { name: /3 in all/ })).toBeInTheDocument();
    expect(screen.queryByText(/Usually about/)).not.toBeInTheDocument();
  });

  test('a failed usual-day request is tried again on the next minute', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(NOW);
    let fail = true;
    serve({
      '/api/attendance/today': () => json({ status: 'success', data: arrivals }),
      '/api/attendance/usual-day': () => (fail ? json({ status: 'error' }, 500) : json(usual)),
    });
    render(<DayStrip takenToday={null} moneyState="idle" />);
    expect(await screen.findByRole('slider', { name: /3 in all/ })).toBeInTheDocument();
    expect(screen.queryByText(/Usually about/)).not.toBeInTheDocument();
    fail = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(await screen.findByText('Usually about 11 by this time.')).toBeInTheDocument();
  });
});
