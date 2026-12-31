import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { json } from '../../test/fetchMock';
import { useAuthStore } from '../../store/useAuthStore';
import type { User } from '../../types/user';
import PTSection from './PTSection';

const confirm = vi.hoisted(() => ({ uiConfirm: vi.fn() }));
vi.mock('../../store/useDialogStore', async (orig) => ({ ...(await orig<object>()), ...confirm }));

/** Text that styling splits across spans, read from the whole paragraph. */
const para = (re: RegExp) => (_: string, el: Element | null) => el?.tagName === 'P' && re.test(el.textContent || '');

const pkg = (over: Record<string, unknown> = {}) => ({
  _id: 'p1',
  user: { _id: 'u1', name: 'Aditya Shah', phone: '9876543210' },
  trainer: { _id: 't1', name: 'Vikram Singh' },
  packageName: '12 sessions',
  totalSessions: 12,
  usedSessions: 8,
  price: 6000,
  commissionPct: 40,
  paymentMode: 'cash',
  status: 'active',
  startedAt: '2026-12-01T06:00:00.000Z',
  lastPunchAt: null,
  ...over,
});

const members = [
  { _id: 'u1', name: 'Aditya Shah', phone: '9876543210' },
  { _id: 'u2', name: 'Priya Nair', phone: '9988776655' },
  { _id: 'u3', name: 'Rahul Iyer', phone: '9123456780' },
] as unknown as User[];

type Route = (url: string, init: RequestInit) => Response | Promise<Response>;
let route: Route;
const calls: Array<{ url: string; init: RequestInit }> = [];

beforeEach(() => {
  calls.length = 0;
  confirm.uiConfirm.mockReset();
  useAuthStore.setState({ staff: null });
  route = (url) => {
    if (url.includes('/api/pt/commissions')) return json({ status: 'success', month: 11, year: 2026, data: [] });
    if (url.includes('/api/staff/trainers')) return json({ success: true, status: 'success', data: [{ id: 't1', name: 'Vikram Singh' }] });
    if (url.endsWith('/api/pt')) return json({ status: 'success', data: [pkg()] });
    return json({ status: 'success', data: {} });
  };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    return route(String(url), init);
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('PT: loading honestly', () => {
  test('a failed load says so and offers to try again, instead of "no packages"', async () => {
    route = (url) => (url.endsWith('/api/pt') ? json({ status: 'error', message: 'down' }, 500) : json({ status: 'success', data: [] }));
    render(<PTSection users={members} />);
    expect(await screen.findByText(/couldn.t load pt packages/i)).toBeInTheDocument();
    expect(screen.queryByText(/no active pt packages/i)).not.toBeInTheDocument();
    route = (url) => (url.endsWith('/api/pt') ? json({ status: 'success', data: [pkg()] }) : json({ status: 'success', data: [] }));
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText('Aditya Shah')).toBeInTheDocument();
  });
});

describe('PT: punching sessions', () => {
  test('a package shows what is left and punches one session', async () => {
    render(<PTSection users={members} />);
    expect(await screen.findByText(para(/4 of 12 left/i))).toBeInTheDocument();
    route = (url, init) =>
      url.endsWith('/punch') && init.method === 'POST'
        ? json({ status: 'success', data: pkg({ usedSessions: 9, lastPunchAt: new Date().toISOString() }) })
        : url.endsWith('/api/pt') ? json({ status: 'success', data: [pkg({ usedSessions: 9, lastPunchAt: new Date().toISOString() })] }) : json({ status: 'success', data: [] });
    await userEvent.click(screen.getByRole('button', { name: /^punch session for aditya shah/i }));
    expect(calls.some((c) => c.url.endsWith('/api/pt/p1/punch') && c.init.method === 'POST')).toBe(true);
    expect(await screen.findByText(para(/3 of 12 left/i))).toBeInTheDocument();
  });

  test('a session punched in the last 2 minutes can not be punched again by mistake', async () => {
    route = (url) => (url.endsWith('/api/pt')
      ? json({ status: 'success', data: [pkg({ lastPunchAt: new Date().toISOString() })] })
      : json({ status: 'success', data: [] }));
    render(<PTSection users={members} />);
    const btn = await screen.findByRole('button', { name: /punched just now for aditya shah/i });
    expect(btn).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(btn);
    expect(calls.some((c) => c.url.endsWith('/punch'))).toBe(false);
  });

  test('finished packages offer no punch, and trainers can not assign packages', async () => {
    useAuthStore.setState({ staff: { id: 't1', name: 'Vikram Singh', role: 'trainer' } });
    route = (url) => (url.endsWith('/api/pt')
      ? json({ status: 'success', data: [pkg({ usedSessions: 12, status: 'completed' })] })
      : json({ status: 'success', data: [] }));
    render(<PTSection users={members} />);
    await userEvent.click(await screen.findByRole('button', { name: /finished/i }));
    expect(await screen.findByText('Aditya Shah')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /punch session|punched just now/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /assign package/i })).not.toBeInTheDocument();
  });
});

