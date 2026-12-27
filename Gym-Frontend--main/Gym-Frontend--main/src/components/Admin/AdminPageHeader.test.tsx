import { describe, expect, test } from 'vitest';
import { render, screen } from '@testing-library/react';
import { BarChart2 } from 'lucide-react';
import AdminPageHeader from './AdminPageHeader';

describe('Page header', () => {
  test('one page title, a summary line, actions beside it, and no decorative icon box', () => {
    const { container } = render(
      <AdminPageHeader icon={BarChart2} title="Reports" subtitle="Revenue over time." actions={<button type="button">Export</button>} />,
    );
    const h1 = screen.getByRole('heading', { level: 1, name: 'Reports' });
    expect(h1).toHaveAttribute('tabindex', '-1');
    expect(screen.getByText('Revenue over time.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export' })).toBeInTheDocument();
    expect(container.querySelector('svg')).toBeNull();
  });
});
