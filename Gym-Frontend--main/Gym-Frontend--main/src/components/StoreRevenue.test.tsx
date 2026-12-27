import { beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { json } from '../test/fetchMock';
import StoreRevenue from './StoreRevenue';

const whey = { _id: 'p1', name: 'Whey 1kg', category: { _id: 'c1', name: 'Supplements' } };
const water = { _id: 'p2', name: 'Water bottle', category: { _id: 'c2', name: 'Drinks' } };
const sales = [
  { // ordered in February, ₹1,500 paid in March (cash), the rest in April
    _id: 's1', member: { _id: 'm1', name: 'Asha Rao', email: '' }, createdAt: '2026-02-28T10:00:00.000Z',
    items: [{ product: 'p1', productName: 'Whey 1kg', categoryId: 'c1', categoryName: 'Supplements', quantity: 2, priceAtSale: 1000 }],
    totalAmount: 2000, paidAmount: 2000, balanceAmount: 0, paymentMode: 'cash', paymentStatus: 'paid', orderStatus: 'completed',
    payments: [{ amount: 1500, paymentMode: 'cash', paymentDate: '2026-03-10T06:00:00.000Z' }, { amount: 500, paymentMode: 'online', paymentDate: '2026-04-02T06:00:00.000Z' }],
  },
  {
    _id: 's2', guestDetails: { name: 'Ravi', email: '', phone: '' }, createdAt: '2026-03-20T06:00:00.000Z',
    items: [{ product: 'p2', productName: 'Water bottle', categoryId: 'c2', categoryName: 'Drinks', quantity: 1, priceAtSale: 500 }],
    totalAmount: 500, paidAmount: 500, balanceAmount: 0, paymentMode: 'online', paymentStatus: 'paid', orderStatus: 'completed',
    payments: [{ amount: 500, paymentMode: 'online', paymentDate: '2026-03-20T06:00:00.000Z' }],
  },
  {
    _id: 's3', guestDetails: { name: 'Cancelled buyer', email: '', phone: '' }, createdAt: '2026-03-05T06:00:00.000Z',
    items: [{ product: 'p2', productName: 'Water bottle', quantity: 1, priceAtSale: 500 }],
    totalAmount: 500, paidAmount: 500, balanceAmount: 0, paymentMode: 'cash', paymentStatus: 'paid', orderStatus: 'cancelled',
    payments: [{ amount: 500, paymentMode: 'cash', paymentDate: '2026-03-05T06:00:00.000Z' }],
  },
];

let salesReply: () => Response;
beforeEach(() => {
  sessionStorage.clear();
  sessionStorage.setItem('ui:storeRevenue.month', '2');
  sessionStorage.setItem('ui:storeRevenue.year', '2026');
  salesReply = () => json({ success: true, data: sales });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = String(url);
    if (u.includes('/api/store/sales')) return salesReply();
    if (u.includes('/api/store/products')) return json({ success: true, data: [whey, water] });
    if (u.includes('/api/store/categories')) return json({ success: true, data: [whey.category, water.category] });
    return json({}, 404);
  }));
});

const show = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <StoreRevenue />
  </QueryClientProvider>,
);

describe('Store sales', () => {
  test('money is counted in the month it was received, split by cash and online', async () => {
    show();
    const summary = await screen.findByRole('region', { name: 'March 2026' });
    expect(await within(summary).findByText('₹2,000')).toBeInTheDocument();
    expect(within(summary).getByText('₹1,500')).toBeInTheDocument();
    expect(within(summary).getByText('₹500')).toBeInTheDocument();
    const byCat = screen.getByRole('region', { name: /by category/i });
    expect(within(byCat).getByText('Supplements').closest('div')).toHaveTextContent('₹1,500');
    expect(screen.getByRole('region', { name: /best sellers/i })).toHaveTextContent(/whey 1kg.*2 sold/i);
    expect(screen.queryByText('Cancelled buyer')).not.toBeInTheDocument();
  });

  test('each sale shows the day the money came in, not the day it was ordered', async () => {
    show();
    const row = (await screen.findByText('Asha Rao')).closest('li')!;
    expect(row).toHaveTextContent('10 Mar');
    expect(row).not.toHaveTextContent('28 Feb');
    expect(row).toHaveTextContent('₹1,500');
  });

  test('if only the product list fails, the money still shows', async () => {
    vi.mocked(fetch).mockImplementation(async (url) => {
      const u = String(url);
      if (u.includes('/api/store/sales')) return json({ success: true, data: sales });
      return json({ success: false, error: 'down' }, 500);
    });
    show();
    const summary = await screen.findByRole('region', { name: 'March 2026' });
    expect(await within(summary).findByText('₹2,000')).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent(/product list/i);
    expect(screen.getByText('Asha Rao')).toBeInTheDocument();
  });

  test('a failed load says so and never shows ₹0', async () => {
    salesReply = () => json({ success: false, error: 'down' }, 500);
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent(/couldn’t load store sales/i);
    expect(screen.queryByText('₹0')).not.toBeInTheDocument();
    salesReply = () => json({ success: true, data: sales });
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
  });
});
