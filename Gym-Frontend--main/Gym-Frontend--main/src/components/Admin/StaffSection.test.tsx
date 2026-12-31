import { beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { json } from '../../test/fetchMock';
import StaffSection from './StaffSection';

const confirm = vi.hoisted(() => ({ uiConfirm: vi.fn() }));
vi.mock('../../store/useDialogStore', async (orig) => ({ ...(await orig<object>()), ...confirm }));

type Call = { url: string; method: string; body: Record<string, unknown> | null };
let calls: Call[] = [];
let staff: Array<Record<string, unknown>>;
let reply: (c: Call) => Response | undefined;

const nowIst = new Date(Date.now() + 5.5 * 3600e3);
const thisMonth = nowIst.getUTCMonth();
const thisYear = nowIst.getUTCFullYear();

beforeEach(() => {
  calls = [];
  confirm.uiConfirm.mockReset();
  staff = [
    { id: 'me1', name: 'Demo Owner', email: 'owner@ironside.test', role: 'owner', isActive: true, lastLoginAt: new Date().toISOString() },
    { id: 's2', name: 'Bela Rao', email: 'bela@ironside.test', role: 'receptionist', isActive: true },
    { id: 's3', name: 'Vikram Singh', email: 'vikram@ironside.test', role: 'trainer', isActive: false },
  ];
  reply = () => undefined;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const c: Call = { url: String(url), method: (init.method || 'GET').toUpperCase(), body: init.body ? JSON.parse(String(init.body)) : null };
    calls.push(c);
    const custom = reply(c);
    if (custom) return custom;
    if (c.url.includes('/api/staff/attendance')) {
      return json({ status: 'success', month: thisMonth, year: thisYear, data: [
        { staffId: 's2', name: 'Bela Rao', role: 'receptionist', daysWorked: 18, lastDate: `${thisYear}-12-22` },
      ] });
    }
    if (c.url.includes('/api/staff/payroll-sync')) return json({ status: 'success', data: {} }, 201);
    if (c.url.endsWith('/api/staff') && c.method === 'GET') return json({ status: 'success', data: staff, me: 'me1' });
    if (c.url.endsWith('/api/staff') && c.method === 'POST') return json({ status: 'success', data: { id: 'n1', ...c.body, isActive: true } }, 201);
    return json({ status: 'success', data: {} });
  }));
});

const row = (name: string) => screen.getByRole('listitem', { name: new RegExp(name, 'i') });

