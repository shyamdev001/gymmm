import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { json } from '../../test/fetchMock';
import ReceiptVerificationSection from './ReceiptVerificationSection';

const record = (over: { subscription?: object; receipt?: object } = {}) => ({
  status: 'success',
  data: {
    receipt: {
      receiptNumber: 'RCP-1A2B3C4D', memberId: 'MEM-1A2B3C4D', paymentDate: '2026-12-01T06:30:00.000Z',
      amount: 6000, paymentMode: 'cash', transactionId: null, isAuthentic: true, ...over.receipt,
    },
    customer: { _id: '65f00000000000001a2b3c4d', name: 'Aditya Shah', email: 'a@x.test', phone: '9876543210' },
    subscription: {
      plan: '3month', startDate: '2026-12-01T00:00:00.000Z', endDate: '2027-03-01T00:00:00.000Z',
      paymentMethod: 'cash', paymentStatus: 'confirmed', subscriptionStatus: 'active', ...over.subscription,
    },
    verification: { isValid: true, verdict: 'authentic' },
  },
});

let respond: (url: string) => Response | Promise<Response>;
const urls: string[] = [];
beforeEach(() => {
  urls.length = 0;
  respond = () => json(record());
  vi.stubGlobal('fetch', vi.fn(async (url: string) => { urls.push(String(url)); return respond(String(url)); }));
});
afterEach(() => vi.unstubAllGlobals());

const look = async (text: string) => {
  await userEvent.type(screen.getByLabelText(/receipt or member number/i), text);
  await userEvent.click(screen.getByRole('button', { name: /^check$/i }));
};

describe('Verify receipt', () => {
  test('a member number from the receipt finds the same record', async () => {
    render(<ReceiptVerificationSection />);
    await look('mem-1a2b3c4d');
    expect(urls[0]).toContain('receiptNumber=RCP-1A2B3C4D');
  });

  test('a paid receipt says so and lays out the record to compare against the paper', async () => {
    const open = vi.fn(() => true);
    render(<ReceiptVerificationSection onOpenMember={open} />);
    await look('RCP-1A2B3C4D');
    expect(await screen.findByRole('heading', { name: /member found, payment on record/i })).toBeInTheDocument();
    expect(screen.getByText('₹6,000')).toBeInTheDocument();
    expect(screen.getByText(/aditya shah/i, { selector: 'dd' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /open aditya/i }));
    expect(open).toHaveBeenCalledWith('65f00000000000001a2b3c4d');
  });

  test('a record whose payment is not confirmed is flagged, not passed', async () => {
    respond = () => json(record({ subscription: { paymentStatus: 'pending' } }));
    render(<ReceiptVerificationSection />);
    await look('RCP-1A2B3C4D');
    expect(await screen.findByRole('heading', { name: /payment not confirmed/i })).toBeInTheDocument();
  });

  test('an unknown number explains itself on the page', async () => {
    respond = () => json({ status: 'error', message: 'Receipt not found or user does not exist' }, 404);
    render(<ReceiptVerificationSection />);
    await look('RCP-99999999');
    expect(await screen.findByRole('heading', { name: /no receipt matches rcp-99999999/i })).toBeInTheDocument();
  });

  test('something that is not a receipt number is caught before asking the server', async () => {
    render(<ReceiptVerificationSection />);
    await look('hello');
    expect(screen.getByText(/looks like rcp-/i)).toBeInTheDocument();
    expect(urls).toHaveLength(0);
  });

  test('a membership whose end date has passed is flagged even if the nightly update has not run', async () => {
    respond = () => json(record({ subscription: { subscriptionStatus: 'active', endDate: '2020-01-31T00:00:00.000Z' } }));
    render(<ReceiptVerificationSection />);
    await look('RCP-1A2B3C4D');
    expect(await screen.findByRole('heading', { name: /membership has ended/i })).toBeInTheDocument();
  });

  test('an unconfirmed payment shows no paid date or method', async () => {
    respond = () => json(record({ subscription: { paymentStatus: 'pending' }, receipt: { amount: 0 } }));
    render(<ReceiptVerificationSection />);
    await look('RCP-1A2B3C4D');
    await screen.findByRole('heading', { name: /payment not confirmed/i });
    expect(screen.queryByText(/date on receipt/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/paid by/i)).not.toBeInTheDocument();
  });

  test('an older counter slip number is explained instead of called fake', async () => {
    render(<ReceiptVerificationSection />);
    await look('REC-3C4D5E');
    expect(screen.getByRole('heading', { name: /older counter slip/i })).toBeInTheDocument();
    expect(urls).toHaveLength(0);
  });

  test('a letter O typed for zero still finds the receipt', async () => {
    render(<ReceiptVerificationSection />);
    await look('RCP-1A2BO0OD');
    expect(urls[0]).toContain('receiptNumber=RCP-1A2B000D');
  });

  test('typing a new number drops the old answer and any check still running', async () => {
    let finish: (r: Response) => void = () => {};
    respond = () => new Promise<Response>((r) => { finish = r; });
    render(<ReceiptVerificationSection />);
    await look('RCP-1A2B3C4D');
    await userEvent.type(screen.getByLabelText(/receipt or member number/i), 'X');
    finish(json(record()));
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole('heading', { name: /member found/i })).not.toBeInTheDocument();
  });

  test('a connection failure offers to try again', async () => {
    respond = () => { throw new TypeError('Failed to fetch'); };
    render(<ReceiptVerificationSection />);
    await look('RCP-1A2B3C4D');
    expect(await screen.findByText(/couldn.t check/i)).toBeInTheDocument();
    respond = () => json(record());
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByRole('heading', { name: /member found, payment on record/i })).toBeInTheDocument();
  });
});
