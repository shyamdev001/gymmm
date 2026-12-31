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

describe('Enter in a field', () => {
  test('presses the main button in the footer', async () => {
    const save = vi.fn();
    render(
      <SheetDialog title="Rename plan" onRequestClose={() => {}}
        footer={<><button type="button">Cancel</button><button type="button" className="btn-primary" onClick={save}>Save</button></>}>
        <input aria-label="Plan name" />
      </SheetDialog>,
    );
    await userEvent.type(screen.getByLabelText('Plan name'), 'Gold{Enter}');
    expect(save).toHaveBeenCalledTimes(1);
  });

  test('never presses a red, destructive button', async () => {
    const remove = vi.fn();
    render(
      <SheetDialog title="Delete plan?" onRequestClose={() => {}}
        footer={<><button type="button">Keep it</button><button type="button" className="btn-danger" onClick={remove}>Delete plan</button></>}>
        <input aria-label="Type DELETE to confirm" />
      </SheetDialog>,
    );
    await userEvent.type(screen.getByLabelText('Type DELETE to confirm'), 'DELETE{Enter}');
    expect(remove).not.toHaveBeenCalled();
  });

  test('skips a disabled main button and leaves text areas alone', async () => {
    const save = vi.fn();
    render(
      <SheetDialog title="Note" onRequestClose={() => {}}
        footer={<button type="button" className="btn-primary" disabled onClick={save}>Save</button>}>
        <input aria-label="Title" />
        <textarea aria-label="Body" />
      </SheetDialog>,
    );
    await userEvent.type(screen.getByLabelText('Title'), 'Hi{Enter}');
    await userEvent.type(screen.getByLabelText('Body'), 'line{Enter}two');
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Body')).toHaveValue('line\ntwo');
  });
});
