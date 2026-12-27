import { beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { json } from '../test/fetchMock';
import StoreManagement from './StoreManagement';

const confirm = vi.hoisted(() => ({ uiConfirm: vi.fn() }));
vi.mock('../store/useDialogStore', async (orig) => ({ ...(await orig<object>()), ...confirm }));
vi.mock('../store/useAuthStore', async (orig) => ({ ...(await orig<object>()), useHasAction: () => true }));

const supplements = { _id: 'c1', name: 'Supplements' };
const whey = { _id: 'p1', name: 'Whey 1kg', category: supplements, price: 2000, discount: 10, stockQuantity: 3, minStockAlert: 5, status: 'active', image: '' };
const shaker = { _id: 'p2', name: 'Shaker', category: supplements, price: 300, discount: 0, stockQuantity: 40, minStockAlert: 5, status: 'inactive', image: '' };
const paidPending = {
  _id: 's1', guestDetails: { name: 'Ravi', email: '', phone: '' }, createdAt: '2026-12-20T06:00:00.000Z',
  items: [{ product: 'p1', productName: 'Whey 1kg', quantity: 1, priceAtSale: 1800 }],
  totalAmount: 1800, paidAmount: 1800, balanceAmount: 0, paymentMode: 'online', paymentStatus: 'paid', orderStatus: 'pending',
};
const unpaid = {
  _id: 's3', guestDetails: { name: 'Meena', email: '', phone: '' }, createdAt: '2026-12-22T06:00:00.000Z',
  items: [{ product: 'p1', productName: 'Whey 1kg', quantity: 1, priceAtSale: 1800 }],
  totalAmount: 1800, paidAmount: 0, balanceAmount: 1800, paymentMode: 'cash', paymentStatus: 'unpaid', orderStatus: 'pending',
};
const owing = {
  _id: 's2', member: { _id: 'm1', name: 'Asha Rao', email: '' }, createdAt: '2026-12-21T06:00:00.000Z',
  items: [{ product: 'p2', productName: 'Shaker', quantity: 2, priceAtSale: 300 }],
  totalAmount: 600, paidAmount: 200, balanceAmount: 400, paymentMode: 'cash', paymentStatus: 'partial', orderStatus: 'confirmed',
};

let productsReply: () => Response;
let calls: { url: string; init: RequestInit }[];
beforeEach(() => {
  sessionStorage.clear();
  confirm.uiConfirm.mockReset();
  calls = [];
  productsReply = () => json({ success: true, data: [whey, shaker] });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const u = String(url);
    calls.push({ url: u, init });
    if (init.method && init.method !== 'GET') return json({ success: true, data: {} });
    if (u.includes('/api/store/products')) return productsReply();
    if (u.includes('/api/store/categories')) return json({ success: true, data: [supplements] });
    if (u.includes('/api/store/sales')) return json({ success: true, data: [paidPending, owing, unpaid] });
    return json({ success: true, data: [] });
  }));
});

const renderStore = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <StoreManagement />
  </QueryClientProvider>,
);
const body = (method: string, path: RegExp) => {
  const c = calls.find((x) => x.init.method === method && path.test(x.url));
  return c ? JSON.parse(String(c.init.body)) : undefined;
};

