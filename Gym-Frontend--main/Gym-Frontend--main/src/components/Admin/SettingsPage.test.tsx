import { describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SettingsPage from './SettingsPage';

const sections = [
  { id: 'plans', label: 'Plans and prices', node: <h2 tabIndex={-1}>Plans and prices</h2> },
  { id: 'gym', label: 'Gym details', node: <h2 tabIndex={-1}>Gym details</h2> },
];

describe('Settings page', () => {
  test('while loading: a status, no sections', () => {
    render(<SettingsPage state="loading" onRetry={() => {}} sections={sections} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/loading settings/i);
    expect(screen.queryByRole('heading', { name: 'Gym details' })).not.toBeInTheDocument();
  });

  test('a failed load says so and can be retried', async () => {
    const retry = vi.fn();
    render(<SettingsPage state="error" onRetry={retry} sections={sections} />);
    expect(screen.getByRole('alert')).toHaveTextContent(/couldn’t load settings/i);
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(retry).toHaveBeenCalled();
  });

  test('the page index jumps to a section and moves focus to its heading', async () => {
    Element.prototype.scrollIntoView = vi.fn();
    render(<SettingsPage state="ready" onRetry={() => {}} sections={sections} />);
    expect(screen.getByRole('navigation', { name: /on this page/i })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: 'Gym details' }));
    expect(screen.getByRole('heading', { name: 'Gym details' })).toHaveFocus();
  });
});
