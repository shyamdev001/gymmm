import { describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SheetDialog from './SheetDialog';

describe('sheets stacked on each other', () => {
  test('Escape closes only the sheet on top, even when nothing inside has focus', async () => {
    const closeOuter = vi.fn();
    const closeInner = vi.fn();
    render(<>
      <SheetDialog title="Diet plan for Ravi" onRequestClose={closeOuter}><input aria-label="Plan name" /></SheetDialog>
      <SheetDialog title="Paste text" onRequestClose={closeInner}><textarea aria-label="Text" /></SheetDialog>
    </>);
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);
    await userEvent.keyboard('{Escape}');
    expect(closeInner).toHaveBeenCalledTimes(1);
    expect(closeOuter).not.toHaveBeenCalled();
  });

  test('a tap on a blank part of the sheet keeps focus inside it', async () => {
    render(<SheetDialog title="Paste text" onRequestClose={() => {}}><p>Some words</p><textarea aria-label="Text" /></SheetDialog>);
    await userEvent.click(screen.getByText('Some words'));
    expect(screen.getByRole('dialog', { name: 'Paste text' }).contains(document.activeElement)).toBe(true);
  });
});
