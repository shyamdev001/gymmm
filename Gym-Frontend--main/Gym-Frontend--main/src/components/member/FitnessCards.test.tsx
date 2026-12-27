import { afterEach, describe, expect, test, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { json } from '../../test/fetchMock';
import MemberMeasurementsCard from '../MemberMeasurementsCard';
import MemberMealScannerCard from '../MemberMealScannerCard';
import MemberPlansCard, { MEMBER_PLANS_CACHE_KEY } from '../MemberPlansCard';
import MemberBodyAnalyzerCard from '../MemberBodyAnalyzerCard';
import MemberHabitsCard from '../MemberHabitsCard';

type Handler = (url: string, init: RequestInit) => Response | undefined;
const calls: Array<{ url: string; method: string }> = [];
const serve = (handler: Handler) => {
  calls.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url: String(url), method: (init.method || 'GET').toUpperCase() });
    return handler(String(url), init) ?? json({ status: 'error', message: 'not used' }, 404);
  }));
};
const noop = () => {};

afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); });

describe('progress log', () => {
  const entry = { _id: 'm1', recordedAt: '2026-12-01T05:00:00.000Z', weightKg: 72.5, bodyFatPct: 18, waistCm: 82, chestCm: null, armsCm: null };

  test('with no entries it says so and the log form has labelled fields', async () => {
    serve((u) => (u.includes('/api/member/measurements') ? json({ status: 'success', data: [] }) : undefined));
    render(<MemberMeasurementsCard token="t" onUnauthorized={noop} />);
    expect(await screen.findByText(/no entries yet/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /log progress/i }));
    const dialog = await screen.findByRole('dialog', { name: /log your progress/i });
    expect(within(dialog).getByLabelText(/^weight/i)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^waist/i)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^note/i)).toBeInTheDocument();
  });

  test('entries are a list, and deleting one asks first', async () => {
    serve((u, init) => {
      if (u.includes('/api/member/measurements/m1') && init.method === 'DELETE') return json({ status: 'success' });
      if (u.includes('/api/member/measurements')) return json({ status: 'success', data: [entry] });
      return undefined;
    });
    render(<MemberMeasurementsCard token="t" onUnauthorized={noop} />);
    const list = await screen.findByRole('list', { name: /your entries/i });
    expect(within(list).getByText(/72\.5 kg/)).toBeInTheDocument();
    await userEvent.click(within(list).getByRole('button', { name: /delete the entry from 01\/12\/2026/i }));
    const confirm = await screen.findByRole('dialog', { name: /delete this entry/i });
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    await userEvent.click(within(confirm).getByRole('button', { name: /^delete$/i }));
    await vi.waitFor(() => expect(calls.some((c) => c.method === 'DELETE')).toBe(true));
  });
});

describe('progress log, more', () => {
  test('an entry without weight does not blank the numbers that need weight', async () => {
    const older = { _id: 'm1', recordedAt: '2026-11-01T05:00:00.000Z', weightKg: 72, bodyFatPct: null, waistCm: 82, chestCm: null, armsCm: null };
    const newer = { _id: 'm2', recordedAt: '2026-12-01T05:00:00.000Z', weightKg: null, bodyFatPct: null, waistCm: 80, chestCm: null, armsCm: null };
    serve((u) => (u.includes('/api/member/measurements') ? json({ status: 'success', data: [newer, older] }) : undefined));
    const onMetrics = vi.fn();
    render(<MemberMeasurementsCard token="t" onUnauthorized={noop} onMetricsUpdated={onMetrics} />);
    await vi.waitFor(() => expect(onMetrics).toHaveBeenCalledWith(expect.objectContaining({ weightKg: 72, waistCm: 80 })));
  });

  test('what was typed is still there after closing the form without saving', async () => {
    serve((u) => (u.includes('/api/member/measurements') ? json({ status: 'success', data: [] }) : undefined));
    render(<MemberMeasurementsCard token="t" onUnauthorized={noop} />);
    await screen.findByText(/no entries yet/i);
    await userEvent.click(screen.getByRole('button', { name: /log progress/i }));
    await userEvent.type(await screen.findByLabelText(/^weight/i), '71.2');
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('button', { name: /log progress/i }));
    expect(await screen.findByLabelText(/^weight/i)).toHaveValue(71.2);
  });
});

