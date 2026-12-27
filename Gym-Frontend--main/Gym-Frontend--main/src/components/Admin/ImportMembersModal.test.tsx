import { beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { json } from '../../test/fetchMock';
import * as XLSX from 'xlsx';
import ImportMembersModal from './ImportMembersModal';

const confirm = vi.hoisted(() => ({ uiConfirm: vi.fn() }));
vi.mock('../../store/useDialogStore', async (orig) => ({ ...(await orig<object>()), ...confirm }));

type Call = { url: string; body: { rows: Record<string, string>[]; dryRun: boolean } };
let calls: Call[] = [];

const checked = {
  status: 'success', dryRun: true,
  summary: { total: 3, valid: 2, failed: 1, created: 0 },
  results: [
    { row: 1, name: 'Asha Rao', status: 'ok', plan: '3month', startDate: '2026-11-01T00:00:00Z', endDate: '2027-02-01T00:00:00Z', amount: 2500, amountFromPlan: false, paymentStatus: 'confirmed' },
    { row: 2, name: 'Vikram Das', status: 'ok', plan: '1month', startDate: '2026-12-01T00:00:00Z', endDate: '2027-01-01T00:00:00Z', amount: 999, amountFromPlan: true, paymentStatus: 'confirmed' },
    { row: 3, name: 'Nobody', status: 'error', errors: ['Email or phone is missing'] },
  ],
};
const saved = { ...checked, dryRun: false, summary: { ...checked.summary, created: 2 } };

beforeEach(() => {
  calls = [];
  confirm.uiConfirm.mockReset();
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const body = JSON.parse(String(init.body || '{}'));
    calls.push({ url: String(url), body });
    return json(body.dryRun ? checked : saved);
  }));
});

const csv = 'Member Name,Mobile,Package,Fees\nAsha Rao,9800000001,3month,2500\nVikram Das,9800000002,1 Month,\nNobody,,1month,\n';
const file = (text = csv, name = 'members.csv') => new File([text], name, { type: 'text/csv' });

const pick = async (f = file()) => {
  await userEvent.upload(screen.getByLabelText(/choose a file/i), f);
  return screen.findByRole('table', { name: /match your columns/i });
};

