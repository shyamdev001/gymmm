import { afterEach, describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import FeatureGate from './FeatureGate';
import { useGymInfoStore } from '../store/useGymInfoStore';

vi.mock('../hooks/useBrand', () => ({ useBrand: () => ({ name: 'Ironside Fitness', phone: '9876500000' }) }));

const withFeatures = (features: Record<string, boolean>) => useGymInfoStore.setState({ gymInfo: { features } as never });
afterEach(() => useGymInfoStore.setState({ gymInfo: null }));

const page = (feature: 'store' | 'onlineJoin' | 'memberRenewal') =>
  render(<MemoryRouter><FeatureGate feature={feature}><p>the real page</p></FeatureGate></MemoryRouter>);

describe('public pages for switched-off features', () => {
  test('a feature that is on shows its page', () => {
    withFeatures({});
    page('store');
    expect(screen.getByText('the real page')).toBeInTheDocument();
  });

  test('the shop page says the shop is closed', () => {
    withFeatures({ store: false });
    page('store');
    expect(screen.queryByText('the real page')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /shop is closed/i })).toBeInTheDocument();
  });

  test('the join page sends people to the gym, with the phone number to call', () => {
    withFeatures({ onlineJoin: false });
    page('onlineJoin');
    expect(screen.getByRole('heading', { name: /join at the gym/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /9876500000/ })).toHaveAttribute('href', 'tel:9876500000');
  });

  test('a renewal link says to renew at the front desk', () => {
    withFeatures({ memberRenewal: false });
    page('memberRenewal');
    expect(screen.getByRole('heading', { name: /renew at the front desk/i })).toBeInTheDocument();
  });
});
