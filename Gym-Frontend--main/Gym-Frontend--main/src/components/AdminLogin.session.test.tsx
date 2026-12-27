import { describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { json } from '../test/fetchMock';

const renderLogin = async () => {
  vi.resetModules();
  const { default: AdminLogin } = await import('./AdminLogin');
  const { useAuthStore } = await import('../store/useAuthStore');
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/admin/login']}>
        <Routes>
          <Route path="/admin/login" element={<AdminLogin onLogin={() => {}} />} />
          <Route path="/admin" element={<p>panel</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return useAuthStore;
};

describe('opening the login page (the installed admin app starts there)', () => {
  test('a still-valid login cookie goes straight to the panel instead of signing out', async () => {
    localStorage.setItem('admin_session', '1');
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      String(url).endsWith('/api/auth/verify')
        ? json({ status: 'success', staff: { id: '1', name: 'O', role: 'owner' } })
        : json({ status: 'success', data: {} })));
    const store = await renderLogin();
    expect(await screen.findByText('panel')).toBeInTheDocument();
    expect(store.getState().isAuthenticated).toBe(true);
    expect(localStorage.getItem('admin_session')).toBe('1');
  });

  test('an expired cookie stays on the login form', async () => {
    localStorage.setItem('admin_session', '1');
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      String(url).endsWith('/api/auth/verify') ? json({ message: 'expired' }, 401) : json({ status: 'success', data: {} })));
    const store = await renderLogin();
    await vi.waitFor(() => expect(store.getState().isAuthenticated).toBe(false));
    expect(screen.queryByText('panel')).not.toBeInTheDocument();
    expect(localStorage.getItem('admin_session')).toBeNull();
  });
});

describe('signing in keeps you signed in after a reload', () => {
  test('the sign-in request lets the browser store the login cookie (API on another origin)', async () => {
    localStorage.removeItem('admin_session');
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) =>
      String(url).endsWith('/api/auth/login')
        ? json({ status: 'success', token: 't', staff: { id: '1', name: 'O', email: 'o@x.test', role: 'owner' } })
        : json({ status: 'success', data: {} }));
    vi.stubGlobal('fetch', fetchMock);
    await renderLogin();
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: 'o@x.test' } });
    fireEvent.change(screen.getByLabelText(/^password/i), { target: { value: 'pw-for-test' } });
    fireEvent.click(screen.getByRole('button', { name: /^sign in$/i }));
    await vi.waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/api/auth/login'))).toBe(true));
    const [, init] = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/api/auth/login'))!;
    expect(init?.credentials).toBe('include');
  });
});