describe('Store', () => {
  test('lists products with the price after discount, low stock called out, and named actions', async () => {
    renderStore();
    const row = (await screen.findByText('Whey 1kg')).closest('li')!;
    expect(within(row).getByText('₹1,800')).toBeInTheDocument();
    expect(within(row).getByText(/3 left/i)).toBeInTheDocument();
    expect(within(row).getByText(/running low/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Whey 1kg' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete Whey 1kg' })).toBeInTheDocument();
    // a hidden product stays visible to staff, marked as hidden
    expect(within(screen.getByText('Shaker').closest('li')!).getByText(/hidden from the store/i)).toBeInTheDocument();
  });

  test('a failed load says so instead of "no products"', async () => {
    productsReply = () => json({ success: false, error: 'down' }, 500);
    renderStore();
    expect(await screen.findByRole('alert')).toHaveTextContent(/couldn’t load/i);
    expect(screen.queryByText(/no products yet/i)).not.toBeInTheDocument();
    productsReply = () => json({ success: true, data: [whey] });
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText('Whey 1kg')).toBeInTheDocument();
  });

  test('adding a product points out a missing price in place, then saves numbers', async () => {
    renderStore();
    await screen.findByText('Whey 1kg');
    await userEvent.click(screen.getByRole('button', { name: /add a product/i }));
    const dialog = screen.getByRole('dialog', { name: /add a product/i });
    await userEvent.type(within(dialog).getByLabelText(/^name$/i), 'Creatine');
    await userEvent.type(within(dialog).getByLabelText(/how many in stock/i), '12');
    await userEvent.click(within(dialog).getByRole('button', { name: /add product/i }));
    expect(within(dialog).getByText(/enter the price/i)).toBeInTheDocument();
    expect(calls.some((c) => c.init.method === 'POST')).toBe(false);

    await userEvent.type(within(dialog).getByLabelText(/^price/i), '1200');
    await userEvent.click(within(dialog).getByRole('button', { name: /add product/i }));
    expect(body('POST', /\/api\/store\/products$/)).toMatchObject({ name: 'Creatine', price: 1200, stockQuantity: 12, category: 'c1', status: 'active' });
  });

  test('recording a payment cannot exceed what is owed, then records cash', async () => {
    renderStore();
    await screen.findByText('Whey 1kg');
    await userEvent.click(screen.getByRole('button', { name: /^orders/i }));
    await userEvent.click(await screen.findByRole('button', { name: 'Record a payment from Asha Rao' }));
    const dialog = screen.getByRole('dialog', { name: /record a payment/i });
    const amount = within(dialog).getByLabelText(/amount received/i);
    expect(amount).toHaveValue('400');
    await userEvent.clear(amount);
    await userEvent.type(amount, '500');
    await userEvent.click(within(dialog).getByRole('button', { name: /record payment/i }));
    expect(within(dialog).getByText(/only ₹400 is owed/i)).toBeInTheDocument();
    await userEvent.clear(amount);
    await userEvent.type(amount, '250');
    await userEvent.click(within(dialog).getByRole('button', { name: /record payment/i }));
    expect(body('POST', /\/api\/store\/payments$/)).toEqual({ saleId: 's2', amount: 250, paymentMode: 'cash' });
  });

  test('a paid order can be approved', async () => {
    renderStore();
    await screen.findByText('Whey 1kg');
    await userEvent.click(screen.getByRole('button', { name: /^orders/i }));
    await userEvent.click(await screen.findByRole('button', { name: 'Approve the order from Ravi' }));
    expect(calls.some((c) => c.init.method === 'PUT' && /\/sales\/s1\/approve$/.test(c.url))).toBe(true);
  });

  test('rejecting an order asks first, naming the buyer', async () => {
    confirm.uiConfirm.mockResolvedValue(false);
    renderStore();
    await screen.findByText('Whey 1kg');
    await userEvent.click(screen.getByRole('button', { name: /^orders/i }));
    await userEvent.click(await screen.findByRole('button', { name: 'Reject the order from Meena' }));
    expect(screen.getByText(/approve once paid in full/i)).toBeInTheDocument();
    expect(confirm.uiConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringMatching(/meena/i) }));
    expect(calls.some((c) => /reject$/.test(c.url))).toBe(false);
  });

  test('an order that has taken money cannot be rejected, and unpaid orders say why they cannot be approved', async () => {
    renderStore();
    await screen.findByText('Whey 1kg');
    await userEvent.click(screen.getByRole('button', { name: /^orders/i }));
    await screen.findByRole('button', { name: 'Approve the order from Ravi' });
    expect(screen.queryByRole('button', { name: 'Reject the order from Ravi' })).not.toBeInTheDocument();
  });
});