describe('meal log', () => {
  test('reaching the protein goal ticks it under Today straight away', async () => {
    serve((u) => (u.includes('/api/member/meal-scan')
      ? json({ status: 'success', data: { mode: 'smart-engine', mealName: 'Big meal', calories: 900, proteinGrams: 95, carbsGrams: 60, fatGrams: 30, verdict: '', proteinTip: '', suggestedSupplement: null } })
      : undefined));
    render(<><MemberHabitsCard waterTarget={8} proteinGrams={90} /><MemberMealScannerCard token="t" proteinTargetGrams={90} onUnauthorized={noop} /></>);
    const goal = screen.getByRole('checkbox', { name: /protein goal/i });
    expect(goal).not.toBeChecked();
    await userEvent.type(screen.getByLabelText(/what did you eat/i), 'chicken and rice');
    await userEvent.click(screen.getByRole('button', { name: /^log meal$/i }));
    await vi.waitFor(() => expect(goal).toBeChecked());
  });

  test('the meal field is labelled and a logged meal adds to today\'s protein', async () => {
    serve((u) => (u.includes('/api/member/meal-scan')
      ? json({ status: 'success', data: { mode: 'smart-engine', mealName: 'Paneer roti', calories: 420, proteinGrams: 22, carbsGrams: 40, fatGrams: 14, verdict: 'Good protein', proteinTip: '', suggestedSupplement: null } })
      : undefined));
    render(<MemberMealScannerCard token="t" proteinTargetGrams={90} onUnauthorized={noop} />);
    expect(screen.getByText(/0 of 90 g protein today/i)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/what did you eat/i), '3 roti + paneer');
    await userEvent.click(screen.getByRole('button', { name: /^log meal$/i }));
    expect(await screen.findByText(/22 of 90 g protein today/i)).toBeInTheDocument();
    const facts = screen.getByRole('region', { name: /paneer roti/i });
    expect(within(facts).getByText('420')).toBeInTheDocument();
  });
});

describe('gym plan', () => {
  const plans = [
    { type: 'diet', name: 'Lean diet', sections: [{ title: 'Breakfast', time: '8 am', items: ['2 eggs', 'Oats'] }], assignedAt: '2026-12-01T00:00:00.000Z' },
    { type: 'workout', name: 'Push pull legs', sections: [{ title: 'Monday', items: ['Bench press'] }], assignedAt: '2026-12-01T00:00:00.000Z' },
  ];

  test('diet and workout switch, sections open, and items tick as checkboxes', async () => {
    localStorage.setItem(MEMBER_PLANS_CACHE_KEY, JSON.stringify(plans));
    serve((u) => (u.includes('/api/member/plans') ? json({ status: 'success', data: plans }) : undefined));
    render(<MemberPlansCard token="t" onUnauthorized={noop} />);
    expect(await screen.findByRole('button', { name: /^diet$/i })).toHaveAttribute('aria-pressed', 'true');
    const section = screen.getByRole('button', { name: /breakfast/i });
    expect(section).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(section);
    expect(section).toHaveAttribute('aria-expanded', 'true');
    const eggs = screen.getByRole('checkbox', { name: '2 eggs' });
    await userEvent.click(eggs);
    expect(eggs).toBeChecked();
    await userEvent.click(screen.getByRole('button', { name: /^workout$/i }));
    expect(screen.getByRole('button', { name: /^workout$/i })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /monday/i })).toBeInTheDocument();
  });
});

describe('body numbers and coach', () => {
  test('numbers read as a list, editing opens a labelled form, and the coach chat is labelled', async () => {
    serve(() => undefined);
    render(
      <MemberBodyAnalyzerCard token="t" heightCm={175} age={28} gender="Male" fitnessGoal="maintain" monthlyDays={6}
        latestMetrics={{ weightKg: 72 }} onUnauthorized={noop} onProfileUpdated={noop} />,
    );
    const numbers = screen.getByRole('region', { name: /your numbers/i });
    expect(within(numbers).getByText(/body mass index/i)).toBeInTheDocument();
    expect(within(numbers).getByText('23.5')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /edit height, age and goal/i }));
    const dialog = await screen.findByRole('dialog', { name: /height, age and goal/i });
    expect(within(dialog).getByLabelText(/^height/i)).toHaveValue(175);
    expect(within(dialog).getByLabelText(/^age/i)).toHaveValue(28);
    expect(within(dialog).getByRole('radio', { name: /stay where i am/i })).toBeChecked();
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('log', { name: /conversation with your coach/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/ask your coach/i)).toBeInTheDocument();
  });
});