describe('Import members', () => {
  test('a file’s columns are matched by their headings, with a sample from the first row', async () => {
    render(<ImportMembersModal open onClose={() => {}} onImported={() => {}} />);
    const table = await pick();
    expect(within(table).getByRole('combobox', { name: /member name/i })).toHaveValue('name');
    expect(within(table).getByRole('combobox', { name: /mobile/i })).toHaveValue('phone');
    expect(within(table).getByRole('combobox', { name: /fees/i })).toHaveValue('amount');
    expect(table).toHaveTextContent('9800000001');
    expect(screen.getByText(/3 members in members\.csv/i)).toBeInTheDocument();
  });

  test('one field can only come from one column', async () => {
    render(<ImportMembersModal open onClose={() => {}} onImported={() => {}} />);
    const table = await pick();
    await userEvent.selectOptions(within(table).getByRole('combobox', { name: /fees/i }), 'phone');
    expect(within(table).getByRole('combobox', { name: /mobile/i })).toHaveValue('');
  });

  test('says what is missing before it can check', async () => {
    render(<ImportMembersModal open onClose={() => {}} onImported={() => {}} />);
    const table = await pick();
    await userEvent.selectOptions(within(table).getByRole('combobox', { name: /package/i }), '');
    expect(screen.getByText(/set a column for: plan/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /check the rows/i })).toHaveAttribute('aria-disabled', 'true');
  });

  test('the check shows every amount before saving, then imports only the ready rows', async () => {
    const onImported = vi.fn();
    render(<ImportMembersModal open onClose={() => {}} onImported={onImported} />);
    await pick();
    await userEvent.click(screen.getByRole('button', { name: /check the rows/i }));
    expect(calls[0].body.dryRun).toBe(true);
    expect(calls[0].body.rows[0]).toMatchObject({ name: 'Asha Rao', phone: '9800000001', plan: '3month', amount: '2500' });
    const ready = await screen.findByRole('table', { name: /members to import/i });
    expect(ready).toHaveTextContent('₹2,500');
    expect(ready).toHaveTextContent(/₹999.*plan price/i);
    expect(screen.getByText(/₹3,499 will be counted as received/i)).toBeInTheDocument();
    expect(screen.getByText(/row 4/i).closest('li')).toHaveTextContent(/email or phone is missing/i);
    await userEvent.click(screen.getByRole('button', { name: /import 2 members/i }));
    expect(calls[1].body.dryRun).toBe(false);
    expect(await screen.findByText(/imported 2 members/i)).toBeInTheDocument();
    expect(onImported).toHaveBeenCalled();
  });

  test('changing a column after the check asks for a new check', async () => {
    render(<ImportMembersModal open onClose={() => {}} onImported={() => {}} />);
    const table = await pick();
    await userEvent.click(screen.getByRole('button', { name: /check the rows/i }));
    await screen.findByRole('button', { name: /import 2 members/i });
    await userEvent.selectOptions(within(table).getByRole('combobox', { name: /fees/i }), '');
    expect(screen.queryByRole('button', { name: /import 2 members/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /check the rows/i })).toBeInTheDocument();
  });

  test('a file with only a header row is refused with a reason', async () => {
    render(<ImportMembersModal open onClose={() => {}} onImported={() => {}} />);
    await userEvent.upload(screen.getByLabelText(/choose a file/i), file('name,plan\n'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/at least one member/i);
  });

  test('closing with a file loaded asks first; closing empty does not', async () => {
    const onClose = vi.fn();
    const { rerender } = render(<ImportMembersModal open onClose={onClose} onImported={() => {}} />);
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(confirm.uiConfirm).not.toHaveBeenCalled();
    rerender(<ImportMembersModal open onClose={onClose} onImported={() => {}} />);
    await pick();
    confirm.uiConfirm.mockResolvedValue(false);
    await userEvent.keyboard('{Escape}');
    expect(confirm.uiConfirm).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('Excel dates arrive day first and long phone numbers stay whole', async () => {
    const serial = (Date.UTC(2026, 2, 5) - Date.UTC(1899, 11, 30)) / 864e5; // 5 Mar 2026
    const ws = XLSX.utils.aoa_to_sheet([['Name', 'Phone', 'Plan', 'Start date'], ['Asha Rao', 919800000001, '1month', serial]]);
    ws.D2 = { t: 'n', v: serial, z: 'm/d/yy' };
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Members');
    const bytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    render(<ImportMembersModal open onClose={() => {}} onImported={() => {}} />);
    await pick(new File([bytes], 'members.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    await userEvent.click(screen.getByRole('button', { name: /check the rows/i }));
    expect(calls[0].body.rows[0]).toMatchObject({ phone: '919800000001', startDate: '05/03/2026' });
  });

  test('problem rows keep the spreadsheet’s own row numbers when blank lines are skipped', async () => {
    render(<ImportMembersModal open onClose={() => {}} onImported={() => {}} />);
    await pick(file('Name,Mobile,Plan\n\nAsha Rao,9800000001,3month\nVikram Das,9800000002,1month\n\nNobody,,1month\n'));
    await userEvent.click(screen.getByRole('button', { name: /check the rows/i }));
    // the server numbers the 3rd member row as 3; it is line 6 of the file
    expect(await screen.findByText(/row 6/i)).toBeInTheDocument();
  });

  test('a reply for an older column choice is ignored', async () => {
    let release: (r: Response) => void = () => {};
    vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit = {}) => {
      calls.push({ url: String(url), body: JSON.parse(String(init.body || '{}')) });
      return new Promise<Response>((res) => { release = res; });
    }));
    render(<ImportMembersModal open onClose={() => {}} onImported={() => {}} />);
    const table = await pick();
    await userEvent.click(screen.getByRole('button', { name: /check the rows/i }));
    await userEvent.click(screen.getByRole('button', { name: /choose another file/i }));
    release(json(checked));
    await new Promise((r) => setTimeout(r, 20));
    expect(table).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /import 2 members/i })).not.toBeInTheDocument();
  });
});
