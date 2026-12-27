import { beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { json } from '../../../test/fetchMock';
import PlansSection from './PlansSection';

const confirm = vi.hoisted(() => ({ uiConfirm: vi.fn() }));
vi.mock('../../../store/useDialogStore', async (orig) => ({ ...(await orig<object>()), ...confirm }));

const fatLoss = { _id: 't1', type: 'diet', name: 'Fat loss · Veg', goal: 'Fat loss', summary: '1800 kcal', notes: '', sections: [{ title: 'Breakfast', time: '8 AM', items: ['Oats'] }] };
const split = { _id: 't2', type: 'workout', name: 'Beginner split', goal: '', summary: '4 days', notes: '', sections: [{ title: 'Day 1', items: ['Squats'] }] };

let listReply: () => Response;
let calls: { url: string; init: RequestInit }[];
beforeEach(() => {
  confirm.uiConfirm.mockReset();
  calls = [];
  listReply = () => json({ status: 'success', data: [fatLoss, split] });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    if (init.method === 'POST' || init.method === 'PUT') return json({ status: 'success', data: { _id: 't9' } });
    if (init.method === 'DELETE') return json({ status: 'success' });
    return listReply();
  }));
});

describe('Diet & workout plans', () => {
  test('lists plans of one kind at a time, each with named actions', async () => {
    render(<PlansSection />);
    expect(await screen.findByText('Fat loss · Veg')).toBeInTheDocument();
    expect(screen.queryByText('Beginner split')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Fat loss · Veg' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete Fat loss · Veg' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /workout plans/i }));
    expect(screen.getByRole('button', { name: /workout plans/i })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Beginner split')).toBeInTheDocument();
  });

  test('a failed load says so instead of "no plans yet"', async () => {
    listReply = () => json({ message: 'down' }, 500);
    render(<PlansSection />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/couldn’t load your plans/i);
    expect(screen.queryByText(/no diet plans yet/i)).not.toBeInTheDocument();
    listReply = () => json({ status: 'success', data: [fatLoss] });
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText('Fat loss · Veg')).toBeInTheDocument();
  });

  test('new plan: labelled fields, a missing name is pointed out in place, then it saves', async () => {
    render(<PlansSection />);
    await screen.findByText('Fat loss · Veg');
    await userEvent.click(screen.getByRole('button', { name: /new diet plan/i }));
    expect(screen.getByRole('heading', { level: 1, name: /new diet plan/i })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /save plan/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/give the plan a name/i);
    expect(calls.some((c) => c.init.method === 'POST')).toBe(false);

    await userEvent.type(screen.getByLabelText(/plan name/i), 'Muscle gain');
    await userEvent.type(screen.getAllByLabelText(/^item 1 in breakfast$/i)[0], '4 eggs');
    expect(screen.getByRole('button', { name: 'Move Breakfast up' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /save plan/i }));
    const post = calls.find((c) => c.init.method === 'POST')!;
    expect(JSON.parse(String(post.init.body))).toMatchObject({ name: 'Muscle gain', type: 'diet' });
  });

  test('leaving a plan with unsaved changes asks first', async () => {
    confirm.uiConfirm.mockResolvedValue(false);
    render(<PlansSection />);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Fat loss · Veg' }));
    await userEvent.type(screen.getByLabelText(/plan name/i), ' (new)');
    await userEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    expect(confirm.uiConfirm).toHaveBeenCalled();
    expect(screen.getByRole('heading', { level: 1, name: /edit plan/i })).toBeInTheDocument();
  });

  test('switching a new, untouched plan to workout gives workout days, not meals', async () => {
    render(<PlansSection />);
    await userEvent.click(await screen.findByRole('button', { name: /new diet plan/i }));
    await userEvent.click(screen.getByRole('button', { name: /^workout$/i }));
    expect(screen.queryByDisplayValue('Breakfast')).not.toBeInTheDocument();
    expect(screen.getByDisplayValue(/day 1/i)).toBeInTheDocument();
  });

  test('moving a meal keeps focus on its move button, so pressing again keeps moving it', async () => {
    render(<PlansSection />);
    await userEvent.click(await screen.findByRole('button', { name: /new diet plan/i }));
    await userEvent.click(screen.getByRole('button', { name: 'Move Lunch up' }));
    expect(screen.getByRole('button', { name: 'Move Lunch up' })).toHaveFocus();
  });

  test('deleting asks first, naming the plan', async () => {
    confirm.uiConfirm.mockResolvedValue(true);
    render(<PlansSection />);
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Fat loss · Veg' }));
    expect(confirm.uiConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringMatching(/fat loss · veg/i) }));
    expect(calls.find((c) => c.init.method === 'DELETE')?.url).toMatch(/\/api\/plans\/templates\/t1$/);
    expect(within(document.body).queryByText('Fat loss · Veg')).not.toBeInTheDocument();
  });
});