describe('Staff', () => {
  test('lists each account with its role and whether it can sign in, marking your own', async () => {
    render(<StaffSection />);
    expect(await screen.findByRole('listitem', { name: /demo owner/i })).toHaveTextContent(/you/i);
    expect(row('bela rao')).toHaveTextContent(/receptionist/i);
    expect(row('vikram singh')).toHaveTextContent(/can't sign in/i);
  });

  test('a load failure says so and Try again reloads', async () => {
    let fail = true;
    reply = (c) => (fail && c.url.endsWith('/api/staff') ? json({ message: 'down' }, 500) : undefined);
    render(<StaffSection />);
    expect(await screen.findByText(/couldn.t load staff/i)).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByRole('listitem', { name: /bela rao/i })).toBeInTheDocument();
  });

  test('adding someone checks the password first, then sends the account', async () => {
    render(<StaffSection />);
    await screen.findByRole('listitem', { name: /bela rao/i });
    await userEvent.click(screen.getByRole('button', { name: /add staff member/i }));
    const dialog = screen.getByRole('dialog', { name: /add a staff member/i });
    await userEvent.type(within(dialog).getByLabelText(/^name/i), 'Kiran Desai');
    await userEvent.type(within(dialog).getByLabelText(/email/i), 'kiran@ironside.test');
    await userEvent.type(within(dialog).getByLabelText(/^password/i), 'short');
    await userEvent.click(within(dialog).getByRole('radio', { name: /trainer/i }));
    await userEvent.click(within(dialog).getByRole('button', { name: /^add/i }));
    expect(within(dialog).getByLabelText(/^password/i)).toHaveAttribute('aria-invalid', 'true');
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    await userEvent.clear(within(dialog).getByLabelText(/^password/i));
    await userEvent.type(within(dialog).getByLabelText(/^password/i), 'strongpass9');
    await userEvent.click(within(dialog).getByRole('button', { name: /^add/i }));
    const post = calls.find((c) => c.method === 'POST' && c.url.endsWith('/api/staff'));
    expect(post?.body).toEqual({ name: 'Kiran Desai', email: 'kiran@ironside.test', password: 'strongpass9', role: 'trainer' });
  });

  test('changing a role sends only what changed, and a refusal is shown in the dialog', async () => {
    reply = (c) => (c.method === 'PATCH' ? json({ message: 'There must always be at least one active owner.' }, 400) : undefined);
    render(<StaffSection />);
    await screen.findByRole('listitem', { name: /bela rao/i });
    await userEvent.click(within(row('bela rao')).getByRole('button', { name: /change/i }));
    const dialog = screen.getByRole('dialog', { name: /bela rao/i });
    await userEvent.click(within(dialog).getByRole('radio', { name: /owner/i }));
    await userEvent.click(within(dialog).getByRole('button', { name: /save/i }));
    const patch = calls.find((c) => c.method === 'PATCH');
    expect(patch?.url).toMatch(/\/api\/staff\/s2$/);
    expect(patch?.body).toEqual({ role: 'owner' });
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/at least one active owner/i);
  });

  test('your own account can’t lose its role, sign-in or be deleted', async () => {
    render(<StaffSection />);
    await screen.findByRole('listitem', { name: /demo owner/i });
    await userEvent.click(within(row('demo owner')).getByRole('button', { name: /change/i }));
    const dialog = screen.getByRole('dialog', { name: /demo owner/i });
    expect(within(dialog).getByRole('radio', { name: /receptionist/i })).toBeDisabled();
    expect(within(dialog).getByRole('checkbox', { name: /can sign in/i })).toBeDisabled();
    expect(within(dialog).queryByRole('button', { name: /delete/i })).not.toBeInTheDocument();
  });

  test('deleting asks first, then removes the account', async () => {
    confirm.uiConfirm.mockResolvedValue(true);
    render(<StaffSection />);
    await screen.findByRole('listitem', { name: /vikram singh/i });
    await userEvent.click(within(row('vikram singh')).getByRole('button', { name: /change/i }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /delete/i }));
    expect(confirm.uiConfirm).toHaveBeenCalled();
    expect(calls.find((c) => c.method === 'DELETE')?.url).toMatch(/\/api\/staff\/s3$/);
  });

  test('days at work can show last month, and a salary is recorded with how it was paid', async () => {
    render(<StaffSection />);
    const att = await screen.findByRole('region', { name: /days at work/i });
    expect(await within(att).findByText('18')).toBeInTheDocument();
    await userEvent.click(within(att).getByRole('button', { name: /previous month/i }));
    const prev = thisMonth === 0 ? { m: 11, y: thisYear - 1 } : { m: thisMonth - 1, y: thisYear };
    expect(calls.some((c) => c.url.includes(`/api/staff/attendance?month=${prev.m}&year=${prev.y}`))).toBe(true);
    await userEvent.click(await within(att).findByRole('button', { name: /record salary for bela rao/i }));
    const dialog = screen.getByRole('dialog', { name: /salary/i });
    await userEvent.type(within(dialog).getByLabelText(/amount/i), '12000');
    await userEvent.click(within(dialog).getByRole('radio', { name: /cash/i }));
    await userEvent.click(within(dialog).getByRole('button', { name: /record/i }));
    const sync = calls.find((c) => c.url.includes('/api/staff/payroll-sync'));
    expect(sync?.body).toMatchObject({ staffId: 's2', amount: 12000, paymentMethod: 'Cash', month: prev.m, year: prev.y });
  });

  test('a salary already recorded for that month is explained', async () => {
    reply = (c) => (c.url.includes('payroll-sync') ? json({ message: 'This salary is already recorded for that month. Add an extra payment as a normal expense.' }, 409) : undefined);
    render(<StaffSection />);
    const att = await screen.findByRole('region', { name: /days at work/i });
    await userEvent.click(await within(att).findByRole('button', { name: /record salary for bela rao/i }));
    const dialog = screen.getByRole('dialog', { name: /salary/i });
    await userEvent.type(within(dialog).getByLabelText(/amount/i), '12000');
    await userEvent.click(within(dialog).getByRole('button', { name: /record/i }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/already recorded/i);
  });

  test('after deleting, focus goes to the page heading, not nowhere', async () => {
    confirm.uiConfirm.mockResolvedValue(true);
    render(<StaffSection />);
    await screen.findByRole('listitem', { name: /vikram singh/i });
    await userEvent.click(within(row('vikram singh')).getByRole('button', { name: /change/i }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /delete/i }));
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Staff' })).toHaveFocus());
  });

  test('the current month has no next month, and refreshing keeps the table in place', async () => {
    render(<StaffSection />);
    const att = await screen.findByRole('region', { name: /days at work/i });
    await within(att).findByText('18');
    const before = calls.filter((c) => c.url.includes('/api/staff/attendance')).length;
    await userEvent.click(within(att).getByRole('button', { name: /next month/i }));
    expect(calls.filter((c) => c.url.includes('/api/staff/attendance')).length).toBe(before);
    await userEvent.click(within(att).getByRole('button', { name: /record salary for bela rao/i }));
    const dialog = screen.getByRole('dialog', { name: /salary/i });
    await userEvent.type(within(dialog).getByLabelText(/amount/i), '9000');
    await userEvent.click(within(dialog).getByRole('button', { name: /record/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(within(att).queryByRole('status')).not.toBeInTheDocument();
    expect(within(att).getByRole('button', { name: /record salary for bela rao/i })).toBeInTheDocument();
  });
});

describe('Staff: account form checks', () => {
  test('a password without numbers, a bad email and a taken email are each shown on their field', async () => {
    reply = (c) => (c.method === 'POST' && c.url.endsWith('/api/staff')
      ? json({ status: 'error', message: 'A staff account with this email already exists.' }, 409) : undefined);
    render(<StaffSection />);
    await screen.findByRole('listitem', { name: /bela rao/i });
    await userEvent.click(screen.getByRole('button', { name: /add staff member/i }));
    const dialog = screen.getByRole('dialog', { name: /add a staff member/i });
    const email = within(dialog).getByLabelText(/email/i);
    const password = within(dialog).getByLabelText(/^password/i);
    await userEvent.type(within(dialog).getByLabelText(/^name/i), 'Kiran Desai');
    await userEvent.type(email, 'kiran@');
    await userEvent.type(password, 'onlyletters');
    await userEvent.click(within(dialog).getByRole('button', { name: /^add/i }));
    expect(email).toHaveAttribute('aria-invalid', 'true');
    expect(email).toHaveFocus();
    expect(password).toHaveAccessibleDescription(/letters and numbers/i);
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    await userEvent.type(email, 'ironside.test');
    await userEvent.clear(password);
    await userEvent.type(password, 'strongpass9');
    await userEvent.click(within(dialog).getByRole('button', { name: /^add/i }));
    await waitFor(() => expect(email).toHaveAccessibleDescription(/already exists/i));
    expect(email).toHaveFocus();
  });
});
