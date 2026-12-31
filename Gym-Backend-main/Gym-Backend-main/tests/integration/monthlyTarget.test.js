// Monthly takings target on the staff dashboard: the owner sets it, staff who handle money see it,
// others (trainers, desk staff without revenue rights) never get the figure. Run: npm run test:integration
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { startDb, stopDb, dbUri } = require('./setup');

let server, base, Admin;
const tok = {};
const sign = (a) => jwt.sign({ id: a._id, role: 'admin', tokenVersion: a.tokenVersion || 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });
const api = async (method, path, body, token) => {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};

before(async () => {
  await startDb();
  process.env.VERCEL = '1';
  process.env.MONGODB_URI = dbUri();
  server = require('../../server').listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  Admin = require('../../models/Admin');
  await require('../../models/Settings').getSettings();
  const password = await bcrypt.hash('Passw0rd!x', 4);
  const mk = async (key, extra) => { tok[key] = sign(await Admin.create({ email: `${key}@mt.test`, password, name: key, ...extra })); };
  await mk('owner', { role: 'owner' });
  await mk('trainer', { role: 'trainer' });
  await mk('desk', { role: 'receptionist', permissions: { useCustom: true, sections: ['dashboard', 'settings'], actions: {} } });
  await mk('cashier', { role: 'receptionist', permissions: { useCustom: true, sections: ['dashboard'], actions: { viewRevenue: true } } });
});

after(async () => {
  await new Promise((r) => server.close(r));
  delete process.env.VERCEL;
  await stopDb();
});

test('the owner sets a monthly target and reads it back', async () => {
  const put = await api('PATCH', '/api/settings', { monthlyTarget: 250000 }, tok.owner);
  assert.equal(put.status, 200);
  const get = await api('GET', '/api/settings', null, tok.owner);
  assert.equal(get.body.data.monthlyTarget, 250000);
});

test('a bad target is refused with a clear message', async () => {
  for (const bad of [-5, 'lots', 200000000, null]) {
    const r = await api('PATCH', '/api/settings', { monthlyTarget: bad }, tok.owner);
    assert.equal(r.status, 400, `value ${bad}`);
    assert.equal(r.body.field, 'monthlyTarget');
  }
});

test('only the owner can change it, even staff with settings access', async () => {
  const r = await api('PATCH', '/api/settings', { monthlyTarget: 1 }, tok.desk);
  assert.equal(r.status, 403);
  const get = await api('GET', '/api/settings', null, tok.owner);
  assert.equal(get.body.data.monthlyTarget, 250000);
});

test('staff who handle money see it; trainers and desk staff without revenue rights do not', async () => {
  const cashier = await api('GET', '/api/settings', null, tok.cashier);
  assert.equal(cashier.status, 200);
  assert.equal(cashier.body.data.monthlyTarget, 250000);
  for (const who of ['trainer', 'desk']) {
    const r = await api('GET', '/api/settings', null, tok[who]);
    assert.equal(r.body?.data?.monthlyTarget, undefined, who);
  }
});

test('the public gym info never carries it', async () => {
  const r = await api('GET', '/api/settings/gym-info');
  assert.equal(JSON.stringify(r.body).includes('monthlyTarget'), false);
});
