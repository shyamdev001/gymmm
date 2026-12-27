import { afterEach, describe, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { json, mockFetch } from '../../test/fetchMock';
import WhatsAppSection from './WhatsAppSection';

const templates = [
  { name: 'membership_expiring', category: 'UTILITY', body: 'Hi {{1}}, your {{2}} membership ends in {{3}}, on {{4}}. {{5}} Thank you for training with us.', sample: 'Hi Asha, your Ironside Fitness membership ends in 3 days…' },
  { name: 'membership_welcome', category: 'UTILITY', body: 'Hi {{1}}, welcome to {{2}}!', sample: 'Hi Asha, welcome to Ironside Fitness!' },
];
const status = (over: Record<string, unknown> = {}) =>
  json({ status: 'success', data: { configured: true, deliveryReports: true, mode: 'templates', language: 'en', problems: [], templates, ...over } });

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('Settings › WhatsApp', () => {
  test('connected: says so, and lists each template to create with its exact name', async () => {
    mockFetch(status());
    render(<WhatsAppSection />);
    expect(await screen.findByText(/^connected$/i)).toBeInTheDocument();
    expect(screen.getByText('membership_expiring')).toBeInTheDocument();
    expect(screen.getByText(/ends in \{\{3\}\}/)).toBeInTheDocument();
    expect(screen.getByText(/utility/i)).toBeInTheDocument();
  });

  test('not set up: explains what is missing instead of offering a test', async () => {
    mockFetch(status({ configured: false }));
    render(<WhatsAppSection />);
    expect(await screen.findByText(/not set up/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /send test/i })).not.toBeInTheDocument();
  });

  test('plain-message mode warns that reminders will be refused', async () => {
    mockFetch(status({ mode: 'text' }));
    render(<WhatsAppSection />);
    expect(await screen.findByText(/24 hours/i)).toBeInTheDocument();
  });

  test('lists each template’s latest problem, in plain words', async () => {
    mockFetch(status({ problems: [
      { at: '2026-12-24T04:00:00.000Z', reason: 'template_missing', message: 'Meta has no approved template with this name yet.', template: 'membership_expiring' },
      { at: '2026-12-24T03:00:00.000Z', reason: 'payment_needed', message: 'Meta needs a payment method on the WhatsApp account.', template: 'membership_welcome' },
    ] }));
    render(<WhatsAppSection />);
    expect(await screen.findByText(/no approved template/i)).toBeInTheDocument();
    expect(screen.getByText(/payment method/i)).toBeInTheDocument();
  });

  test('without delivery reports, it says a sent message may still not arrive', async () => {
    mockFetch(status({ deliveryReports: false }));
    render(<WhatsAppSection />);
    expect(await screen.findByText(/delivery reports are off/i)).toBeInTheDocument();
  });

  test('not set up: doesn’t promise email to members who have none', async () => {
    mockFetch(status({ configured: false }));
    render(<WhatsAppSection />);
    expect(await screen.findByText(/with an email address/i)).toBeInTheDocument();
  });

  test('sends a test to the number typed, and reports the result', async () => {
    const calls = mockFetch(status(), json({ status: 'success', message: 'Meta accepted the test. It should arrive on that phone within a minute.' }));
    render(<WhatsAppSection />);
    await userEvent.type(await screen.findByLabelText(/send a test to/i), '9820012345');
    await userEvent.click(screen.getByRole('button', { name: /send test/i }));
    expect(calls[1].url).toMatch(/\/api\/whatsapp\/test$/);
    expect(JSON.parse(String(calls[1].init.body))).toEqual({ phone: '9820012345' });
    expect(await screen.findByRole('status')).toHaveTextContent(/accepted the test/i);
  });

  test('a failed test shows the server’s reason', async () => {
    mockFetch(status(), json({ status: 'error', message: 'The WhatsApp access token has expired or is wrong.' }, 502));
    render(<WhatsAppSection />);
    await userEvent.type(await screen.findByLabelText(/send a test to/i), '9820012345');
    await userEvent.click(screen.getByRole('button', { name: /send test/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/token has expired/i);
  });

  test('copying a template puts its exact text on the clipboard', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    mockFetch(status());
    render(<WhatsAppSection />);
    await user.click(await screen.findByRole('button', { name: /copy membership_expiring/i }));
    expect(writeText).toHaveBeenCalledWith(templates[0].body);
  });

  test('if the status can’t load, it offers to try again', async () => {
    mockFetch(json({ status: 'error' }, 500), status());
    render(<WhatsAppSection />);
    await userEvent.click(await screen.findByRole('button', { name: /try again/i }));
    expect(await screen.findByText(/^connected$/i)).toBeInTheDocument();
  });
});
