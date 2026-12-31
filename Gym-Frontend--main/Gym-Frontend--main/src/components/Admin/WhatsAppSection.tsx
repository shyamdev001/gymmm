import React, { useCallback, useEffect, useId, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { apiClient } from '../../utils/apiClient';
import { formatDateDMY } from '../../utils/helpers';
import { normalizePhone, phoneError as validatePhone } from '../../utils/validate';

interface Template { name: string; category: string; body: string; sample: string }
interface Problem { at: string; reason: string; message: string; template: string | null }
interface Status {
  configured: boolean;
  deliveryReports: boolean;
  mode: 'templates' | 'text';
  language: string;
  problems: Problem[];
  templates: Template[];
}
type Load = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; data: Status };
type TestResult = { ok: boolean; text: string } | null;

const readJson = async (res: Response) => { try { return await res.json(); } catch { return {}; } };

/** One template to create in WhatsApp Manager: exact name, exact body, copy button */
const TemplateRow: React.FC<{ t: Template }> = ({ t }) => {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(t.body);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch { /* clipboard blocked: the text is on screen to select */ }
  };
  return (
    <li className="grid gap-x-6 gap-y-1.5 bg-white px-4 py-4 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_auto] sm:items-start">
      <p><code className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[12.5px] text-slate-900 [overflow-wrap:anywhere]">{t.name}</code></p>
      <div className="min-w-0">
        {/* Line breaks are part of the template: show them as the member will see them */}
        <p className="whitespace-pre-line text-[14px] leading-relaxed text-slate-800">{t.body}</p>
        <details className="mt-2 text-[12.5px] text-slate-500">
          <summary className="inline-flex min-h-11 cursor-pointer items-center underline-offset-4 hover:underline">How a member sees it</summary>
          <p className="mt-1 whitespace-pre-line rounded-[10px] bg-emerald-50 px-3 py-2 leading-relaxed text-slate-700">{t.sample}</p>
        </details>
      </div>
      <button type="button" onClick={copy} aria-label={`Copy ${t.name}`}
        className="btn-outline press inline-flex !min-h-10 items-center gap-2 justify-self-start px-3.5 text-[13.5px]">
        {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} strokeWidth={1.6} aria-hidden="true" />}
        <span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
      </button>
    </li>
  );
};

