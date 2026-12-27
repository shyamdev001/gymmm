/**
 * WhatsApp through Meta's official WhatsApp Cloud API.
 *
 * Meta only lets a business send free text within 24 hours of the member last messaging it.
 * Everything this app sends (welcomes, receipts, reminders) is started by the gym, so in the
 * default "templates" mode each message goes out as a pre-approved template from TEMPLATES
 * below. Each gym creates these once in its own WhatsApp Manager (see WHATSAPP_SETUP.md), with
 * its own name written in, which keeps the number of values low enough for Meta to approve.
 * WHATSAPP_MODE=text sends the plain message instead: only for testing inside that window.
 *
 * A 200 from Meta only means "accepted". Whether it reached the phone comes later through the
 * webhook (handleWebhook), which is where most real problems (no payment method, not on
 * WhatsApp) show up.
 */
const crypto = require('crypto');
const { getBranding, fillBrandTokens } = require('../utils/branding');

const DEFAULT_API_VERSION = 'v23.0';
const SEND_TIMEOUT_MS = 8000;
/** After this many timeouts / network errors in a row, stop waiting on Meta for a while */
const BREAKER_FAILS = 3;
const BREAKER_PAUSE_MS = 5 * 60 * 1000;
const NAME_MAX = 40;

/**
 * The messages the app sends. `params` are the template's {{1}}, {{2}}… in order. {GYM} is not a
 * variable: it is this gym's name, written into the template when the gym creates it.
 * Category UTILITY: about the member's own membership, nothing promotional.
 */
const TEMPLATES = [
  {
    kind: 'welcome',
    name: 'membership_welcome',
    category: 'UTILITY',
    params: ['name', 'plan', 'start', 'end'],
    body: 'Hi {{1}}, welcome to {GYM}!\n\nYour membership is active.\nPlan: *{{2}}*\nFrom: {{3}}\nUntil: {{4}}\n\nYour membership details are always in the member app. Reply to this message if you have any questions.',
  },
  {
    kind: 'payment_confirmed',
    name: 'membership_payment_confirmed',
    category: 'UTILITY',
    params: ['name', 'plan', 'start', 'end'],
    body: 'Hi {{1}}, {GYM} has received your payment. Thank you!\n\nPlan: *{{2}}*\nFrom: {{3}}\nUntil: {{4}}\n\nYour receipt is in the member app, or ask at the front desk.',
  },
  {
    kind: 'renewal_received',
    name: 'membership_renewal_received',
    category: 'UTILITY',
    params: ['name', 'plan', 'start', 'end'],
    body: 'Hi {{1}}, {GYM} has received your renewal request.\n\nPlan: *{{2}}*\nNew dates: {{3}} to {{4}}\n\nWe will message you again as soon as it is confirmed.',
  },
  {
    kind: 'renewed',
    name: 'membership_renewed',
    category: 'UTILITY',
    params: ['name', 'plan', 'start', 'end', 'amount'],
    body: 'Hi {{1}}, your {GYM} membership is renewed.\n\nPlan: *{{2}}*\nFrom: {{3}}\nUntil: {{4}}\nAmount paid: {{5}}\n\nKeep this message as a record of your renewal.',
  },
  {
    kind: 'renewal_declined',
    name: 'membership_renewal_declined',
    category: 'UTILITY',
    params: ['name'],
    body: 'Hi {{1}}, {GYM} could not confirm your renewal request.\n\nPlease visit the front desk or reply to this message, and we will help you renew.',
  },
  {
    kind: 'expiring',
    name: 'membership_expiring',
    category: 'UTILITY',
    params: ['name', 'days', 'date'],
    body: 'Hi {{1}}, your {GYM} membership ends in {{2}}.\n\nLast day: *{{3}}*\n\nTo renew, visit the front desk, reply to this message, or request a renewal in the member app.',
  },
  {
    kind: 'expired',
    name: 'membership_ended',
    category: 'UTILITY',
    params: ['name', 'date'],
    body: 'Hi {{1}}, your {GYM} membership has ended.\n\nLast day was: *{{2}}*\n\nTo renew, visit the front desk, reply to this message, or request a renewal in the member app.',
  },
];

