// Error reporting must never carry passwords, PINs, codes or member details to Sentry.
// A local server stands in for Sentry; nothing leaves this machine.
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');

describe('Sentry privacy', () => {
  test('a login and a crash send no body, password, PIN or query token', async () => {
    const received = [];
    const sink = http.createServer((req, res) => {
      let b = '';
      req.on('data', (c) => { b += c; });
      req.on('end', () => { received.push(b); res.end('{}'); });
    });
    await new Promise((r) => sink.listen(0, '127.0.0.1', r));
    const dsn = `http://publickey@127.0.0.1:${sink.address().port}/1`;

    const code = `
      const { Sentry } = require('./instrument');
      const express = require('express');
      const app = express();
      app.use(express.json());
      app.post('/api/auth/login', (req, res) => res.json({ ok: true }));
      app.get('/boom', () => { throw new Error('boom'); });
      Sentry.setupExpressErrorHandler(app);
      const s = app.listen(0, async () => {
        const b = 'http://127.0.0.1:' + s.address().port;
        await fetch(b + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: 'asha.verma@gmail.com', password: 'Secret-pass-99', pin: '583914', otp: '771204' }) });
        await fetch(b + '/boom?token=signed-receipt-token-xyz');
        await Sentry.flush(3000);
        process.exit(0);
      });`;
    await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['-e', code], {
        cwd: ROOT,
        env: { ...process.env, SENTRY_DSN: dsn, SENTRY_TRACES_SAMPLE_RATE: '1', NODE_ENV: 'production', DOTENV_CONFIG_PATH: 'none' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const t = setTimeout(() => { child.kill(); reject(new Error('child timed out')); }, 30000);
      child.on('exit', () => { clearTimeout(t); resolve(); });
    });
    sink.close();

    const all = received.join('\n');
    assert.ok(all.includes('boom'), 'the crash itself still reaches Sentry');
    for (const secret of ['Secret-pass-99', '583914', '771204', 'asha.verma', 'signed-receipt-token-xyz']) {
      assert.ok(!all.includes(secret), `${secret} was sent to Sentry`);
    }
  });
});
