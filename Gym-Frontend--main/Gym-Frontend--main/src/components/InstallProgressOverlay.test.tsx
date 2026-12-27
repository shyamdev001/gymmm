import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import InstallProgressOverlay, { notifyInstallAccepted } from './InstallProgressOverlay';

vi.mock('../hooks/useBrand', () => ({ useBrand: () => ({ logoUrl: '' }) }));

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
afterEach(() => { vi.useRealTimers(); });

const opener = () => {
  const b = document.createElement('button');
  b.textContent = 'Install';
  document.body.appendChild(b);
  b.focus();
  return b;
};

describe('install overlay', () => {
  test('takes focus, confirms the install, and gives focus back when closed', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const btn = opener();
    render(<InstallProgressOverlay />);
    act(() => notifyInstallAccepted('/member', 'Ironside Member'));
    const dialog = await screen.findByRole('dialog', { name: /installing ironside member/i });
    expect(dialog).toContainElement(document.activeElement as HTMLElement);

    act(() => { window.dispatchEvent(new Event('appinstalled')); vi.advanceTimersByTime(3000); });
    expect(await screen.findByRole('dialog', { name: /ironside member is installed/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /got it/i })).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(btn).toHaveFocus();
    btn.remove();
  });

  test('when the phone never confirms, it says where to find the app instead of claiming success', async () => {
    render(<InstallProgressOverlay />);
    act(() => notifyInstallAccepted('/member', 'Ironside Member'));
    await screen.findByRole('dialog');
    expect(screen.queryByRole('button', { name: /close/i })).not.toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(6000); });
    expect(screen.getByRole('button', { name: /close/i })).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(20000); });
    expect(screen.getByRole('dialog', { name: /open it from your home screen/i })).toBeInTheDocument();
    expect(screen.queryByText(/is installed/i)).not.toBeInTheDocument();
  });
});
