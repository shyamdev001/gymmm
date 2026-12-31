// The /api request limit: anonymous callers share their address's bucket, signed-in staff and
// members get their own (a whole gym shares one Wi-Fi address), and a 429 is readable JSON with
// CORS headers so the browser shows "too many requests" instead of "can't reach server".
// Run: npm run test:integration
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { startDb, stopDb, dbUri } = require('./setup');

let server, base;
const ORIGIN = 'https://testgym.example.com';

const hit = (headers = {}) => fetch(`${base}/api/health`, { headers: { Origin: ORIGIN, ...headers } });

before(async () => {
  await startDb();
  process.env.VERCEL = '1';
  process.env.MONGODB_URI = dbUri();
  const app = require('../../server');
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server?.close();
  await stopDb();
});

describe('/api limiter', () => {
  test('anonymous over the limit get 429 JSON with CORS; signed-in sessions keep their own bucket', async () => {
    let last;
    for (let i = 0; i < 1001; i++) {
      last = await hit();
      if (i < 1000) await last.arrayBuffer();
    }
    assert.equal(last.status, 429);
    assert.equal(last.headers.get('access-control-allow-origin'), ORIGIN, '429 carries CORS so the browser can read it');
    const body = await last.json();
    assert.equal(body.status, 'error');
    assert.match(body.message, /too many requests/i);

    // A forged / wrong-secret token is still the anonymous address bucket
    const forged = jwt.sign({ id: 'x', role: 'admin', tokenVersion: 0 }, 'not-the-secret');
    const f = await hit({ Authorization: `Bearer ${forged}` });
    assert.equal(f.status, 429);
    await f.arrayBuffer();

    // An SSE ticket or other purpose token is not a session either
    const ticket = jwt.sign({ id: 'x', role: 'admin', purpose: 'sse' }, process.env.JWT_SECRET);
    const t = await hit({ Authorization: `Bearer ${ticket}` });
    assert.equal(t.status, 429);
    await t.arrayBuffer();

    // Real staff and member sessions on the same address are not blocked
    const staff = jwt.sign({ id: 'a1', role: 'admin', tokenVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });
    const s = await hit({ Authorization: `Bearer ${staff}` });
    assert.notEqual(s.status, 429);
    await s.arrayBuffer();
    const member = jwt.sign({ id: 'm1', role: 'member', v: 0, at: 1 }, process.env.JWT_SECRET, { expiresIn: '1h' });
    const m = await hit({ Cookie: `memberToken=${member}` });
    assert.notEqual(m.status, 429);
    await m.arrayBuffer();
  });
});