/** Example values: shown to the owner, submitted to Meta as samples, and used by the test send */
const SAMPLES = {
  name: 'Asha', plan: '3 Months', start: '01/01/2027', end: '31/03/2027',
  amount: '₹4,500', days: '3 days', date: '31/03/2027',
};

const byKind = new Map(TEMPLATES.map((t) => [t.kind, t]));

const withGym = (body, gym) => body.split('{GYM}').join(gym);
const fillSample = (body, params) => body.replace(/\{\{(\d+)\}\}/g, (_, n) => SAMPLES[params[Number(n) - 1]] || '');

const token = () => String(process.env.WHATSAPP_TOKEN || '').replace(/\s+/g, '');
const phoneNumberId = () => String(process.env.WHATSAPP_PHONE_NUMBER_ID || '').replace(/\D/g, '');
const mode = () => (String(process.env.WHATSAPP_MODE || '').trim().toLowerCase() === 'text' ? 'text' : 'templates');
const apiVersion = () => {
  const v = String(process.env.WHATSAPP_API_VERSION || '').trim();
  return /^v\d+\.\d+$/.test(v) ? v : DEFAULT_API_VERSION;
};
const templateLang = () => String(process.env.WHATSAPP_TEMPLATE_LANG || '').trim() || 'en';
const countryCode = () => String(process.env.WHATSAPP_COUNTRY_CODE || '91').replace(/\D/g, '') || '91';
const isConfigured = () => Boolean(token() && phoneNumberId());

/**
 * To a full international number, or null when it would be a guess.
 * A leading + (or 00) is taken as written. Otherwise only a local number is accepted:
 * 10 digits, 0 + 10 digits, or the gym's country code + 10 digits.
 */
