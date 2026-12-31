import { afterEach, describe, expect, test, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { json } from '../test/fetchMock';
import StorePage from './StorePage';

const products = [
  { _id: 'p1', name: 'Whey Protein', price: 2499, discount: 0, stockQuantity: 5, totalSold: 0, category: 'Supplements', image: '/w.png' },
  { _id: 'p2', name: 'Shaker Bottle', price: 299, discount: 0, stockQuantity: 0, totalSold: 0, category: 'Gear', image: '/s.png' },
];

let saleCalls = 0;
const stubServer = () => {
  saleCalls = 0;
  sessionStorage.setItem('hasSeenOffer', 'true');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = String(url);
    if (u.includes('/api/store/products')) return json({ success: true, data: products });
    if (u.includes('/api/store/categories')) return json({ success: true, data: [] });
    if (u.includes('/api/store/sales')) { saleCalls += 1; return json({ success: true, data: { _id: 'sale1' } }); }
    return json({ status: 'error', message: 'not used here' }, 404);
  }));
};

const renderStore = () => render(<MemoryRouter initialEntries={['/store']}><StorePage /></MemoryRouter>);

afterEach(() => { sessionStorage.clear(); vi.unstubAllGlobals(); });

describe('store page', () => {
  test('no stray 0 for a product with no discount, and sold-out items say so', async () => {
    stubServer();
    renderStore();
    const whey = (await screen.findByRole('heading', { name: 'Whey Protein' })).parentElement!;
    expect(within(whey).getByText('₹2,499')).toBeInTheDocument();
    expect(within(whey).queryByText('0')).not.toBeInTheDocument();
    expect(within(whey).getByText('In Stock')).toBeInTheDocument();
    const shaker = screen.getByRole('heading', { name: 'Shaker Bottle' }).parentElement!;
    expect(within(shaker).getByText('Sold out')).toBeInTheDocument();
    expect(within(shaker).queryByText('In Stock')).not.toBeInTheDocument();
  });

  test('checkout checks the mobile number before placing an order', async () => {
    stubServer();
    renderStore();
    await userEvent.click((await screen.findAllByRole('button', { name: /add to cart/i }))[0]);
    await userEvent.click(screen.getByRole('button', { name: /^cart, 1 item$/i }));
    const cart = await screen.findByRole('dialog', { name: /shopping cart/i });
    expect(within(cart).getByRole('button', { name: /one more whey protein/i })).toBeInTheDocument();
    await userEvent.click(within(cart).getByRole('button', { name: /proceed to checkout/i }));

    const checkout = await screen.findByRole('dialog', { name: /checkout/i });
    await userEvent.type(within(checkout).getByLabelText(/^mobile$/i), '12345');
    await userEvent.click(within(checkout).getByRole('button', { name: /confirm & pay/i }));
    expect(await within(checkout).findByText(/10-digit mobile number/i)).toBeInTheDocument();
    expect(within(checkout).getByLabelText(/^mobile$/i)).toHaveAttribute('aria-invalid', 'true');
    expect(saleCalls).toBe(0);
  });
});
