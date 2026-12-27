const { describe, test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startDb, stopDb, clearDb, callController } = require('./setup');

// Every request the service makes to Meta, and what Meta answers next
const calls = [];
let reply = { status: 200, body: { messages: [{ id: 'wamid.1' }] } };
const realFetch = globalThis.fetch;

const ENV_KEYS = ['WHATSAPP_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_MODE', 'WHATSAPP_API_VERSION', 'WHATSAPP_TEMPLATE_LANG', 'GYM_NAME', 'WHATSAPP_APP_SECRET', 'WHATSAPP_VERIFY_TOKEN', 'WHATSAPP_COUNTRY_CODE'];
const savedEnv = {};

let wa, Settings, clearSettingsCache, whatsappRoutes;
before(async () => {
  await startDb();
  Settings = require('../../models/Settings');
  ({ clearSettingsCache } = require('../../utils/formatters'));
  wa = require('../../services/whatsappService');
  whatsappRoutes = require('../../routes/whatsappRoutes');
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
});
after(async () => {
  for (const k of ENV_KEYS) { if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k]; }
  await stopDb();
});
beforeEach(async () => {
  await clearDb();
  clearSettingsCache();
  calls.length = 0;
  reply = { status: 200, body: { messages: [{ id: 'wamid.1' }] } };
  process.env.WHATSAPP_TOKEN = 'test-token';
  process.env.WHATSAPP_PHONE_NUMBER_ID = '1111';
  delete process.env.WHATSAPP_MODE;
  delete process.env.WHATSAPP_API_VERSION;
  delete process.env.WHATSAPP_TEMPLATE_LANG;
  delete process.env.WHATSAPP_COUNTRY_CODE;
  wa._resetForTests();
  await Settings.create({ gymInfo: { name: 'Ironside Fitness' } });
  globalThis.fetch = async (url, opts) => {
    calls.push({ url: String(url), headers: opts.headers, body: JSON.parse(opts.body) });
    return {
      ok: reply.status < 300,
      status: reply.status,
      json: async () => reply.body,
      text: async () => JSON.stringify(reply.body),
    };
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

const expiring = {
  phone: '98200 12345',
  message: 'Hi Asha, your Ironside Fitness membership expires in 3 days on 27/12/2026. Please renew at the front desk.',
  kind: 'expiring',
  params: { name: 'Asha', days: '3 days', date: '27/12/2026' },
};

/** The route handler for `method path` on the WhatsApp router (after its guards) */
const handlerFor = (method, path) => {
  const layer = whatsappRoutes.stack.find((l) => l.route && l.route.path === path && l.route.methods[method]);
  assert.ok(layer, `${method.toUpperCase()} ${path} exists`);
  const stack = layer.route.stack;
  return { guards: stack.slice(0, -1).map((s) => s.handle), handler: stack[stack.length - 1].handle };
};

describe('WhatsApp: approved templates (Meta’s rule for messages the gym starts)', () => {
  test('sends the matching template with its values in order', async () => {
    const r = await wa.sendWhatsAppText(expiring);
    assert.equal(r.ok, true);
    assert.equal(calls.length, 1);
    const { url, headers, body } = calls[0];
    assert.match(url, /^https:\/\/graph\.facebook\.com\/v\d+\.\d+\/1111\/messages$/);
    assert.equal(headers.Authorization, 'Bearer test-token');
    assert.equal(body.to, '919820012345');
    assert.equal(body.type, 'template');
    assert.equal(body.template.name, 'membership_expiring');
    assert.equal(body.template.language.code, 'en');
    assert.deepEqual(
      body.template.components,
      [{ type: 'body', parameters: ['Asha', '3 days', '27/12/2026'].map((text) => ({ type: 'text', text })) }],
    );
  });

  test('values are cleaned the way Meta requires (no line breaks, tabs or long runs of spaces)', async () => {
    await wa.sendWhatsAppText({ ...expiring, params: { ...expiring.params, name: 'Asha\n\tK      Rao', days: '' } });
    const values = calls[0].body.template.components[0].parameters.map((p) => p.text);
    assert.equal(values[0], 'Asha K Rao');
    assert.ok(values.every((v) => v.length > 0), 'an empty value is replaced, Meta refuses empty ones');
  });

  test('a name typed on the public join form can’t carry links or a long advert', async () => {
    await wa.sendWhatsAppText({ ...expiring, params: { ...expiring.params, name: 'WIN CASH visit https://scam.example/x now www.bad.example and lots more words after it' } });
    const name = calls[0].body.template.components[0].parameters[0].text;
    assert.doesNotMatch(name, /https?:|www\.|scam\.example/i);
    assert.ok(name.length <= 40, name);
  });

  test('the API version and template language can be set per gym', async () => {
    process.env.WHATSAPP_API_VERSION = 'v99.0';
    process.env.WHATSAPP_TEMPLATE_LANG = 'en_GB';
    await wa.sendWhatsAppText(expiring);
    assert.match(calls[0].url, /\/v99\.0\//);
    assert.equal(calls[0].body.template.language.code, 'en_GB');
  });

  test('text mode (for testing inside the 24-hour window) sends the plain message', async () => {
    process.env.WHATSAPP_MODE = 'text';
    await wa.sendWhatsAppText({ ...expiring, message: 'Hi from {{GYM_NAME}}' });
    assert.equal(calls[0].body.type, 'text');
    assert.equal(calls[0].body.text.body, 'Hi from Ironside Fitness');
  });

  test('a message with no template falls back to text', async () => {
    await wa.sendWhatsAppText({ phone: '9820012345', message: 'Just text' });
    assert.equal(calls[0].body.type, 'text');
  });

  test('Meta’s errors come back in plain words', async () => {
    const cases = [
      [132001, 'template_missing', /template/i],
      [131047, 'outside_window', /24 hours/i],
      [190, 'token_expired', /token/i],
      [131026, 'not_on_whatsapp', /WhatsApp/i],
      [131042, 'payment_needed', /payment method/i],
      [133010, 'number_not_registered', /register/i],
      [132015, 'template_paused', /paused|turned off/i],
      [100, 'bad_values', /values/i],
    ];
    for (const [code, reason, words] of cases) {
      reply = { status: 400, body: { error: { code, message: 'raw meta text' } } };
      const r = await wa.sendWhatsAppText(expiring);
      assert.equal(r.ok, false);
      assert.equal(r.reason, reason, `code ${code}`);
      assert.match(r.message, words);
      assert.doesNotMatch(r.message, /raw meta text/);
    }
  });

  test('without a token or number it skips quietly, and a bad phone never reaches Meta', async () => {
    delete process.env.WHATSAPP_TOKEN;
    assert.equal((await wa.sendWhatsAppText(expiring)).reason, 'missing_config');
    process.env.WHATSAPP_TOKEN = 'test-token';
    assert.equal((await wa.sendWhatsAppText({ ...expiring, phone: '12' })).reason, 'invalid_phone');
    assert.equal(calls.length, 0);
  });

  test('phone numbers: India by default, a leading + is honoured, and guesses are refused', () => {
    const f = wa.formatPhoneE164;
    assert.equal(f('98200 12345'), '+919820012345');
    assert.equal(f('09820012345'), '+919820012345');
    assert.equal(f('919820012345'), '+919820012345');
    assert.equal(f('+91 98200 12345'), '+919820012345');
    assert.equal(f('0091 98200 12345'), '+919820012345');
    assert.equal(f('+65 9123 4567'), '+6591234567', 'a + number from abroad stays abroad');
    assert.equal(f('98765432101'), null, '11 digits without + is a typo, not a country code');
    assert.equal(f('12'), null);
    process.env.WHATSAPP_COUNTRY_CODE = '44';
    assert.equal(f('07700 900123'), '+447700900123', 'a gym can set its own country');
  });

  test('when Meta keeps timing out, the nightly run stops waiting on it for a while', async () => {
    globalThis.fetch = async () => { const e = new Error('slow'); e.name = 'TimeoutError'; throw e; };
    for (let i = 0; i < 3; i += 1) assert.equal((await wa.sendWhatsAppText(expiring)).reason, 'timeout');
    let reached = false;
    globalThis.fetch = async () => { reached = true; return { ok: true, status: 200, json: async () => ({}) }; };
    const r = await wa.sendWhatsAppText(expiring);
    assert.equal(r.reason, 'unreachable');
    assert.equal(reached, false);
  });

  test('a token pasted with a line break is cleaned, and never written to the log', async () => {
    process.env.WHATSAPP_TOKEN = ' test-token\n';
    const logged = [];
    const realErr = console.error;
    console.error = (...a) => logged.push(a.join(' '));
    try { await wa.sendWhatsAppText(expiring); } finally { console.error = realErr; }
    assert.equal(calls[0].headers.Authorization, 'Bearer test-token');
    assert.doesNotMatch(logged.join('\n'), /test-token/);
  });

  test('every template body follows Meta’s rules and matches its values', () => {
    for (const t of wa.TEMPLATES) {
      const vars = [...t.body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
      assert.deepEqual(vars, vars.map((_, i) => i + 1), `${t.name}: variables numbered 1..n in order`);
      assert.equal(vars.length, t.params.length, `${t.name}: one value per variable`);
      assert.doesNotMatch(t.body.trim(), /^\{\{|\}\}$/, `${t.name}: can’t start or end with a variable`);
      assert.match(t.name, /^[a-z0-9_]+$/, `${t.name}: lowercase and underscores only`);
      assert.equal(t.category, 'UTILITY');
      assert.ok(t.params.length <= 5, `${t.name}: few values, so Meta doesn’t refuse it as mostly variables`);
      assert.doesNotMatch(t.body, /see you back|offer|discount/i, `${t.name}: no win-back wording, which Meta files as marketing`);
    }
  });
});

describe('WhatsApp: owner tools', () => {
  test('status says what is set up, lists the templates to create, and never shows the token', async () => {
    const { guards, handler } = handlerFor('get', '/status');
    assert.ok(guards.includes(require('../../middleware/auth').ownerOnly), 'owner only');
    const r = await callController(handler, {});
    assert.equal(r.statusCode, 200);
    assert.equal(r.body.data.configured, true);
    assert.equal(r.body.data.mode, 'templates');
    assert.ok(r.body.data.templates.length >= 7);
    assert.ok(r.body.data.templates.every((t) => t.name && t.body && t.sample));
    assert.ok(r.body.data.templates.every((t) => !/\{GYM\}/.test(t.body) && /Ironside Fitness/.test(t.body)), 'bodies come with this gym’s name written in');
    assert.doesNotMatch(JSON.stringify(r.body), /test-token/);
  });

  test('the test sends the gym’s own welcome template with example values (proves it is approved)', async () => {
    const { guards, handler } = handlerFor('post', '/test');
    assert.ok(guards.includes(require('../../middleware/auth').ownerOnly), 'owner only');
    const r = await callController(handler, { body: { phone: '9820012345' } });
    assert.equal(r.statusCode, 200, JSON.stringify(r.body));
    assert.equal(calls[0].body.template.name, 'membership_welcome');
    assert.equal(calls[0].body.template.language.code, 'en');
  });

  test('status lists problems per template; one working template doesn’t hide another’s', async () => {
    reply = { status: 400, body: { error: { code: 132001 } } };
    await wa.sendWhatsAppText(expiring);
    await wa.sendWhatsAppText({ phone: '9820012345', kind: 'welcome', params: { name: 'A', plan: 'x', start: 'a', end: 'b' } });
    reply = { status: 200, body: { messages: [{ id: 'x' }] } };
    await wa.sendWhatsAppText({ phone: '9820012345', kind: 'welcome', params: { name: 'A', plan: 'x', start: 'a', end: 'b' } });
    const { handler } = handlerFor('get', '/status');
    const r = await callController(handler, {});
    assert.deepEqual(r.body.data.problems.map((p) => p.template), ['membership_expiring']);
    assert.equal(r.body.data.problems[0].reason, 'template_missing');
    assert.ok(r.body.data.problems[0].at);
  });

  test('a failed test explains why in plain words', async () => {
    reply = { status: 401, body: { error: { code: 190, message: 'Error validating access token' } } };
    const { handler } = handlerFor('post', '/test');
    const r = await callController(handler, { body: { phone: '9820012345' } });
    assert.equal(r.statusCode, 502);
    assert.match(r.body.message, /token/i);
  });
});

const crypto = require('crypto');
const signed = (body, secret = 'app-secret') => {
  const raw = Buffer.from(JSON.stringify(body));
  return { rawBody: raw, body, headers: { 'x-hub-signature-256': 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex') } };
};
const failedStatus = (code) => ({
  object: 'whatsapp_business_account',
  entry: [{ changes: [{ field: 'messages', value: { statuses: [{ id: 'wamid.1', status: 'failed', recipient_id: '919820012345', errors: [{ code, title: 'raw' }] }] } }] }],
});

describe('WhatsApp: delivery reports from Meta (webhook)', () => {
  beforeEach(() => { process.env.WHATSAPP_APP_SECRET = 'app-secret'; process.env.WHATSAPP_VERIFY_TOKEN = 'verify-me'; });

  test('Meta’s setup check is answered only with the right verify token', async () => {
    const { handler } = handlerFor('get', '/webhook');
    const ok = await callController(handler, { query: { 'hub.mode': 'subscribe', 'hub.verify_token': 'verify-me', 'hub.challenge': '12345' } });
    assert.equal(ok.statusCode, 200);
    assert.equal(String(ok.body), '12345');
    const bad = await callController(handler, { query: { 'hub.mode': 'subscribe', 'hub.verify_token': 'nope', 'hub.challenge': '1' } });
    assert.equal(bad.statusCode, 403);
  });

  test('a signed "failed" report shows up as a problem for the owner', async () => {
    await wa.sendWhatsAppText(expiring); // Meta accepted it: remember which template it was
    const { handler } = handlerFor('post', '/webhook');
    const r = await callController(handler, signed(failedStatus(131042)));
    assert.equal(r.statusCode, 200);
    const st = await callController(handlerFor('get', '/status').handler, {});
    assert.equal(st.body.data.problems[0].reason, 'payment_needed');
    assert.equal(st.body.data.problems[0].template, 'membership_expiring');
  });

  test('an unsigned or wrongly signed report is ignored', async () => {
    const { handler } = handlerFor('post', '/webhook');
    const forged = signed(failedStatus(131026), 'wrong-secret');
    const r = await callController(handler, forged);
    assert.equal(r.statusCode, 401);
    const none = await callController(handler, { body: failedStatus(131026), rawBody: Buffer.from('{}'), headers: {} });
    assert.equal(none.statusCode, 401);
    const st = await callController(handlerFor('get', '/status').handler, {});
    assert.equal(st.body.data.problems.length, 0);
  });
});

describe('WhatsApp: every message in the code matches its template', () => {
  test('each kind exists, and gives exactly the values its template needs', () => {
    const fs = require('fs');
    const path = require('path');
    const files = ['controllers/userController.js', 'controllers/authController.js', 'services/subscriptionService.js']
      .map((f) => fs.readFileSync(path.join(__dirname, '../..', f), 'utf8'));
    const seen = new Set();
    for (const src of files) {
      for (const m of src.matchAll(/kind: '([a-z_]+)',\s*params: \{/g)) {
        const t = wa.TEMPLATES.find((x) => x.kind === m[1]);
        assert.ok(t, `template for kind ${m[1]}`);
        // the keys at the top level of the params object, skipping anything nested in values
        let depth = 0; let word = ''; let quote = ''; const keys = [];
        for (let i = m.index + m[0].length - 1; i < src.length; i += 1) {
          const c = src[i];
          if (quote) { if (c === quote) quote = ''; continue; } // inside a string: not structure
          if (c === '`' || c === "'") { quote = c; word = ''; continue; }
          if ('{(['.includes(c)) depth += 1;
          else if ('})]'.includes(c)) { depth -= 1; if (depth === 0) break; }
          if (depth === 1 && /[a-z]/i.test(c)) word += c;
          else if (depth === 1 && c === ':' && word) { keys.push(word); word = ''; }
          else if (!/[a-z]/i.test(c)) word = '';
        }
        assert.deepEqual([...new Set(keys)].sort(), [...t.params].sort(), `values for ${m[1]}`);
        seen.add(m[1]);
      }
    }
    assert.deepEqual([...seen].sort(), wa.TEMPLATES.map((t) => t.kind).sort(), 'every template is used somewhere');
  });
});

describe('WhatsApp: templates Meta will approve as Utility, and that read well on a phone', () => {
  const slots = (body) => [...body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));

  for (const t of require('../../services/whatsappService').TEMPLATES) {
    test(`${t.name} follows Meta’s template rules`, () => {
      const b = t.body.replace(/\{GYM\}/g, 'Ironside Fitness');
      assert.equal(t.category, 'UTILITY');
      assert.match(t.name, /^[a-z0-9_]{1,512}$/);
      assert.ok(b.length <= 1024, 'body is at most 1024 characters');
      // Slots run 1..n in order, one per value the code sends
      assert.deepEqual(slots(b), t.params.map((_, i) => i + 1));
      assert.ok(!/^\s*\{\{/.test(b) && !/\}\}[\s.!?*]*$/.test(b), 'does not start or end with a slot');
      assert.ok(!/\}\}\s*\{\{/.test(b), 'no two slots side by side');
      assert.ok(!/\n{3,}/.test(b), 'no big empty gaps');
      assert.ok(!/[ \t]$/m.test(b), 'no stray spaces at line ends');
      // Sales words make Meta file it as Marketing (dearer, and limited)
      assert.ok(!/\b(offer|discount|% off|sale|deal|free|limited time|hurry|miss you|special)\b/i.test(b), 'no sales wording');
      // Laid out for a phone: the greeting, then the facts on their own lines
      assert.match(b, /^Hi \{\{1\}\}, /);
      if (t.params.length > 1) assert.ok(b.includes('\n'), 'facts on their own lines');
    });
  }
});