const formatPhoneE164 = (phone) => {
  if (!phone) return null;
  const raw = String(phone).trim();
  const cc = countryCode();
  let digits = raw.replace(/\D/g, '');
  if (!digits) return null;
  if (raw.startsWith('+') || digits.startsWith('00')) {
    digits = digits.replace(/^00/, '');
    // "+91 098765 43210": a trunk 0 after the country code
    if (digits.startsWith(`${cc}0`) && digits.length === cc.length + 11) digits = cc + digits.slice(cc.length + 1);
    return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  }
  if (digits.length === 10) return `+${cc}${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `+${cc}${digits.slice(1)}`;
  if (digits.length === cc.length + 10 && digits.startsWith(cc)) return `+${digits}`;
  return null;
};

/** Meta refuses values with line breaks, tabs, more than 4 spaces in a row, or nothing at all */
const cleanValue = (v, max = 300) => {
  const s = String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim().slice(0, max).trim();
  return s || '-';
};
/** Names come from the public join form: no links, nothing long enough to be an advert */
const cleanName = (v) => cleanValue(
  String(v == null ? '' : v).replace(/\b(?:https?:\/\/|www\.)\S*/gi, ' ').replace(/\S+\.(?:com|net|org|in|io|xyz|ly|me|co)(?:\/\S*)?/gi, ' '),
  NAME_MAX,
);

/** Meta's error codes → what the owner should do, in plain words */
const META_ERRORS = [
  [[190], 'token_expired', 'The WhatsApp access token has expired or is wrong. Make a new permanent token in Meta Business settings.'],
  [[132000, 132001, 132005, 132007, 132012], 'template_missing', 'Meta has no approved template with this name yet. Create it in WhatsApp Manager, then wait for approval.'],
  [[132015, 132016], 'template_paused', 'Meta has paused or turned off this template, usually after members reported it. Check it in WhatsApp Manager.'],
  [[131042], 'payment_needed', 'Meta needs a payment method on the WhatsApp account before it delivers these messages. Add one in WhatsApp Manager › Payment settings.'],
  [[133010], 'number_not_registered', 'The gym’s number isn’t registered for the Cloud API yet. Register it in WhatsApp Manager › Phone numbers.'],
  [[131047], 'outside_window', 'WhatsApp only allows plain messages within 24 hours of the member messaging the gym. Switch the server to templates.'],
  [[131026], 'not_on_whatsapp', 'This number isn’t on WhatsApp, or can’t receive messages from businesses.'],
  [[131030], 'test_number_only', 'This is still Meta’s test number, which can only message numbers added to its allowed list. Add the gym’s real number.'],
  [[131058], 'test_template_only', 'Meta’s hello_world sample only works from its test numbers.'],
  [[131048, 131049], 'held_back', 'Meta held this message back to protect the gym’s number rating. Fewer messages to people who don’t open them helps.'],
  [[131056, 130429, 80007], 'rate_limited', 'Too many WhatsApp messages at once. They go through if you try again in a few minutes.'],
  [[131031], 'account_locked', 'Meta has restricted this WhatsApp business account. Check WhatsApp Manager.'],
  [[10, 200, 131005], 'not_allowed', 'The WhatsApp token doesn’t have permission for this number. Check the phone number ID and the token’s permissions.'],
  [[100, 131008, 131009, 132018], 'bad_values', 'Meta refused the values in this message. Check the template in WhatsApp Manager has the same {{ }} values, in the same order.'],
];

const explainMetaCode = (code, status) => {
  for (const [codes, reason, message] of META_ERRORS) {
    if (codes.includes(code)) return { reason, message, code };
  }
  return { reason: 'send_failed', message: `WhatsApp didn’t accept the message (error ${code || status}). Please try again.`, code: code || null };
};

/* ── What the owner sees in Settings › WhatsApp (this server only) ───────────────────── */
const problems = new Map();          // template name (or 'text') → last problem for it
const sentIds = new Map();           // Meta message id → template name, for delivery reports
const SENT_IDS_MAX = 2000;
let breaker = { fails: 0, until: 0 };

const noteProblem = (template, err) => {
  problems.set(template || 'text', { at: new Date().toISOString(), reason: err.reason, message: err.message, template: template || null });
};
const noteSent = (template, data) => {
  problems.delete(template || 'text');
  const id = data && Array.isArray(data.messages) && data.messages[0] && data.messages[0].id;
  if (id) {
    sentIds.set(id, template || null);
    if (sentIds.size > SENT_IDS_MAX) sentIds.delete(sentIds.keys().next().value);
  }
};

const post = async (payload) => {
  const template = payload.template ? payload.template.name : null;
  if (breaker.until > Date.now()) {
    return { ok: false, reason: 'unreachable', message: 'WhatsApp isn’t answering. Sending is paused for a few minutes.' };
  }
  let response;
  try {
    response = await globalThis.fetch(`https://graph.facebook.com/${apiVersion()}/${phoneNumberId()}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', ...payload }),
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(SEND_TIMEOUT_MS) : undefined,
    });
  } catch (error) {
    // Only the error's kind: its message can echo request headers, token included
    const timedOut = error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    console.error('WhatsApp send error:', timedOut ? 'timeout' : (error && error.name) || 'network');
    breaker.fails += 1;
    if (breaker.fails >= BREAKER_FAILS) breaker = { fails: 0, until: Date.now() + BREAKER_PAUSE_MS };
    const err = timedOut
      ? { reason: 'timeout', message: 'WhatsApp didn’t answer in time. Please try again.' }
      : { reason: 'send_failed', message: 'Couldn’t reach WhatsApp. Please try again.' };
    noteProblem(template, err);
    return { ok: false, ...err };
  }
  breaker.fails = 0;
  let body = null;
  try { body = await response.json(); } catch { body = null; }
  if (!response.ok) {
    const err = explainMetaCode(body && body.error && Number(body.error.code), response.status);
    console.error('WhatsApp send refused:', response.status, err.code, err.reason);
    noteProblem(template, err);
    return { ok: false, status: response.status, ...err };
  }
  noteSent(template, body);
  return { ok: true, data: body };
};

/**
 * Send one message to a member. Callers give the plain `message` and, for messages the gym
 * starts, the `kind` and its `params`; this picks the template or the text.
 * Never throws: returns { ok } or { skipped, reason } or { ok:false, reason, message }.
 * ok means Meta accepted it; delivery is reported later through the webhook.
 */
