import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { json } from '../test/fetchMock';
import PaymentDetails from './PaymentDetails';

const ORDER = 'ORD123';
const payment = {
  orderId: ORDER, paymentId: 'p1', upiIntent: 'upi://pay?pa=gym@upi&am=500', qrImage: 'data:image/png;base64,AAAA',
  amount: 500, currency: 'INR', expiresAt: new Date(Date.now() + 10 * 60e3).toISOString(), status: 'created', kind: 'store',
};

const renderAt = (state?: unknown) => render(
  <MemoryRouter initialEntries={[{ pathname: `/payment/${ORDER}`, state }]}>
    <Routes>
      <Route path="/payment/:orderId" element={<PaymentDetails />} />
    </Routes>
  </MemoryRouter>,
);

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (String(url).includes('/api/payments/status/')) {
      return json({ status: 'success', data: { orderId: ORDER, state: 'created', kind: 'store', expiresAt: payment.expiresAt } });
    }
    return json({ status: 'success', data: payment });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('Store UPI payment page tells the truth', () => {
  test('phone only: no promise of an email receipt, and no "confirms automatically"', async () => {
    renderAt();
    expect(await screen.findByText(/confirmed once the gym receives the payment/i)).toBeInTheDocument();
    expect(screen.queryByText(/email/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/confirms automatically/i)).not.toBeInTheDocument();
  });

  test('an email was given: says the receipt goes there', async () => {
    renderAt({ emailReceipt: true });
    expect(await screen.findByText(/email a receipt to the address you gave/i)).toBeInTheDocument();
  });
});
