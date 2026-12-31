import { describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../hooks/useNetworkStatus', () => ({ useNetworkStatus: () => ({ isOnline: false, wasOffline: true }) }));
import OfflineBanner from './OfflineBanner';

const at = (path: string) => render(<MemoryRouter initialEntries={[path]}><OfflineBanner /></MemoryRouter>);

describe('offline banner placement', () => {
  test('sits at the bottom on staff screens', () => {
    at('/admin');
    expect(screen.getByText(/you're offline/i)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveAttribute('data-placement', 'bottom');
  });

  test('moves to the top in the member app, clear of its bottom tab bar', () => {
    at('/member/home');
    expect(screen.getByRole('status')).toHaveAttribute('data-placement', 'top');
    expect(screen.getByRole('status').className).not.toMatch(/bottom-/);
  });

  test('a path that only starts with "member" is not the member app', () => {
    at('/membership');
    expect(screen.getByRole('status')).toHaveAttribute('data-placement', 'bottom');
  });
});
