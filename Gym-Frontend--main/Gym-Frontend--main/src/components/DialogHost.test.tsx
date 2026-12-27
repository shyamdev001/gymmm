import { afterEach, describe, expect, test, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DialogHost from './DialogHost';
import SheetDialog from './Admin/SheetDialog';
import { uiConfirm, uiPrompt, useDialogStore } from '../store/useDialogStore';
import { useAuthStore } from '../store/useAuthStore';

afterEach(() => {
  act(() => useDialogStore.setState({ active: null, queue: [] }));
});

const ask = <T,>(fn: () => Promise<T>) => {
  let p!: Promise<T>;
  act(() => { p = fn(); });
  return p;
};

describe('confirm and prompt boxes', () => {
  test('a confirm shows its question; Confirm answers yes and closes it', async () => {
    render(<DialogHost />);
    const answer = ask(() => uiConfirm({ title: 'Renew Ravi?', message: 'Adds 3 months from today.', confirmLabel: 'Renew' }));
    const box = await screen.findByRole('alertdialog', { name: 'Renew Ravi?' });
    expect(box).toHaveTextContent('Adds 3 months from today.');
    expect(within(box).getByRole('button', { name: 'Renew' })).toHaveFocus();
    await userEvent.click(within(box).getByRole('button', { name: 'Renew' }));
    await expect(answer).resolves.toBe(true);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  test('a risky confirm starts on Cancel, and Escape answers no', async () => {
    render(<DialogHost />);
    const answer = ask(() => uiConfirm({ title: 'Delete this member?', message: 'This cannot be undone.', confirmLabel: 'Delete', tone: 'danger' }));
    const box = await screen.findByRole('alertdialog', { name: 'Delete this member?' });
    await waitFor(() => expect(within(box).getByRole('button', { name: 'Cancel' })).toHaveFocus());
    await userEvent.keyboard('{Escape}');
    await expect(answer).resolves.toBe(false);
  });

  test('a prompt starts in its field, checks the value, then answers with it', async () => {
    render(<DialogHost />);
    const answer = ask(() => uiPrompt({
      title: 'Amount received', label: 'Amount', defaultValue: '500',
      validate: (v) => (Number(v) > 0 ? null : 'Type an amount above zero.'),
    }));
    const field = await screen.findByLabelText('Amount');
    await waitFor(() => expect(field).toHaveFocus());
    await userEvent.clear(field);
    await userEvent.type(field, '0{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('Type an amount above zero.');
    expect(field).toHaveAccessibleDescription('Type an amount above zero.');
    await userEvent.clear(field);
    await userEvent.type(field, '1200{Enter}');
    await expect(answer).resolves.toBe('1200');
  });

  test('a password can be shown and hidden', async () => {
    render(<DialogHost />);
    ask(() => uiPrompt({ title: 'Your password', label: 'Password', inputType: 'password' }));
    const field = await screen.findByLabelText('Password');
    expect(field).toHaveAttribute('type', 'password');
    await userEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(field).toHaveAttribute('type', 'text');
  });

  test('over an open sheet, Escape closes only the question on top', async () => {
    const closeSheet = vi.fn();
    render(<>
      <SheetDialog title="Edit member" onRequestClose={closeSheet}><input aria-label="Name" /></SheetDialog>
      <DialogHost />
    </>);
    const answer = ask(() => uiConfirm({ title: 'Discard changes?', message: 'Your edits will be lost.' }));
    await screen.findByRole('alertdialog', { name: 'Discard changes?' });
    await userEvent.keyboard('{Escape}');
    await expect(answer).resolves.toBe(false);
    expect(closeSheet).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Edit member' })).toBeInTheDocument();
  });

  test('a confirm is read out with its consequences, not just its title', async () => {
    render(<DialogHost />);
    ask(() => uiConfirm({ title: 'Delete this member?', subtitle: 'Ravi Kumar', message: 'This cannot be undone.', tone: 'danger' }));
    const box = await screen.findByRole('alertdialog', { name: 'Delete this member?' });
    expect(box).toHaveAccessibleDescription(/Ravi Kumar.*This cannot be undone\./);
  });

  test('while the staff sign-in has expired, a question waits instead of hiding behind the sign-in box', async () => {
    act(() => useAuthStore.setState({ sessionExpired: true }));
    render(<DialogHost />);
    const answer = ask(() => uiConfirm({ title: 'Save changes?', message: 'x' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    act(() => useAuthStore.setState({ sessionExpired: false }));
    await userEvent.click(within(await screen.findByRole('alertdialog', { name: 'Save changes?' })).getByRole('button', { name: 'Confirm' }));
    await expect(answer).resolves.toBe(true);
  });

  test('questions asked together come one after another', async () => {
    render(<DialogHost />);
    const first = ask(() => uiConfirm({ title: 'First?', message: 'a' }));
    const second = ask(() => uiConfirm({ title: 'Second?', message: 'b', confirmLabel: 'Yes, second' }));
    await userEvent.click(within(await screen.findByRole('alertdialog', { name: 'First?' })).getByRole('button', { name: 'Confirm' }));
    await expect(first).resolves.toBe(true);
    const next = await screen.findByRole('alertdialog', { name: 'Second?' });
    await waitFor(() => expect(within(next).getByRole('button', { name: 'Yes, second' })).toHaveFocus());
    await userEvent.click(within(next).getByRole('button', { name: 'Cancel' }));
    await expect(second).resolves.toBe(false);
  });
});