const sendWhatsAppText = async ({ phone, message, kind, params } = {}) => {
  try {
    if (!isConfigured()) return { skipped: true, reason: 'missing_config' };
    const digits = formatPhoneE164(phone);
    if (!digits) return { skipped: true, reason: 'invalid_phone' };
    const to = digits.slice(1);

    const template = kind ? byKind.get(kind) : null;
    if (mode() === 'templates' && template) {
      const values = params || {};
      return await post({
        to,
        type: 'template',
        template: {
          name: template.name,
          language: { code: templateLang() },
          components: [{
            type: 'body',
            parameters: template.params.map((p) => ({ type: 'text', text: p === 'name' ? cleanName(values[p]) : cleanValue(values[p]) })),
          }],
        },
      });
    }

    if (!message) return { skipped: true, reason: 'no_message' };
    return await post({ to, type: 'text', text: { preview_url: false, body: fillBrandTokens(String(message), await getBranding()) } });
  } catch (error) {
    console.error('WhatsApp send error:', (error && error.name) || 'error');
    return { ok: false, reason: 'send_failed', message: 'Couldn’t reach WhatsApp. Please try again.' };
  }
};

/**
 * Owner's test: the gym's own welcome template with example values, so a pass also proves that
 * template is approved. (Meta's hello_world sample only works from Meta's test numbers.)
 */
const sendTestMessage = async (phone) => {
  if (!isConfigured()) return { skipped: true, reason: 'missing_config' };
  if (!formatPhoneE164(phone)) return { skipped: true, reason: 'invalid_phone' };
  if (mode() === 'text') {
    return sendWhatsAppText({ phone, message: 'Test message from {{GYM_NAME}}. WhatsApp is working.' });
  }
  return sendWhatsAppText({ phone, kind: 'welcome', params: { ...SAMPLES, name: 'there' } });
};

/** Meta's webhook setup check (GET): echo the challenge only for our verify token */
const verifyWebhook = (query) => {
  const expected = String(process.env.WHATSAPP_VERIFY_TOKEN || '');
  const given = String((query && query['hub.verify_token']) || '');
  const okToken = expected.length > 0 && given.length === expected.length
    && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
  return query && query['hub.mode'] === 'subscribe' && okToken ? String(query['hub.challenge'] || '') : null;
};

/** Is this POST really from Meta? HMAC-SHA256 of the raw body with the app secret */
const signatureValid = (rawBody, header) => {
  const secret = String(process.env.WHATSAPP_APP_SECRET || '');
  if (!secret || !rawBody || !header || !/^sha256=[0-9a-f]{64}$/i.test(String(header))) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(String(header).slice(7).toLowerCase()), Buffer.from(expected));
};

/** Delivery reports: a "failed" status becomes a problem the owner can see */
const handleWebhook = (body) => {
  let failed = 0;
  for (const entry of (body && body.entry) || []) {
    for (const change of entry.changes || []) {
      for (const st of (change.value && change.value.statuses) || []) {
        if (st.status !== 'failed') continue;
        failed += 1;
        const code = st.errors && st.errors[0] && Number(st.errors[0].code);
        noteProblem(sentIds.get(st.id) || null, explainMetaCode(code, null));
      }
    }
  }
  return { failed };
};

/** What the owner needs to see: is it set up, which mode, problems, and the templates to create */
const getStatus = async () => {
  const branding = await getBranding();
  return {
    configured: isConfigured(),
    deliveryReports: Boolean(process.env.WHATSAPP_APP_SECRET && process.env.WHATSAPP_VERIFY_TOKEN),
    mode: mode(),
    apiVersion: apiVersion(),
    language: templateLang(),
    problems: [...problems.values()].sort((a, b) => b.at.localeCompare(a.at)),
    templates: TEMPLATES.map((t) => {
      const body = withGym(t.body, branding.name);
      return { name: t.name, category: t.category, body, sample: fillSample(body, t.params) };
    }),
  };
};

const _resetForTests = () => { problems.clear(); sentIds.clear(); breaker = { fails: 0, until: 0 }; };

module.exports = {
  sendWhatsAppText,
  sendTestMessage,
  getStatus,
  verifyWebhook,
  signatureValid,
  handleWebhook,
  formatPhoneE164,
  TEMPLATES,
  _resetForTests,
};
