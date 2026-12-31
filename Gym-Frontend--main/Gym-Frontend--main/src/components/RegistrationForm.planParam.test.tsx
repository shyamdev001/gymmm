import { afterEach, describe, expect, test, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { json } from '../test/fetchMock';
import { planEndDateString } from '../utils/helpers';

const stubServer = () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = String(url);
    if (u.includes('/api/settings/pricing')) return json({ data: { planPricing: { '1month': 1000, '3months': 2700, '6months': 5000 } } });
    if (u.includes('/api/settings/offers')) return json({ data: { offers: [] } });
    if (u.includes('/api/settings/gym-info')) return json({ data: { gymInfo: {} } });
    return json({ status: 'error', message: 'not used here' }, 404);
  }));
};

const renderAt = async (path: string) => {
  vi.resetModules();
  const { default: RegistrationForm } = await import('./RegistrationForm');
  return render(<MemoryRouter initialEntries={[path]}><RegistrationForm /></MemoryRouter>);
};

afterEach(() => { localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals(); });

describe('join form: plan from the home page link', () => {
  test('?plan= picks that plan and works out its end date', async () => {
    stubServer();
    await renderAt('/join?plan=3months');
    await waitFor(() => expect(document.querySelector('input[name="plan"][value="3months"]')).toBeChecked());
    const start = (screen.getByLabelText(/start date/i) as HTMLInputElement).value;
    expect(screen.getByLabelText(/end date/i)).toHaveValue(planEndDateString(start, '3months'));
  });

  test('an unknown ?plan= is ignored and the one-month plan stays picked', async () => {
    stubServer();
    await renderAt('/join?plan=nope');
    await waitFor(() => expect(document.querySelector('input[name="plan"][value="1month"]')).toBeChecked());
  });
});
