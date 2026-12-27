import { beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ContactInquiry } from '../../utils/apiClient';

const api = vi.hoisted(() => ({
  getContactInquiries: vi.fn(),
  updateInquiry: vi.fn(),
  deleteInquiry: vi.fn(),
  createLead: vi.fn(),
}));
const confirm = vi.hoisted(() => ({ uiConfirm: vi.fn() }));

vi.mock('../../utils/apiClient', async (orig) => ({ ...(await orig<object>()), ...api }));
vi.mock('../../store/useDialogStore', async (orig) => ({ ...(await orig<object>()), ...confirm }));
vi.mock('../../hooks/useBrand', () => ({ useBrand: () => ({ name: 'Ironside Fitness' }) }));
vi.mock('../../store/useAuthStore', async (orig) => ({ ...(await orig<object>()), useHasAction: () => true }));

import InboxSection from './InboxSection';

const lead = (over: Partial<ContactInquiry>): ContactInquiry => ({
  _id: 'a', name: 'Meera Joshi', email: '', phone: '9876543210', subject: 'Membership inquiry',
  message: 'Do you have evening batches?', status: 'unread', source: 'website',
  adminNote: '', followUpAt: null, createdAt: new Date().toISOString(), ...over,
});
const counts = { all: 2, unread: 1, read: 1, replied: 0, joined: 0, closed: 0, followUpDue: 0 };

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  confirm.uiConfirm.mockReset();
  api.updateInquiry.mockImplementation(async (id: string, patch: object) => ({ ...lead({ _id: id }), ...patch }));
});

describe('inbox: loading honestly', () => {
  test('a failed load says so and offers to try again, instead of "nothing here"', async () => {
    api.getContactInquiries.mockRejectedValueOnce(new Error('network'));
    render(<InboxSection />);
    expect(await screen.findByText(/couldn.t load inquiries/i)).toBeInTheDocument();
    expect(screen.queryByText(/no inquiries/i)).not.toBeInTheDocument();
    api.getContactInquiries.mockResolvedValue({ items: [lead({})], counts });
    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByRole('button', { name: /meera joshi/i })).toBeInTheDocument();
  });
});

describe('inbox: reading and replying', () => {
  test('opening a new inquiry marks it seen', async () => {
    api.getContactInquiries.mockResolvedValue({ items: [lead({})], counts });
    render(<InboxSection />);
    await userEvent.click(await screen.findByRole('button', { name: /meera joshi/i }));
    expect(api.updateInquiry).toHaveBeenCalledWith('a', { status: 'read' });
    expect(await screen.findByRole('heading', { name: 'Meera Joshi' })).toBeInTheDocument();
  });

  test('WhatsApp is offered only for a number WhatsApp can open', async () => {
    api.getContactInquiries.mockResolvedValue({
      items: [lead({ status: 'read' }), lead({ _id: 'b', name: 'Kabir Rao', phone: '12345', status: 'read' })],
      counts,
    });
    render(<InboxSection />);
    await userEvent.click(await screen.findByRole('button', { name: /meera joshi/i }));
    expect(screen.getByRole('link', { name: /whatsapp/i })).toHaveAttribute('href', expect.stringContaining('wa.me/919876543210'));
    await userEvent.click(screen.getByRole('button', { name: /kabir rao/i }));
    expect(screen.queryByRole('link', { name: /whatsapp/i })).not.toBeInTheDocument();
  });

  test('a half-written note is not lost by opening another inquiry', async () => {
    api.getContactInquiries.mockResolvedValue({
      items: [lead({ status: 'read' }), lead({ _id: 'b', name: 'Kabir Rao', status: 'read' })],
      counts,
    });
    confirm.uiConfirm.mockResolvedValue(false);
    render(<InboxSection />);
    await userEvent.click(await screen.findByRole('button', { name: /meera joshi/i }));
    await userEvent.type(screen.getByLabelText(/staff note/i), 'Visiting Saturday');
    await userEvent.click(screen.getByRole('button', { name: /kabir rao/i }));
    expect(confirm.uiConfirm).toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Meera Joshi' })).toBeInTheDocument();
    expect(screen.getByLabelText(/staff note/i)).toHaveValue('Visiting Saturday');
  });
});

