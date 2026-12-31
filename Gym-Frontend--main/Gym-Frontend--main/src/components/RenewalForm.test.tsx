import { afterEach, describe, expect, test, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { json } from '../test/fetchMock';
import RenewalForm from './RenewalForm';

const stubServer = (opts: { pricingFailsFirst?: boolean } = {}) => {
  let pricingCalls = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = String(url);
    if (u.includes('/api/users/verify-renewal-token/')) return json({ user: { name: 'Ravi Kumar' } });
    if (u.includes('/api/settings/pricing')) {
      pricingCalls += 1;
      if (opts.pricingFailsFirst && pricingCalls === 1) return json({ message: 'down' }, 500);
      return json({ data: { planPricing: { '1month': 1000, '3months': 2700 } } });
    }
    if (u.includes('/api/settings/offers')) return json({ data: { offers: [] } });
    return json({ status: 'error', message: 'not used here' }, 404);
  }));
};

const renderForm = () => render(
  <MemoryRouter initialEntries={['/renew-membership/tok123']}>
    <Routes><Route path="/renew-membership/:token" element={<RenewalForm />} /></Routes>
  </MemoryRouter>,
);

afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); });

describe('renewal form', () => {
  test('if the plans fail to load it says so, blocks submit, and Retry brings them back', async () => {
    stubServer({ pricingFailsFirst: true });
    renderForm();
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(/couldn't load the plans/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /submit renewal request/i })).toBeDisabled();

    await userEvent.click(within(alert).getByRole('button', { name: /retry/i }));
    const oneMonth = await screen.findByRole('button', { name: /1 month/i });
    expect(oneMonth).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /submit renewal request/i })).toBeEnabled();
  });

  test('plan cards are buttons that report which one is picked', async () => {
    stubServer();
    renderForm();
    const group = await screen.findByRole('group', { name: /select renewal plan/i });
    const cards = await within(group).findAllByRole('button');
    expect(cards).toHaveLength(2);
    await userEvent.click(cards[1]);
    expect(cards[1]).toHaveAttribute('aria-pressed', 'true');
    expect(cards[0]).toHaveAttribute('aria-pressed', 'false');
  });
});
