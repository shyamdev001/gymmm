import { describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import GymInfoSection from './GymInfoSection';

const base = {
  name: 'Ironside Fitness', address: 'MG Road', phone: '9876500000', email: '',
  footer: { openingHours: { days: '', morningHours: '', eveningHours: '' }, paymentMethods: '', contactEmail: '', contactPhone: '' },
} as never;

describe('gym details and the feature switches stay apart', () => {
  test('a switch flipped elsewhere does not wipe gym details being typed', async () => {
    const props = { onSave: vi.fn(), onSavePayment: vi.fn(), isSaving: false };
    const { rerender } = render(<GymInfoSection gymInfo={base} {...props} />);
    const name = screen.getByLabelText('Gym name');
    await userEvent.clear(name);
    await userEvent.type(name, 'Ironside Strength');
    rerender(<GymInfoSection gymInfo={{ ...(base as object), features: { store: false } } as never} {...props} />);
    expect(screen.getByLabelText('Gym name')).toHaveValue('Ironside Strength');
  });

  test('saving gym details never sends the switches, so it cannot turn a feature back on', async () => {
    const onSave = vi.fn();
    render(<GymInfoSection gymInfo={{ ...(base as object), features: { store: true } } as never} onSave={onSave} onSavePayment={vi.fn()} isSaving={false} />);
    await userEvent.type(screen.getByLabelText('Gym name'), ' Club');
    await userEvent.click(screen.getByRole('button', { name: /save gym details/i }));
    expect(onSave).toHaveBeenCalled();
    expect(onSave.mock.calls[0][0]).not.toHaveProperty('features');
  });
});
