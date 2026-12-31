import { afterEach, describe, expect, test, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { json } from '../test/fetchMock';

let contactBodies: any[] = [];
const stubServer = (gymInfo: Record<string, unknown> = {}) => {
  contactBodies = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const u = String(url);
    if (u.includes('/api/settings/pricing')) return json({ data: { planPricing: { '1month': 1500, '3month': 3900, 'yearly': 11988 } } });
    if (u.includes('/api/settings/offers')) return json({ data: { offers: [] } });
    if (u.includes('/api/settings/gym-info')) return json({ data: { gymInfo: { name: 'Ironside Fitness', city: 'Pune', phone: '9800000000', ...gymInfo } } });
    if (u.includes('/api/gallery')) return json({ data: [] });
    if (u.includes('/api/contact') && init.method === 'POST') { contactBodies.push(JSON.parse(String(init.body))); return json({ success: true }); }
    return json({ status: 'error' }, 404);
  }));
};

const renderHome = async () => {
  vi.resetModules();
  const { default: Home } = await import('./Home');
  return render(<MemoryRouter><Home /></MemoryRouter>);
};

afterEach(() => { localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals(); });

describe('home page', () => {
  test('plans show the monthly price and the saving worked out from real prices', async () => {
    stubServer();
    await renderHome();
    const year = (await screen.findByRole('heading', { name: '1 Year' })).closest('.site-plan') as HTMLElement;
    expect(within(year).getByText('₹999 a month')).toBeInTheDocument();
    expect(within(year).getByText('Save ₹6,012')).toBeInTheDocument();
    expect(within(year).getByText('Best value')).toBeInTheDocument();
    const month = screen.getByRole('heading', { name: '1 Month' }).closest('.site-plan') as HTMLElement;
    expect(within(month).queryByText(/save/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /join with the 3 months plan/i })).toBeInTheDocument();
  });

  test('a visit request checks the fields, then goes to the front desk inbox', async () => {
    stubServer();
    await renderHome();
    await userEvent.click(screen.getByRole('button', { name: /request a visit/i }));
    const name = screen.getByLabelText(/your name/i);
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(contactBodies).toHaveLength(0);

    await userEvent.type(name, 'Ravi Kumar');
    await userEvent.type(screen.getByLabelText(/mobile number/i), '+91 98765 43210');
    await userEvent.type(screen.getByLabelText(/^email/i), 'ravi@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Morning' }));
    await userEvent.click(screen.getByRole('button', { name: /request a visit/i }));

    await waitFor(() => expect(contactBodies).toHaveLength(1));
    expect(contactBodies[0]).toMatchObject({ name: 'Ravi Kumar', phone: '9876543210', email: 'ravi@example.com', subject: 'Visit request' });
    expect(contactBodies[0].message).toMatch(/morning/i);
    expect(await screen.findByRole('heading', { name: /request sent/i })).toBeInTheDocument();
  });

  test('no invented photos: with no gym photos there is no image in the hero', async () => {
    stubServer();
    const { container } = await renderHome();
    await screen.findByRole('heading', { name: /train at/i });
    expect(container.querySelector('.site-hero-photo')).toBeNull();
    expect(screen.queryByRole('heading', { name: /our trainers/i })).not.toBeInTheDocument();
  });
});
