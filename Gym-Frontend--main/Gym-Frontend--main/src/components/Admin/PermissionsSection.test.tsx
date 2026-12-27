import { beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEFAULT_ROLE_PERMISSIONS } from '../../utils/permissions';
import { confirmLeave } from '../../store/leaveGuard';
import PermissionsSection from './PermissionsSection';

const api = vi.hoisted(() => ({
  getPermissionsConfig: vi.fn(),
  saveRolePermissions: vi.fn(),
  saveStaffPermissions: vi.fn(),
}));
vi.mock('../../utils/apiClient', async (orig) => ({ ...(await orig<object>()), ...api }));
const confirm = vi.hoisted(() => ({ uiConfirm: vi.fn() }));
vi.mock('../../store/useDialogStore', async (orig) => ({ ...(await orig<object>()), ...confirm }));

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const config = () => ({
  data: {
    defaults: clone(DEFAULT_ROLE_PERMISSIONS),
    rolePermissions: clone(DEFAULT_ROLE_PERMISSIONS),
    staff: [
      { id: 'o1', name: 'Demo Owner', email: 'o@x.test', role: 'owner', isActive: true },
      { id: 'r1', name: 'Neha Joshi', email: 'n@x.test', role: 'receptionist', isActive: true, permissions: { useCustom: false, sections: [], actions: {} } },
    ],
  },
});

beforeEach(() => {
  api.getPermissionsConfig.mockReset().mockResolvedValue(config());
  api.saveRolePermissions.mockReset().mockResolvedValue({ data: {} });
  api.saveStaffPermissions.mockReset().mockResolvedValue({ data: {} });
  confirm.uiConfirm.mockReset();
});

const preview = () => screen.getByRole('list', { name: /their menu/i });

describe('Staff access: loading honestly', () => {
  test('a failed load says so and offers no Save, so defaults can never overwrite real settings', async () => {
    api.getPermissionsConfig.mockRejectedValueOnce(new Error('down'));
    render(<PermissionsSection />);
    expect(await screen.findByText(/couldn.t load staff access/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /save changes/i })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByRole('checkbox', { name: /revenue analytics/i })).toBeInTheDocument();
  });
});

describe('Staff access: role defaults', () => {
  test('ticking a page shows it in their menu, counts the change and saves it', async () => {
    render(<PermissionsSection />);
    const box = await screen.findByRole('checkbox', { name: /revenue analytics/i });
    expect(within(preview()).queryByText(/revenue analytics/i)).not.toBeInTheDocument();
    await userEvent.click(box);
    expect(within(preview()).getByText(/revenue analytics/i)).toBeInTheDocument();
    expect(screen.getByText((_, el) => el?.tagName === 'SPAN' && /^1 change not saved$/i.test(el.textContent || ''))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(api.saveRolePermissions).toHaveBeenCalledWith('receptionist', expect.arrayContaining(['revenue', 'members']), expect.any(Object));
    expect(await screen.findByText(/^saved\./i)).toBeInTheDocument();
  });

  test('switching to trainers with unsaved changes asks first, and staying keeps them', async () => {
    confirm.uiConfirm.mockResolvedValue(false);
    render(<PermissionsSection />);
    await userEvent.click(await screen.findByRole('checkbox', { name: /revenue analytics/i }));
    await userEvent.click(screen.getByRole('button', { name: /^trainers$/i }));
    expect(confirm.uiConfirm).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /^receptionists$/i })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('checkbox', { name: /revenue analytics/i })).toBeChecked();
  });

  test('an allowed action that needs a hidden page says so', async () => {
    render(<PermissionsSection />);
    await userEvent.click(await screen.findByRole('checkbox', { name: /^delete members/i }));
    expect(screen.queryByText(/delete members needs members directory/i)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: /members directory/i }));
    expect(screen.getByText(/delete members needs members directory/i)).toBeInTheDocument();
  });

  test('a failed save explains itself and keeps the changes', async () => {
    api.saveRolePermissions.mockRejectedValueOnce(new Error('Server said no'));
    render(<PermissionsSection />);
    await userEvent.click(await screen.findByRole('checkbox', { name: /revenue analytics/i }));
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/server said no/i);
    expect(screen.getByRole('checkbox', { name: /revenue analytics/i })).toBeChecked();
  });
});

describe('Staff access: one person', () => {
  test('a person follows their role until switched to custom, which is what gets saved', async () => {
    render(<PermissionsSection />);
    await userEvent.click(await screen.findByRole('button', { name: /one staff member/i }));
    expect(screen.getByRole('combobox', { name: /staff member/i })).toHaveValue('r1');
    expect(screen.queryByRole('option', { name: /demo owner/i })).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /revenue analytics/i })).toBeDisabled();

    await userEvent.click(screen.getByRole('radio', { name: /custom for neha/i }));
    const box = screen.getByRole('checkbox', { name: /revenue analytics/i });
    expect(box).toBeEnabled();
    await userEvent.click(box);
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(api.saveStaffPermissions).toHaveBeenCalledWith('r1', true, expect.arrayContaining(['revenue']), expect.any(Object));
  });
});

describe('Staff access: never saving onto the wrong target', () => {
  test('tabs are locked while a save runs, so a late reply can not land on another role', async () => {
    let finish: (v: unknown) => void = () => {};
    api.saveRolePermissions.mockReturnValueOnce(new Promise((r) => { finish = r; }));
    render(<PermissionsSection />);
    await userEvent.click(await screen.findByRole('checkbox', { name: /revenue analytics/i }));
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(screen.getByRole('button', { name: /^trainers$/i })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: /reports/i })).toBeDisabled();
    finish({ data: {} });
    expect(await screen.findByText(/^saved\./i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^trainers$/i })).toBeEnabled();
  });

  test('flipping someone to "Same as" and back brings back their own custom set', async () => {
    const c = config();
    c.data.staff[1].permissions = { useCustom: true, sections: ['attendance', 'expenses'] as string[], actions: {} } as never;
    api.getPermissionsConfig.mockResolvedValue(c);
    render(<PermissionsSection />);
    await userEvent.click(await screen.findByRole('button', { name: /one staff member/i }));
    expect(screen.getByRole('checkbox', { name: /^expenses/i })).toBeChecked();
    await userEvent.click(screen.getByRole('radio', { name: /same as receptionists/i }));
    expect(screen.getByRole('checkbox', { name: /^expenses/i })).not.toBeChecked();
    await userEvent.click(screen.getByRole('radio', { name: /custom for neha/i }));
    expect(screen.getByRole('checkbox', { name: /^expenses/i })).toBeChecked();
    expect(screen.getByText(/all saved/i)).toBeInTheDocument();
  });

  test('saving with no pages at all is refused with a way forward', async () => {
    render(<PermissionsSection />);
    await screen.findByRole('checkbox', { name: /revenue analytics/i });
    for (const box of screen.getAllByRole('checkbox')) if ((box as HTMLInputElement).checked) await userEvent.click(box);
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/at least one page/i);
    expect(api.saveRolePermissions).not.toHaveBeenCalled();
  });

  test('leaving through the sidebar asks about unsaved changes', async () => {
    confirm.uiConfirm.mockResolvedValue(false);
    render(<PermissionsSection />);
    expect(await confirmLeave()).toBe(true);
    await userEvent.click(await screen.findByRole('checkbox', { name: /revenue analytics/i }));
    expect(await confirmLeave()).toBe(false);
    expect(confirm.uiConfirm).toHaveBeenCalled();
  });
});
