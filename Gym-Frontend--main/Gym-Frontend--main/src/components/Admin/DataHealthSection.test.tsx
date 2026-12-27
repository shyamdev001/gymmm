import { beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { json } from '../../test/fetchMock';
import DataHealthSection from './DataHealthSection';

const confirm = vi.hoisted(() => ({ uiConfirm: vi.fn() }));
vi.mock('../../store/useDialogStore', async (orig) => ({ ...(await orig<object>()), ...confirm }));

type Call = { url: string; method: string; body: Record<string, unknown> | null };
let calls: Call[] = [];
let reply: (c: Call) => Response | undefined;

const clean = { durations: { bad: 0, autoFixable: 0, needAdmin: 0, needAdminSamples: [] }, membership: { membersWithIssues: 0, autoFixable: 0, byCode: {}, members: [] }, paymentsNeedingReview: 0 };
const messy = {
  durations: { bad: 2, autoFixable: 1, needAdmin: 1, needAdminSamples: [{ userId: 'u9', name: 'Ravi Kumar', plan: '15_days', duration: 'null' }] },
  membership: {
    membersWithIssues: 2, autoFixable: 1, byCode: {},
    members: [
      { userId: 'u1', name: 'Aarav Mehta', phone: '9800000001', issues: [{ code: 'plan_mismatch', message: 'Plan says 1 month but the last payment was for 3 months.', autoFix: true }] },
      { userId: 'u2', name: 'Isha Rao', issues: [{ code: 'end_unknown', message: 'End date can’t be worked out from the history.', autoFix: false }] },
    ],
  },
  paymentsNeedingReview: 1,
};
const flagged = {
  id: 'p1', orderId: 'ord_1', amount: 1500, paidAt: '2026-12-20T05:00:00Z', transactionRef: 'UTR123', kind: 'renewal', plan: '1month',
  reason: 'membership_entry_already_confirmed', member: { id: 'u1', name: 'Aarav Mehta', phone: '9800000001' },
};

let health: unknown;
let reviews: unknown[];
let status: unknown;

beforeEach(() => {
  calls = [];
  confirm.uiConfirm.mockReset();
  health = messy;
  reviews = [flagged];
  status = { needsBackfill: 0, alreadyMigrated: 10, totalConfirmedMembers: 10 };
  reply = () => undefined;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const c: Call = { url: String(url), method: (init.method || 'GET').toUpperCase(), body: init.body ? JSON.parse(String(init.body)) : null };
    calls.push(c);
    const custom = reply(c);
    if (custom) return custom;
    if (c.url.includes('/api/payments/needs-review')) return json({ status: 'success', data: reviews });
    if (c.url.includes('/resolve-review')) return json({ status: 'success', data: { id: 'p1' } });
    if (c.url.includes('/api/migrate/data-health/repair')) return json({ status: 'success', data: { durationsFixed: 1, membersFixed: 1, after: clean } });
    if (c.url.includes('/api/migrate/data-health')) return json({ status: 'success', data: health });
    if (c.url.includes('/api/migrate/status')) return json({ status: 'success', data: status });
    if (c.url.includes('/api/migrate/backfill-membership-history?preview=true')) {
      return json({ status: 'success', data: { preview: true, total: 5400, noLength: [],
        rows: [{ userId: 'u5', name: 'Kabir Shah', plan: '3month', joinedOn: '2025-02-01T00:00:00Z', amount: 2700 }, { userId: 'u6', name: 'Tara Iyer', plan: '3month', joinedOn: '2025-03-01T00:00:00Z', amount: 2700 }],
        noPrice: [{ userId: 'u7', name: 'Neha Shah', plan: '6month' }] } });
    }
    if (c.url.includes('/api/migrate/backfill-membership-history')) {
      return json({ status: 'success', data: { backfilled: 2, skipped: 1, total: 3, noPrice: [{ userId: 'u7', name: 'Neha Shah', plan: '6month' }] } });
    }
    return json({ status: 'success', data: {} });
  }));
});

const region = (name: RegExp) => screen.findByRole('region', { name });