/** Settings › WhatsApp (owner): is it connected, send a test, and the templates Meta must approve */
const WhatsAppSection: React.FC = () => {
  const uid = useId();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [phone, setPhone] = useState('');
  const [phoneError, setPhoneError] = useState('');
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<TestResult>(null);

  const fetchStatus = useCallback(async () => {
    setLoad({ kind: 'loading' });
    try {
      const res = await apiClient('/api/whatsapp/status');
      const body = await readJson(res);
      if (!res.ok || !body.data) throw new Error();
      setLoad({ kind: 'ready', data: body.data as Status });
    } catch {
      setLoad({ kind: 'error' });
    }
  }, []);
  useEffect(() => { void fetchStatus(); }, [fetchStatus]);

  const sendTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sending) return;
    const bad = validatePhone(phone);
    setPhoneError(bad || '');
    if (bad) { document.getElementById(`${uid}-phone`)?.focus(); return; }
    setResult(null);
    setSending(true);
    try {
      const res = await apiClient('/api/whatsapp/test', { method: 'POST', body: JSON.stringify({ phone: normalizePhone(phone) }) });
      const body = await readJson(res);
      setResult(res.ok
        ? { ok: true, text: body.message || 'Test message sent.' }
        : { ok: false, text: body.message || 'The test didn’t go through. Please try again.' });
    } catch {
      setResult({ ok: false, text: 'Couldn’t reach the server. Please try again.' });
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="desk-card overflow-hidden" aria-labelledby={`${uid}-h`}>
      <div className="desk-card-head">
        <h2 id={`${uid}-h`} tabIndex={-1} className="text-[15px] font-semibold text-slate-900 outline-none">WhatsApp</h2>
        <p className="mt-0.5 max-w-[70ch] text-[13.5px] text-slate-500">
          Welcomes, receipts and reminders go to members on WhatsApp as well as by email, through Meta’s official WhatsApp Cloud API.
        </p>
      </div>

      <div className="px-5 pb-6 sm:px-6">
        {load.kind === 'loading' && (
          <div role="status" className="space-y-3 pt-5">
            <span className="sr-only">Checking WhatsApp…</span>
            <p aria-hidden="true" className="text-[14px] text-slate-500">Checking WhatsApp…</p>
            {[0, 1, 2].map((i) => <span key={i} aria-hidden="true" className="skeleton block h-11" />)}
          </div>
        )}

        {load.kind === 'error' && (
          <div role="alert" className="empty">
            <p className="text-[15px] font-semibold text-slate-900">Couldn’t check WhatsApp.</p>
            <p className="mx-auto mt-1 max-w-sm text-[13px] text-slate-500">Messages still go out as usual. Check your connection, then try again.</p>
            <button type="button" onClick={() => void fetchStatus()} className="btn-outline press mt-3 min-h-11 px-4">Try again</button>
          </div>
        )}

        {load.kind === 'ready' && (() => {
          const s = load.data;
          return (
            <>
              <dl className="divide-y divide-slate-100 border-b border-slate-200">
                <div className="grid grid-cols-[8rem_minmax(0,1fr)] gap-4 py-3.5">
                  <dt className="text-[13px] text-slate-500">Status</dt>
                  <dd>
                    <p className="text-[14.5px] text-slate-900"><span className={`chip ${s.configured ? 'chip-ok' : 'chip-mute'}`}>{s.configured && <span aria-hidden="true" className="live-dot" />}{s.configured ? 'Connected' : 'Not set up'}</span></p>
                    {!s.configured && (
                      <p className="mt-0.5 text-[13px] text-slate-500">
                        Members with an email address still get every message by email. To add WhatsApp, the server needs the gym’s WhatsApp access token and phone number ID. The setup guide that comes with the app has the steps.
                      </p>
                    )}
                  </dd>
                </div>
                <div className="grid grid-cols-[8rem_minmax(0,1fr)] gap-4 py-3.5">
                  <dt className="text-[13px] text-slate-500">Sends as</dt>
                  <dd>
                    {s.mode === 'templates'
                      ? <p className="text-[14.5px] text-slate-900">Approved templates</p>
                      : (
                        <>
                          <p className="text-[14.5px] text-slate-900">Plain messages, for testing</p>
                          <p className="desk-note is-warn mt-2 text-[13px] text-slate-700">
                            WhatsApp only delivers these within 24 hours of the member messaging the gym, so most reminders will be refused. Switch the server to templates before going live.
                          </p>
                        </>
                      )}
                  </dd>
                </div>
                {s.configured && (
                  <div className="grid grid-cols-[8rem_minmax(0,1fr)] gap-4 py-3.5">
                    <dt className="text-[13px] text-slate-500">Delivery</dt>
                    <dd>
                      {s.deliveryReports
                        ? <p className="text-[14.5px] text-slate-900">Meta reports back on each message</p>
                        : (
                          <>
                            <p className="text-[14.5px] text-slate-900">Delivery reports are off</p>
                            <p className="mt-0.5 text-[13px] text-slate-500">A message Meta accepts can still fail to arrive, and you won’t see why here. The setup guide’s delivery reports step turns this on.</p>
                          </>
                        )}
                    </dd>
                  </div>
                )}
                {s.problems.length > 0 && (
                  <div className="grid grid-cols-[8rem_minmax(0,1fr)] gap-4 py-3.5">
                    <dt className="text-[13px] text-slate-500">Problems</dt>
                    <dd>
                      <ul className="space-y-3">
                        {s.problems.map((p) => (
                          <li key={`${p.template || 'text'}-${p.at}`} className="desk-note is-bad">
                            <p className="text-[14px] text-slate-900">{p.message}</p>
                            <p className="mt-0.5 text-[12.5px] text-slate-500">
                              {p.template && <><span className="font-mono">{p.template}</span> · </>}
                              <span className="tabular-nums">{formatDateDMY(p.at)}</span>
                            </p>
                          </li>
                        ))}
                      </ul>
                    </dd>
                  </div>
                )}
              </dl>

              {s.configured && (
                <form onSubmit={sendTest} noValidate className="mt-5 rounded-[12px] border border-slate-200 bg-slate-50/60 p-4">
                  <label htmlFor={`${uid}-phone`} className="desk-label">Send a test to</label>
                  <p id={`${uid}-phone-hint`} className="desk-help !mt-0 mb-1">Your own phone. It gets the welcome message with example details, so it only works once Meta has approved membership_welcome.</p>
                  <div className="mt-2 flex flex-wrap items-center gap-3">
                    <input id={`${uid}-phone`} type="tel" inputMode="tel" autoComplete="tel" maxLength={16} value={phone}
                      onChange={(e) => { setPhone(e.target.value); setPhoneError(''); }}
                      aria-invalid={phoneError ? true : undefined}
                      aria-describedby={phoneError ? `${uid}-phone-err ${uid}-phone-hint` : `${uid}-phone-hint`}
                      className="input-field min-h-11 w-56 px-3 font-numeral text-[15px] tabular-nums" placeholder="98765 43210" />
                    <button type="submit" aria-disabled={sending}
                      className="btn-primary inline-flex min-h-11 items-center gap-2 px-5 aria-disabled:opacity-60">
                      {sending && <span className="btn-spinner" aria-hidden="true" />}
                      Send test
                    </button>
                  </div>
                  {phoneError && <p id={`${uid}-phone-err`} className="desk-error">{phoneError}</p>}
                  <p role="status" className={result?.ok ? 'desk-note is-ok mt-2 text-[13.5px] text-slate-800' : 'sr-only'}>{result?.ok ? result.text : ''}</p>
                  {result && !result.ok && <p role="alert" className="desk-note is-bad text-[13.5px] text-slate-800">{result.text}</p>}
                </form>
              )}

              <div className="pt-6">
                <h3 className="text-[15px] font-semibold text-slate-900">Templates to create</h3>
                <p className="mt-0.5 max-w-[70ch] text-[13px] text-slate-500">
                  WhatsApp only lets the gym start a conversation with a message Meta has approved. Create each of these once in WhatsApp Manager › Message templates: category Utility, language <span className="font-mono">{s.language}</span>, with the name exactly as shown. You can change the wording, but keep the {'{{ }}'} values in the same order.
                </p>
                <ul className="mt-3 divide-y divide-slate-100 overflow-hidden rounded-[12px] border border-slate-200">
                  {s.templates.map((t) => <TemplateRow key={t.name} t={t} />)}
                </ul>
              </div>
            </>
          );
        })()}
      </div>
    </section>
  );
};

export default WhatsAppSection;
