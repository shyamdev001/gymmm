import { beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { json } from '../test/fetchMock';
import Expenses from './Expenses';

const confirm = vi.hoisted(() => ({ uiConfirm: vi.fn() }));
vi.mock('../store/useDialogStore', async (orig) => ({ ...(await orig<object>()), ...confirm }));

const rent = { _id: 'e1', title: 'Rent', amount: 3000, category: 'Rent', date: '2026-03-05T00:00:00.000Z', paymentMethod: 'Online' };
const fan = { _id: 'e2', title: 'Fan repair', amount: 1500, category: 'Maintenance', date: '2026-03-12T00:00:00.000Z', paymentMethod: 'Cash', description: 'Ceiling fan, hall 2' };
const sale = { _id: 's1', orderStatus: 'completed', paidAmount: 2000, paymentMode: 'cash', createdAt: '2026-03-10T06:00:00.000Z', payments: [] };

let expenseReply: () => Response;
let ptReply: () => Response;
let calls: { url: string; init: RequestInit }[];

beforeEach(() => {
  sessionStorage.clear();
  sessionStorage.setItem('ui:expenses.month', '2');
  sessionStorage.setItem('ui:expenses.year', '2026');
  confirm.uiConfirm.mockReset();
  calls = [];
  expenseReply = () => json({ status: 'success', data: { expenses: [rent, fan] } });
  ptReply = () => json({ status: 'success', year: 2026, data: [] });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    if (String(url).includes('/api/store/sales')) return json({ success: true, data: [sale] });
    if (String(url).includes('/api/pt/commissions')) return ptReply();
    if (init.method === 'POST') return json({ status: 'success', data: { expense: { _id: 'e3' } } }, 201);
    if (init.method === 'DELETE') return json({ status: 'success' });
    return expenseReply();
  }));
});

const show = (props: Partial<React.ComponentProps<typeof Expenses>> = {}) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <Expenses getRevenue={() => 10000} revenueState="loaded" {...props} />
    </QueryClientProvider>,
  );
};

