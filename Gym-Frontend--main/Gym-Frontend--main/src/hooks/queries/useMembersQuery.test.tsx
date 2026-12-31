import { afterEach, expect, test, vi } from 'vitest';
import React from 'react';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import { mockFetch, json } from '../../test/fetchMock';
import { useMembersQuery, MEMBERS_STALE_MS } from './useMembersQuery';

afterEach(() => vi.unstubAllGlobals());

test('the heavy member list is not refetched on window focus and stays fresh 5 minutes', async () => {
  const calls = mockFetch(json({ status: 'success', data: { users: [{ _id: 'u1', name: 'Asha' }] } }));
  // Focus refetch on and instantly stale by default: only the member query's own options stop it
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 0, refetchOnWindowFocus: true, retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useMembersQuery(), { wrapper });
  await waitFor(() => expect(result.current.data).toHaveLength(1));
  expect(MEMBERS_STALE_MS).toBe(5 * 60 * 1000);
  const before = calls.length;
  act(() => { focusManager.setFocused(false); focusManager.setFocused(true); });
  await new Promise((r) => setTimeout(r, 20));
  expect(calls.length).toBe(before);
  focusManager.setFocused(undefined);
});
