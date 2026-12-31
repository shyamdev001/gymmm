import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { json } from '../../test/fetchMock';
import { useAuthStore } from '../../store/useAuthStore';
import MembersSection from './MembersSection';

type Props = React.ComponentProps<typeof MembersSection>;
const setup = (over: Partial<Props> = {}) => {
  const props: Props = {
    users: [], searchTerm: '', onSearchTermChange: vi.fn(), activeTab: 'all', onActiveTabChange: vi.fn(),
    isRefreshing: false, isDownloadingPDF: false, loadingStates: {}, isDeleting: {}, getAmountPaid: () => '₹0',
    onFetchUsers: vi.fn(), onOpenAddMember: vi.fn(), onSelectUser: vi.fn(), onEditUser: vi.fn(), onNotifyUser: vi.fn(),
    onPrintThermal: vi.fn(), onShowConfirm: vi.fn(), ...over,
  };
  render(<MembersSection {...props} />);
  return props;
};

beforeEach(() => { vi.stubGlobal('fetch', vi.fn(async () => json({ status: 'success', data: {} }))); });
afterEach(() => { vi.unstubAllGlobals(); sessionStorage.clear(); useAuthStore.setState({ staff: null }); });

describe('Members list', () => {
  test('a failed load says so with Retry, not "No members yet"', async () => {
    const props = setup({ loadError: true });
    expect(screen.getAllByText(/members didn.t load/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/no members yet/i)).not.toBeInTheDocument();
    await userEvent.click(screen.getAllByRole('button', { name: /retry/i })[0]);
    expect(props.onFetchUsers).toHaveBeenCalled();
  });

  test('an empty gym still offers to add the first member', () => {
    setup();
    expect(screen.getAllByText(/no members yet/i).length).toBeGreaterThan(0);
  });

  test('no Add member button for staff who cannot add members', () => {
    setup({ onOpenAddMember: undefined });
    expect(screen.queryByRole('button', { name: /add member/i })).not.toBeInTheDocument();
  });
});
