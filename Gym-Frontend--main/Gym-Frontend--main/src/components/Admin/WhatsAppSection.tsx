import React, { useCallback, useEffect, useId, useState } from 'react';
import { Check, Copy, Loader2 } from 'lucide-react';
import { apiClient } from '../../utils/apiClient';
import { formatDateDMY } from '../../utils/helpers';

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
    <li className="grid gap-x-6 gap-y-1.5 py-4 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_auto] sm:items-start">
      <p className="font-mono text-[13px] text-slate-900 [overflow-wrap:anywhere]">{t.name}</p>
      <div className="min-w-0">
        {/* Line breaks are part of the template: show them as the member will see them */}
        <p className="whitespace-pre-line text-[14px] leading-relaxed text-slate-800">{t.body}</p>
        <details className="mt-2 text-[12.5px] text-slate-500">
          <summary className="inline-flex min-h-11 cursor-pointer items-center underline-offset-4 hover:underline">How a member sees it</summary>
          <p className="mt-1 whitespace-pre-line border-l border-foil/60 pl-3 leading-relaxed">{t.sample}</p>
        </details>
      </div>
      <button type="button" onClick={copy} aria-label={`Copy ${t.name}`}
        className="btn-outline inline-flex min-h-11 items-center gap-2 justify-self-start px-3.5 text-[13.5px]">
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
    if (sending || !phone.trim()) return;
    setResult(null);
    setSending(true);
    try {
      const res = await apiClient('/api/whatsapp/test', { method: 'POST', body: JSON.stringify({ phone: phone.trim() }) });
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
    <section className="panel-card" aria-labelledby={`${uid}-h`}>
      <div className="border-b border-foil/50 px-5 pb-3 pt-5 sm:px-8">
        <h2 id={`${uid}-h`} tabIndex={-1} className="text-[19px] font-semibold text-slate-900 outline-none">WhatsApp</h2>
        <p className="mt-0.5 max-w-[70ch] text-[13.5px] text-slate-500">
          Welcomes, receipts and reminders go to members on WhatsApp as well as by email, through Meta’s official WhatsApp Cloud API.
        </p>
      </div>

      <div className="px-5 pb-6 sm:px-8">
        {load.kind === 'loading' && <p className="pt-5 text-[14px] text-slate-500">Checking WhatsApp…</p>}

        {load.kind === 'error' && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-5">
            <p className="text-[14px] text-slate-700">Couldn’t check WhatsApp.</p>
            <button type="button" onClick={() => void fetchStatus()} className="btn-outline min-h-11 px-4">Try again</button>
          </div>
        )}

        {load.kind === 'ready' && (() => {
          const s = load.data;
          return (
            <>
              <dl className="divide-y divide-slate-200 border-b border-slate-200">
                <div className="grid grid-cols-[8rem_minmax(0,1fr)] gap-4 py-3.5">
                  <dt className="text-[13px] text-slate-500">Status</dt>
                  <dd>
                    <p className={`text-[14.5px] ${s.configured ? 'text-slate-900' : 'text-slate-700'}`}>{s.configured ? 'Connected' : 'Not set up'}</p>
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
                          <p className="mt-0.5 border-l-2 border-oxblood pl-3 text-[13px] text-slate-700">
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
                          <li key={`${p.template || 'text'}-${p.at}`} className="border-l-2 border-oxblood pl-3">
                            <p className="text-[14px] text-slate-900">{p.message}</p>
                            <p className="mt-0.5 text-[12.5px] text-slate-500">
                              {p.template && <><span className="font-mono">{p.template}</span> · </>}
                              <span className="font-mono">{formatDateDMY(p.at)}</span>
                            </p>
                          </li>
                        ))}
                      </ul>
                    </dd>
                  </div>
                )}
              </dl>

              {s.configured && (
                <form onSubmit={sendTest} className="pt-5">
                  <label htmlFor={`${uid}-phone`} className="block text-[14px] text-slate-900">Send a test to</label>
                  <p id={`${uid}-phone-hint`} className="text-[13px] text-slate-500">Your own phone. It gets the welcome message with example details, so it only works once Meta has approved membership_welcome.</p>
                  <div className="mt-2 flex flex-wrap items-center gap-3">
                    <input id={`${uid}-phone`} type="tel" inputMode="tel" autoComplete="tel" value={phone}
                      onChange={(e) => setPhone(e.target.value)} aria-describedby={`${uid}-phone-hint`}
                      className="min-h-11 w-56 rounded-[3px] border border-slate-300 bg-white px-3 font-mono text-[15px] text-slate-900" />
                    <button type="submit" aria-disabled={sending || !phone.trim()}
                      className="btn-primary inline-flex min-h-11 items-center gap-2 px-5 aria-disabled:opacity-60">
                      {sending && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                      Send test
                    </button>
                  </div>
                  <p role="status" className="mt-2 text-[13.5px] text-slate-700">{result?.ok ? result.text : ''}</p>
                  {result && !result.ok && <p role="alert" className="border-l-2 border-oxblood pl-3 text-[13.5px] text-slate-800">{result.text}</p>}
                </form>
              )}

              <div className="pt-6">
                <h3 className="text-[15px] font-semibold text-slate-900">Templates to create</h3>
                <p className="mt-0.5 max-w-[70ch] text-[13px] text-slate-500">
                  WhatsApp only lets the gym start a conversation with a message Meta has approved. Create each of these once in WhatsApp Manager › Message templates: category Utility, language <span className="font-mono">{s.language}</span>, with the name exactly as shown. You can change the wording, but keep the {'{{ }}'} values in the same order.
                </p>
                <ul className="mt-2 divide-y divide-slate-200 border-y border-slate-200">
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