describe('Expenses', () => {
  test("the month's income, spending and what's left, with spending by category", async () => {
    show();
    const summary = await screen.findByRole('region', { name: 'March 2026' });
    expect(await within(summary).findByText('₹12,000')).toBeInTheDocument(); // 10,000 memberships + 2,000 store
    expect(within(summary).getByText('₹4,500')).toBeInTheDocument();
    expect(within(summary).getByText('₹7,500')).toBeInTheDocument();
    expect(within(summary).getByText(/memberships ₹10,000 · store ₹2,000/i)).toBeInTheDocument();
    expect(screen.getByText('Rent', { selector: 'dt' })).toBeInTheDocument();
    expect(screen.getByText('Fan repair')).toBeInTheDocument();
  });

  test('PT packages sold in the month count as income (other months do not)', async () => {
    ptReply = () => json({ status: 'success', year: 2026, data: [
      { _id: 'p1', date: '2026-03-15T06:00:00.000Z', amount: 3000, paymentMode: 'cash' },
      { _id: 'p2', date: '2026-04-02T06:00:00.000Z', amount: 9000, paymentMode: 'cash' },
    ] });
    show();
    const summary = await screen.findByRole('region', { name: 'March 2026' });
    expect(await within(summary).findByText('₹15,000')).toBeInTheDocument(); // 10,000 + 2,000 store + 3,000 PT
    expect(within(summary).getByText(/memberships ₹10,000 · store ₹2,000 · PT ₹3,000/i)).toBeInTheDocument();
    expect(within(summary).getByText('₹10,500')).toBeInTheDocument(); // left over after 4,500 spent
  });

  test('if PT money fails to load, income is not shown as complete', async () => {
    ptReply = () => json({ status: 'error', message: 'down' }, 500);
    show();
    const summary = await screen.findByRole('region', { name: 'March 2026' });
    expect(await screen.findByText(/some income didn’t load/i)).toBeInTheDocument();
    expect(within(summary).queryByText('₹12,000')).not.toBeInTheDocument();
  });

  test("while income is loading, what's left isn't guessed", async () => {
    show({ revenueState: 'loading' });
    const summary = await screen.findByRole('region', { name: 'March 2026' });
    await screen.findByText('Fan repair');
    expect(within(summary).queryByText(/−₹|-₹/)).not.toBeInTheDocument();
    expect(within(summary).getAllByText(/working it out/i).length).toBeGreaterThan(0);
  });

  test("a failed load says so, never 'no expenses', and can be retried", async () => {
    expenseReply = () => json({ status: 'error', message: 'down' }, 500);
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent(/couldn’t load this month’s expenses/i);
    expect(screen.queryByText(/no expenses/i)).not.toBeInTheDocument();
    expenseReply = () => json({ status: 'success', data: { expenses: [rent] } });
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText('Rent', { selector: 'p' })).toBeInTheDocument();
  });

  test('adding an expense: says what is missing, then saves it dated in the month being viewed', async () => {
    show();
    await screen.findByText('Fan repair');
    await userEvent.click(screen.getByRole('button', { name: /add an expense/i }));
    const dialog = screen.getByRole('dialog', { name: /add an expense/i });
    await userEvent.click(within(dialog).getByRole('button', { name: /save expense/i }));
    expect(within(dialog).getByText(/say what it was for/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/enter the amount/i)).toBeInTheDocument();
    expect(calls.some((c) => c.init.method === 'POST')).toBe(false);

    await userEvent.type(within(dialog).getByLabelText(/what was it for/i), 'Electricity');
    await userEvent.type(within(dialog).getByLabelText(/amount/i), '2400');
    expect(within(dialog).getByLabelText(/^date$/i)).toHaveValue('2026-03-01');
    await userEvent.click(within(dialog).getByRole('button', { name: /save expense/i }));
    const post = calls.find((c) => c.init.method === 'POST')!;
    expect(JSON.parse(String(post.init.body))).toMatchObject({ title: 'Electricity', amount: 2400, date: '2026-03-01', category: 'Other', paymentMethod: 'Cash' });
  });

  test('an amount typed with a comma is refused, not read as a bigger number', async () => {
    show();
    await screen.findByText('Fan repair');
    await userEvent.click(screen.getByRole('button', { name: /add an expense/i }));
    const dialog = screen.getByRole('dialog', { name: /add an expense/i });
    await userEvent.type(within(dialog).getByLabelText(/what was it for/i), 'Water');
    await userEvent.type(within(dialog).getByLabelText(/amount/i), '12,50');
    await userEvent.click(within(dialog).getByRole('button', { name: /save expense/i }));
    expect(within(dialog).getByText(/numbers only/i)).toBeInTheDocument();
    expect(calls.some((c) => c.init.method === 'POST')).toBe(false);
  });

  test('Cancel does nothing while a save is in progress', async () => {
    let finish: (r: Response) => void = () => {};
    const base = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init = {}) => (init.method === 'POST'
      ? new Promise<Response>((res) => { finish = res; })
      : base(url as string, init)));
    show();
    await screen.findByText('Fan repair');
    await userEvent.click(screen.getByRole('button', { name: /add an expense/i }));
    const dialog = screen.getByRole('dialog', { name: /add an expense/i });
    await userEvent.type(within(dialog).getByLabelText(/what was it for/i), 'Water');
    await userEvent.type(within(dialog).getByLabelText(/amount/i), '300');
    await userEvent.click(within(dialog).getByRole('button', { name: /save expense/i }));
    await userEvent.click(within(dialog).getByRole('button', { name: /cancel/i }));
    expect(screen.getByRole('dialog', { name: /add an expense/i })).toBeInTheDocument();
    finish(json({ status: 'success', data: { expense: { _id: 'e3' } } }, 201));
  });

  test('deleting asks first, naming the expense', async () => {
    confirm.uiConfirm.mockResolvedValue(true);
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Fan repair, 12 Mar' }));
    expect(confirm.uiConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringMatching(/fan repair/i) }));
    expect(calls.find((c) => c.init.method === 'DELETE')?.url).toMatch(/\/api\/expenses\/e2$/);
  });
});

describe('Expenses: server answers', () => {
  test('a refusal about one field is shown next to that field', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({ url: String(url), init });
      if (String(url).includes('/api/store/sales')) return json({ success: true, data: [sale] });
    if (String(url).includes('/api/pt/commissions')) return ptReply();
      if (init.method === 'POST') return json({ status: 'error', field: 'title', message: 'Title must be on one line.' }, 400);
      return expenseReply();
    }));
    show();
    await screen.findByText('Fan repair');
    await userEvent.click(screen.getByRole('button', { name: /add an expense/i }));
    const dialog = screen.getByRole('dialog', { name: /add an expense/i });
    await userEvent.type(within(dialog).getByLabelText(/what was it for/i), 'Electricity');
    await userEvent.type(within(dialog).getByLabelText(/amount/i), '2400');
    await userEvent.click(within(dialog).getByRole('button', { name: /save expense/i }));
    const title = within(dialog).getByLabelText(/what was it for/i);
    expect(await within(dialog).findByText(/one line/i)).toBeInTheDocument();
    expect(title).toHaveAttribute('aria-invalid', 'true');
    expect(title).toHaveFocus();
  });

  test('an amount above the server cap is refused before sending', async () => {
    show();
    await screen.findByText('Fan repair');
    await userEvent.click(screen.getByRole('button', { name: /add an expense/i }));
    const dialog = screen.getByRole('dialog', { name: /add an expense/i });
    await userEvent.type(within(dialog).getByLabelText(/what was it for/i), 'Typo');
    await userEvent.type(within(dialog).getByLabelText(/amount/i), '240000000');
    await userEvent.click(within(dialog).getByRole('button', { name: /save expense/i }));
    expect(within(dialog).getByLabelText(/amount/i)).toHaveAttribute('aria-invalid', 'true');
    expect(calls.some((c) => c.init.method === 'POST')).toBe(false);
  });
});
