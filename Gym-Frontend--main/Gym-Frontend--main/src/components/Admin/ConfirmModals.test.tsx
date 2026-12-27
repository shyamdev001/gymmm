import { describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfirmActionPopup, LogoutModal } from './ConfirmModals';

const hidden = { visible: false, action: null, userId: null, name: '' } as const;

describe('Sign out', () => {
  test('asks plainly and signs out only on the button', async () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();
    render(<LogoutModal isOpen onClose={onClose} onConfirm={onConfirm} />);
    expect(screen.getByRole('dialog', { name: /sign out\?/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^sign out$/i })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: /^sign out$/i }));
    expect(onConfirm).toHaveBeenCalled();
  });

  test('renders nothing when closed', () => {
    const { container } = render(<LogoutModal isOpen={false} onClose={() => {}} onConfirm={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('Delete a member', () => {
  test('is a real dialog, says what each reason does to revenue, and passes the choice on', async () => {
    const onProceed = vi.fn();
    render(<ConfirmActionPopup confirmAction={{ visible: true, action: 'delete', userId: 'u1', name: 'Asha Rao' }} onCancel={() => {}} onProceed={onProceed} />);
    expect(screen.getByRole('dialog', { name: /delete asha rao\?/i })).toBeInTheDocument();
    expect(screen.getByText(/can.t be undone/i)).toBeInTheDocument();
    const left = screen.getByRole('radio', { name: /they left the gym/i });
    expect(left).toBeChecked();
    expect(left).toHaveAccessibleDescription(/stays in revenue/i);
    await userEvent.click(screen.getByRole('radio', { name: /by mistake/i }));
    await userEvent.click(screen.getByRole('button', { name: /delete member/i }));
    expect(onProceed).toHaveBeenCalledWith('mistake');
  });

  test('the reason starts at "left" each time it opens', async () => {
    const { rerender } = render(<ConfirmActionPopup confirmAction={{ visible: true, action: 'delete', userId: 'u1', name: 'A' }} onCancel={() => {}} onProceed={() => {}} />);
    await userEvent.click(screen.getByRole('radio', { name: /by mistake/i }));
    rerender(<ConfirmActionPopup confirmAction={hidden} onCancel={() => {}} onProceed={() => {}} />);
    rerender(<ConfirmActionPopup confirmAction={{ visible: true, action: 'delete', userId: 'u2', name: 'B' }} onCancel={() => {}} onProceed={() => {}} />);
    expect(screen.getByRole('radio', { name: /they left the gym/i })).toBeChecked();
  });
});

describe('Confirm a payment', () => {
  test('names the member, and Cancel and Escape do nothing else', async () => {
    const onProceed = vi.fn();
    const onCancel = vi.fn();
    render(<ConfirmActionPopup confirmAction={{ visible: true, action: 'approve', userId: 'u1', name: 'Asha Rao' }} onCancel={onCancel} onProceed={onProceed} />);
    expect(screen.getByRole('dialog', { name: /mark asha rao.s payment as received\?/i })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('button', { name: /cancel/i }));
    expect(onCancel).toHaveBeenCalledTimes(2);
    await userEvent.click(screen.getByRole('button', { name: /payment received/i }));
    expect(onProceed).toHaveBeenCalledWith(undefined);
  });
});