describe('inbox: adding a lead', () => {
  test('missing details are explained next to the fields, and nothing is sent', async () => {
    api.getContactInquiries.mockResolvedValue({ items: [], counts });
    render(<InboxSection />);
    await userEvent.click(await screen.findByRole('button', { name: /add lead/i }));
    const dialog = screen.getByRole('dialog', { name: /add a lead/i });
    await userEvent.click(within(dialog).getByRole('button', { name: /^add lead$/i }));
    expect(within(dialog).getByText(/enter their name/i)).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText(/^name/i), 'Ravi');
    await userEvent.click(within(dialog).getByRole('button', { name: /^add lead$/i }));
    expect(within(dialog).getByText(/add a phone number or an email/i)).toBeInTheDocument();
    expect(api.createLead).not.toHaveBeenCalled();
  });

  test('Escape closes the form when nothing was typed', async () => {
    api.getContactInquiries.mockResolvedValue({ items: [], counts });
    render(<InboxSection />);
    await userEvent.click(await screen.findByRole('button', { name: /add lead/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('inbox: the open inquiry stays true to the server', () => {
  test('adding a lead asks before dropping an unsaved note', async () => {
    api.getContactInquiries.mockResolvedValue({ items: [lead({ status: 'read' })], counts });
    confirm.uiConfirm.mockResolvedValue(false);
    render(<InboxSection />);
    await userEvent.click(await screen.findByRole('button', { name: /meera joshi/i }));
    await userEvent.type(screen.getByLabelText(/staff note/i), 'Visiting Saturday');
    await userEvent.click(screen.getByRole('button', { name: /add lead/i }));
    expect(confirm.uiConfirm).toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/staff note/i)).toHaveValue('Visiting Saturday');
  });

  test('a note the server tidies up is not left marked unsaved', async () => {
    api.getContactInquiries.mockResolvedValue({ items: [lead({ status: 'read' })], counts });
    api.updateInquiry.mockImplementation(async (id: string, patch: { adminNote?: string }) =>
      ({ ...lead({ _id: id, status: 'read' }), ...patch, adminNote: (patch.adminNote ?? '').trim() }));
    render(<InboxSection />);
    await userEvent.click(await screen.findByRole('button', { name: /meera joshi/i }));
    await userEvent.type(screen.getByLabelText(/staff note/i), 'Visiting Saturday  ');
    await userEvent.click(screen.getByRole('button', { name: /save note/i }));
    await vi.waitFor(() => expect(screen.queryByText(/not saved yet/i)).not.toBeInTheDocument());
    expect(screen.getByLabelText(/staff note/i)).toHaveValue('Visiting Saturday');
  });

  test('a failed status change keeps the follow-up date', async () => {
    api.getContactInquiries.mockResolvedValue({ items: [lead({ status: 'read', followUpAt: '2030-01-10T12:00:00+05:30' })], counts });
    api.updateInquiry.mockRejectedValue(new Error('offline'));
    render(<InboxSection />);
    await userEvent.click(await screen.findByRole('button', { name: /meera joshi/i }));
    await userEvent.click(within(screen.getByRole('group', { name: /where this stands/i })).getByRole('button', { name: /not interested/i }));
    await vi.waitFor(() => expect(api.updateInquiry).toHaveBeenCalled());
    expect(screen.getByLabelText(/follow up on/i)).toHaveValue('2030-01-10');
  });

  test('Refresh brings the open inquiry up to date', async () => {
    api.getContactInquiries.mockResolvedValue({ items: [lead({ status: 'read' })], counts });
    render(<InboxSection />);
    await userEvent.click(await screen.findByRole('button', { name: /meera joshi/i }));
    api.getContactInquiries.mockResolvedValue({ items: [lead({ status: 'replied', adminNote: 'Called back' })], counts });
    await userEvent.click(screen.getByRole('button', { name: /^refresh$/i }));
    await vi.waitFor(() => expect(within(screen.getByRole('group', { name: /where this stands/i })).getByRole('button', { name: 'Replied' })).toHaveAttribute('aria-pressed', 'true'));
    expect(screen.getByLabelText(/staff note/i)).toHaveValue('Called back');
  });

  test('a lead added as a member elsewhere stops offering "Add as member"', async () => {
    api.getContactInquiries.mockResolvedValue({ items: [lead({ status: 'read' })], counts });
    const { rerender } = render(<InboxSection onConvertToMember={() => {}} />);
    await userEvent.click(await screen.findByRole('button', { name: /meera joshi/i }));
    expect(screen.getByRole('button', { name: /add as member/i })).toBeInTheDocument();
    rerender(<InboxSection onConvertToMember={() => {}} updatedLead={lead({ status: 'joined' })} />);
    await vi.waitFor(() => expect(screen.queryByRole('button', { name: /add as member/i })).not.toBeInTheDocument());
  });
});