describe('Records check', () => {
  test('an online payment to look at says why in plain words, and needs a note before it is closed', async () => {
    render(<DataHealthSection />);
    const pay = await region(/online payments/i);
    const item = await within(pay).findByRole('listitem', { name: /aarav mehta/i });
    expect(item).toHaveTextContent('₹1,500');
    expect(item).toHaveTextContent(/already marked paid/i);
    expect(item).toHaveTextContent('UTR123');
    await userEvent.click(within(item).getByRole('button', { name: /mark as handled/i }));
    expect(within(item).getByLabelText(/what you did/i)).toHaveAttribute('aria-invalid', 'true');
    expect(calls.some((c) => c.url.includes('resolve-review'))).toBe(false);
    await userEvent.type(within(item).getByLabelText(/what you did/i), 'Refunded by UPI');
    await userEvent.click(within(item).getByRole('button', { name: /mark as handled/i }));
    expect(calls.find((c) => c.url.includes('/api/payments/p1/resolve-review'))?.body).toEqual({ note: 'Refunded by UPI' });
    expect(await within(pay).findByText(/no online payments waiting/i)).toBeInTheDocument();
  });

  test('a payment someone else already closed is explained on its row', async () => {
    reply = (c) => (c.url.includes('resolve-review') ? json({ status: 'error', message: 'Payment not found or already resolved' }, 404) : undefined);
    render(<DataHealthSection />);
    const item = await within(await region(/online payments/i)).findByRole('listitem', { name: /aarav mehta/i });
    await userEvent.type(within(item).getByLabelText(/what you did/i), 'Refunded');
    await userEvent.click(within(item).getByRole('button', { name: /mark as handled/i }));
    expect(await within(item).findByRole('alert')).toHaveTextContent(/already resolved/i);
  });

  test('clean records say so', async () => {
    health = clean;
    render(<DataHealthSection />);
    const rec = await region(/member records/i);
    expect(await within(rec).findByText(/every member’s record matches their payment history/i)).toBeInTheDocument();
    expect(within(rec).queryByRole('button', { name: /fix/i })).not.toBeInTheDocument();
  });

  test('records that disagree: the safe ones are fixed after asking, and what needs a person is listed', async () => {
    confirm.uiConfirm.mockResolvedValue(true);
    const onOpenMember = vi.fn();
    render(<DataHealthSection onOpenMember={onOpenMember} />);
    const rec = await region(/member records/i);
    expect(await within(rec).findByText(/2 members have a record/i)).toBeInTheDocument();
    await userEvent.click(within(rec).getByRole('button', { name: /show the list/i }));
    await userEvent.click(within(rec).getByRole('button', { name: /isha rao/i }));
    expect(onOpenMember).toHaveBeenCalledWith('u2');
    expect(within(rec).getByText(/ravi kumar/i)).toBeInTheDocument();
    await userEvent.click(within(rec).getByRole('button', { name: /fix 2 automatically/i }));
    expect(confirm.uiConfirm).toHaveBeenCalled();
    expect(calls.some((c) => c.method === 'POST' && c.url.includes('/data-health/repair'))).toBe(true);
    expect(await within(rec).findByText(/fixed 1 member and 1 history entry/i)).toBeInTheDocument();
  });

  test('declining the confirm changes nothing', async () => {
    confirm.uiConfirm.mockResolvedValue(false);
    render(<DataHealthSection />);
    const rec = await region(/member records/i);
    await userEvent.click(await within(rec).findByRole('button', { name: /fix 2 automatically/i }));
    expect(calls.some((c) => c.url.includes('/repair'))).toBe(false);
  });

  test('paid members with no payment on record: every amount is shown first, then added', async () => {
    status = { needsBackfill: 3, alreadyMigrated: 7, totalConfirmedMembers: 10, renewedNoJoin: { count: 1, members: [{ userId: 'u8', name: 'Rohan Das' }] } };
    const onRecordsChanged = vi.fn();
    render(<DataHealthSection onRecordsChanged={onRecordsChanged} />);
    const join = await region(/join record/i);
    expect(await within(join).findByText(/3 paid members have no payment/i)).toBeInTheDocument();
    expect(within(join).getByText(/rohan das/i)).toBeInTheDocument();
    await userEvent.click(within(join).getByRole('button', { name: /check the amounts/i }));
    expect(calls.filter((c) => c.url.includes('backfill-membership-history')).every((c) => c.url.includes('preview=true'))).toBe(true);
    const table = await within(join).findByRole('table');
    expect(within(table).getByText('Kabir Shah')).toBeInTheDocument();
    expect(join).toHaveTextContent('₹5,400');
    expect(within(join).getByText(/neha shah/i)).toBeInTheDocument();
    await userEvent.click(within(join).getByRole('button', { name: /add these 2 join records/i }));
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/api/migrate/backfill-membership-history'))).toBe(true);
    expect(await within(join).findByText(/added 2 join records/i)).toBeInTheDocument();
    expect(onRecordsChanged).toHaveBeenCalled();
  });

  test('"Not now" closes the preview without saving', async () => {
    status = { needsBackfill: 3, alreadyMigrated: 7, totalConfirmedMembers: 10 };
    render(<DataHealthSection />);
    const join = await region(/join record/i);
    await userEvent.click(await within(join).findByRole('button', { name: /check the amounts/i }));
    await userEvent.click(await within(join).findByRole('button', { name: /not now/i }));
    expect(within(join).queryByRole('table')).not.toBeInTheDocument();
    expect(calls.some((c) => c.url.endsWith('/api/migrate/backfill-membership-history'))).toBe(false);
  });

  test('with no member missing a join record, that part stays out of the way', async () => {
    render(<DataHealthSection />);
    await region(/member records/i);
    await waitFor(() => expect(calls.some((c) => c.url.includes('/api/migrate/status'))).toBe(true));
    expect(screen.queryByRole('button', { name: /check the amounts/i })).not.toBeInTheDocument();
  });

  test('one part failing to load does not hide the others', async () => {
    let fail = true;
    reply = (c) => (fail && c.url.endsWith('/api/migrate/data-health') ? json({ status: 'error', message: 'down' }, 500) : undefined);
    render(<DataHealthSection />);
    const rec = await region(/member records/i);
    expect(await within(rec).findByText(/couldn.t check member records/i)).toBeInTheDocument();
    expect(await within(await region(/online payments/i)).findByRole('listitem', { name: /aarav mehta/i })).toBeInTheDocument();
    fail = false;
    await userEvent.click(within(rec).getByRole('button', { name: /try again/i }));
    expect(await within(rec).findByText(/2 members have a record/i)).toBeInTheDocument();
  });
});
