import { afterEach, describe, expect, test, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { json } from '../test/fetchMock';
import toast from 'react-hot-toast';
import StorePage from './StorePage';

const products = [
  { _id: 'p1', name: 'Whey Protein', price: 2499, discount: 0, stockQuantity: 40, totalSold: 0, category: 'Supplements', image: '/w.png' },
];

let saleBodies: unknown[] = [];
const stubServer = () => {
  saleBodies = [];
  sessionStorage.setItem('hasSeenOffer', 'true');
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const u = String(url);
    if (u.includes('/api/store/products')) return json({ success: true, data: products });
    if (u.includes('/api/store/categories')) return json({ success: true, data: [] });
    if (u.includes('/api/store/sales')) { saleBodies.push(JSON.parse(String(init.body))); return json({ success: true, data: { _id: 'sale1' } }); }
    return json({ status: 'error', message: 'not used here' }, 404);
  }));
};

const openCheckout = async () => {
  render(<MemoryRouter initialEntries={['/store']}><StorePage /></MemoryRouter>);
  await userEvent.click((await screen.findAllByRole('button', { name: /add to cart/i }))[0]);
  await userEvent.click(screen.getByRole('button', { name: /^cart, 1 item$/i }));
  const cart = await screen.findByRole('dialog', { name: /shopping cart/i });
  return cart;
};

afterEach(() => { sessionStorage.clear(); vi.unstubAllGlobals(); });

describe('store checkout validation', () => {
  test('an online order stops at 10 units, the limit the server allows', async () => {
    stubServer();
    const toastError = vi.spyOn(toast, 'error');
    const cart = await openCheckout();
    const more = within(cart).getByRole('button', { name: /one more whey protein/i });
    for (let i = 0; i < 12; i += 1) await userEvent.click(more);
    expect(within(cart).getByText(/subtotal \(10 items\)/i)).toBeInTheDocument();
    expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/up to 10 items online/i), expect.anything());
    toastError.mockRestore();
  });

  test('contact fields have caps and the right keyboards; a +91 number and email are cleaned before sending', async () => {
    stubServer();
    const cart = await openCheckout();
    await userEvent.click(within(cart).getByRole('button', { name: /proceed to checkout/i }));
    const checkout = await screen.findByRole('dialog', { name: /checkout/i });
    const email = within(checkout).getByLabelText(/^email$/i);
    const phone = within(checkout).getByLabelText(/^mobile$/i);
    expect(email).toHaveAttribute('maxLength', '120');
    expect(within(checkout).getByLabelText(/full name/i)).toHaveAttribute('maxLength', '80');
    expect(phone).toHaveAttribute('autoComplete', 'tel');
    await userEvent.type(email, ' Ravi@Example.COM ');
    await userEvent.type(phone, '+91 98765 43210');
    await userEvent.click(within(checkout).getByRole('button', { name: /confirm & pay/i }));
    await vi.waitFor(() => expect(saleBodies).toHaveLength(1));
    expect(saleBodies[0]).toMatchObject({ customerEmail: 'ravi@example.com', customerPhone: '9876543210' });
  });
});
