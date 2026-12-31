import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { json } from '../test/fetchMock';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import NotFound from './NotFound';
import ThankYou from './ThankYou';
import ThankYouPage from './ThankYouPage';
import App from '../App';

const Where = () => <p data-testid="where">{useLocation().pathname}</p>;

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => json({ status: 'error', message: 'nope' }, 401)));
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); window.history.replaceState(null, '', '/'); });

describe('Unknown addresses', () => {
  test('the 404 page is not indexed and links to Home, Join and the member app', () => {
    render(<MemoryRouter><NotFound /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: /page not found/i })).toBeInTheDocument();
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toMatch(/noindex/);
    expect(screen.getByRole('link', { name: /home page/i })).toHaveAttribute('href', '/');
    expect(screen.getByRole('link', { name: /join the gym|contact us/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /member app/i })).toHaveAttribute('href', '/member');
  });

  test('the app shows the 404 page instead of quietly opening Home', async () => {
    window.history.replaceState(null, '', '/no-such-page');
    render(<App />);
    expect(await screen.findByRole('heading', { name: /page not found/i }, { timeout: 5000 })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/no-such-page');
  });

  test('old admin links still open the panel', async () => {
    window.history.replaceState(null, '', '/admin/dashboard?section=members');
    render(<App />);
    await waitFor(() => expect(window.location.pathname).not.toBe('/admin/dashboard'));
    expect(window.location.pathname).toMatch(/^\/admin/);
    expect(screen.queryByRole('heading', { name: /page not found/i })).not.toBeInTheDocument();
  });
});

describe('Thank-you pages opened directly', () => {
  test('/thank-you without a submission does not claim a registration', () => {
    render(<MemoryRouter initialEntries={['/thank-you']}><ThankYou /></MemoryRouter>);
    expect(screen.queryByText(/registration submitted/i)).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /nothing to show here/i })).toBeInTheDocument();
  });

  test('/thank-you after the join form shows the confirmation', () => {
    render(<MemoryRouter initialEntries={[{ pathname: '/thank-you', state: { submitted: true } }]}><ThankYou /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: /registration submitted/i })).toBeInTheDocument();
  });

  test('/thank-you reached by an in-app move (no state) still shows the confirmation', () => {
    render(
      <MemoryRouter initialEntries={['/join', '/thank-you']} initialIndex={1}>
        <Routes><Route path="/thank-you" element={<><ThankYou /><Where /></>} /></Routes>
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { name: /registration submitted/i })).toBeInTheDocument();
  });

  test('/renewal-thank-you opened directly is neutral', () => {
    render(<MemoryRouter initialEntries={['/renewal-thank-you']}><ThankYouPage /></MemoryRouter>);
    expect(screen.queryByText(/thank you for renewing/i)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /member app/i })).toHaveAttribute('href', '/member');
  });
});