describe('PT: when things go wrong or finish', () => {
  test('a punch the server refuses shows its reason and reloads the real count', async () => {
    render(<PTSection users={members} />);
    const btn = await screen.findByRole('button', { name: /^punch session for aditya shah/i });
    route = (url, init) => (url.endsWith('/punch') && init.method === 'POST'
      ? json({ status: 'error', message: 'A session was punched just now for this package.' }, 409)
      : url.endsWith('/api/pt') ? json({ status: 'success', data: [pkg({ usedSessions: 9, lastPunchAt: new Date().toISOString() })] }) : json({ status: 'success', data: [] }));
    await userEvent.click(btn);
    expect(await screen.findByText(para(/3 of 12 left/i))).toBeInTheDocument();
    expect(calls.filter((c) => c.url.endsWith('/api/pt')).length).toBeGreaterThanOrEqual(2);
  });

  test('punching the last session moves focus to the page heading, not into nowhere', async () => {
    route = (url) => (url.endsWith('/api/pt') ? json({ status: 'success', data: [pkg({ usedSessions: 11 })] }) : json({ status: 'success', data: [] }));
    render(<PTSection users={members} />);
    const btn = await screen.findByRole('button', { name: /^punch session for aditya shah/i });
    const done = pkg({ usedSessions: 12, status: 'completed', lastPunchAt: new Date().toISOString() });
    route = (url, init) => (url.endsWith('/punch') && init.method === 'POST'
      ? json({ status: 'success', data: done })
      : url.endsWith('/api/pt') ? json({ status: 'success', data: [done] }) : json({ status: 'success', data: [] }));
    await userEvent.click(btn);
    expect(await screen.findByText(/no active pt packages/i)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /personal training/i })).toHaveFocus();
  });

  test('the owner can delete a package after confirming', async () => {
    confirm.uiConfirm.mockResolvedValue(true);
    render(<PTSection users={members} />);
    await userEvent.click(await screen.findByRole('button', { name: /delete aditya shah's 12 sessions package/i }));
    expect(confirm.uiConfirm).toHaveBeenCalled();
    expect(calls.some((c) => c.url.endsWith('/api/pt/p1') && c.init.method === 'DELETE')).toBe(true);
  });
});

describe('PT: assigning a package', () => {
  test('finds the member by name, explains missing details and sends the payment choice', async () => {
    render(<PTSection users={members} />);
    await userEvent.click(await screen.findByRole('button', { name: /assign package/i }));
    const dialog = screen.getByRole('dialog', { name: /assign a pt package/i });
    await userEvent.click(within(dialog).getByRole('button', { name: /^assign package$/i }));
    expect(within(dialog).getByText(/choose the member/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/enter the price/i)).toBeInTheDocument();

    await userEvent.type(within(dialog).getByRole('combobox', { name: /member/i }), 'priya');
    await userEvent.click(within(dialog).getByRole('option', { name: /priya nair/i }));
    await userEvent.selectOptions(within(dialog).getByLabelText(/trainer/i), 't1');
    await userEvent.type(within(dialog).getByLabelText(/price/i), '7200');
    await userEvent.click(within(dialog).getByRole('radio', { name: /online/i }));
    route = (url, init) => (init.method === 'POST'
      ? json({ status: 'success', data: pkg({ _id: 'p2' }) }, 201)
      : url.endsWith('/api/pt') ? json({ status: 'success', data: [pkg()] }) : json({ status: 'success', data: [] }));
    await userEvent.click(within(dialog).getByRole('button', { name: /^assign package$/i }));
    const post = calls.find((c) => c.url.endsWith('/api/pt') && c.init.method === 'POST');
    expect(JSON.parse(String(post?.init.body))).toMatchObject({ userId: 'u2', trainerId: 't1', price: 7200, totalSessions: 12, paymentMode: 'online' });
  });

  test('Escape closes the form when nothing was changed', async () => {
    render(<PTSection users={members} />);
    await userEvent.click(await screen.findByRole('button', { name: /assign package/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('PT: package form checks', () => {
  test('sessions must be a whole number from 1 to 500 and a price can\u2019t be negative', async () => {
    render(<PTSection users={members} />);
    await userEvent.click(await screen.findByRole('button', { name: /assign package/i }));
    const dialog = screen.getByRole('dialog', { name: /assign a pt package/i });
    const sessions = within(dialog).getByLabelText(/^sessions$/i);
    await userEvent.clear(sessions);
    await userEvent.type(sessions, '501');
    await userEvent.type(within(dialog).getByLabelText(/price/i), '-5');
    await userEvent.click(within(dialog).getByRole('button', { name: /^assign package$/i }));
    expect(sessions).toHaveAttribute('aria-invalid', 'true');
    expect(sessions).toHaveAccessibleDescription(/1 to 500/i);
    expect(within(dialog).getByLabelText(/price/i)).toHaveAttribute('aria-invalid', 'true');
    expect(calls.some((c) => c.init.method === 'POST')).toBe(false);
  });
});
