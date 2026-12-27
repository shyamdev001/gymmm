import { beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MemberPlansPanel from './MemberPlansPanel';

const confirm = vi.hoisted(() => ({ uiConfirm: vi.fn() }));
vi.mock('../../../store/useDialogStore', async (orig) => ({ ...(await orig<object>()), ...confirm }));

const api = vi.hoisted(() => ({
  getMemberPlansAdmin: vi.fn(),
  listPlanTemplates: vi.fn(),
  assignMemberPlan: vi.fn(),
  removeMemberPlan: vi.fn(),
  downloadPlanPdfAdmin: vi.fn(),
}));
vi.mock('../../../utils/planApi', async (orig) => ({ ...(await orig<object>()), ...api }));

const fatLoss = { _id: 't1', type: 'diet', name: 'Fat loss · Veg', goal: 'Fat loss', summary: '1800 kcal', notes: '', attachment: null,
  sections: [{ title: 'Breakfast', time: '8 AM', items: ['Oats'] }] };
const split = { _id: 'p2', type: 'workout', name: 'Beginner split', goal: '', summary: '', notes: '', attachment: null,
  sections: [{ title: 'Day 1', items: ['Squats'] }], assignedAt: '2026-12-01T00:00:00.000Z', validTill: null };

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  confirm.uiConfirm.mockReset();
  api.getMemberPlansAdmin.mockResolvedValue({ active: [split] });
  api.listPlanTemplates.mockResolvedValue([fatLoss]);
  api.assignMemberPlan.mockResolvedValue({});
});

const panel = () => render(<MemberPlansPanel userId="u1" memberName="Ravi Kumar" memberEmail="ravi@example.test" endDate="2027-03-01T00:00:00.000Z" />);

describe('a member\'s diet and workout plans', () => {
  test('giving a plan opens a named window with labelled fields, starting from a template', async () => {
    panel();
    await userEvent.click(await screen.findByRole('button', { name: /give a diet plan/i }));
    const box = await screen.findByRole('dialog', { name: /diet plan for ravi kumar/i });
    await waitFor(() => expect(within(box).getByLabelText(/start from a template/i)).not.toBeDisabled());
    await userEvent.selectOptions(within(box).getByLabelText(/start from a template/i), 't1');
    expect(within(box).getByLabelText(/^plan name/i)).toHaveValue('Fat loss · Veg');
    expect(within(box).getByLabelText(/valid till/i)).toHaveValue('2027-03-01');
    await userEvent.click(within(box).getByRole('button', { name: /give this plan/i }));
    await waitFor(() => expect(api.assignMemberPlan).toHaveBeenCalledTimes(1));
    expect(api.assignMemberPlan.mock.calls[0][0]).toBe('u1');
    expect(api.assignMemberPlan.mock.calls[0][1]).toMatchObject({ type: 'diet', name: 'Fat loss · Veg', notify: true });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    // the button that opened it is gone (the plan now shows), so focus lands on the section, not the page
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Diet and workout' })).toHaveFocus());
  });

  test('closing an untouched window just closes it', async () => {
    panel();
    await userEvent.click(await screen.findByRole('button', { name: /give a diet plan/i }));
    await screen.findByRole('dialog', { name: /diet plan for ravi kumar/i });
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(confirm.uiConfirm).not.toHaveBeenCalled();
  });

  test('closing after changes asks first, and keeps the work when the answer is no', async () => {
    confirm.uiConfirm.mockResolvedValue(false);
    panel();
    await userEvent.click(await screen.findByRole('button', { name: /give a diet plan/i }));
    const box = await screen.findByRole('dialog', { name: /diet plan for ravi kumar/i });
    await userEvent.type(within(box).getByLabelText(/^plan name/i), 'Bulk');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(confirm.uiConfirm).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('dialog', { name: /diet plan for ravi kumar/i })).toBeInTheDocument();
    expect(within(box).getByLabelText(/^plan name/i)).toHaveValue('Bulk');
  });

  test('a plan that cannot be saved stays open and says why', async () => {
    panel();
    await userEvent.click(await screen.findByRole('button', { name: /give a diet plan/i }));
    const box = await screen.findByRole('dialog', { name: /diet plan for ravi kumar/i });
    await userEvent.click(within(box).getByRole('button', { name: /give this plan/i }));
    expect(await within(box).findByRole('alert')).toHaveTextContent(/give the plan a name/i);
    expect(api.assignMemberPlan).not.toHaveBeenCalled();
  });

  test('the plan actions are full-size and named', async () => {
    panel();
    await screen.findByText('Beginner split');
    for (const name of [/change the workout plan/i, /remove the workout plan/i, /download the workout plan/i]) {
      const b = screen.getByRole('button', { name });
      expect(b.className).toMatch(/min-h-11/);
    }
  });
});
