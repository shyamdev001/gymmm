// Changing how a member paid (cash <-> online) from the edit form is saved, and the payment
// record it describes says the same. Run: npm run test:integration
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { startDb, stopDb, dbUri } = require('./setup');

let server, base, User, token;
const api = async (method, path, body) => {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const mkMember = (phone, paymentStatus) => {
  const start = new Date(); const end = new Date(Date.now() + 30 * 864e5);
  return User.create({
    name: `Member ${phone}`, email: `${phone}@pm.test`, phone, gender: 'Male', address: 'Pune', plan: '1month',
    originalJoinDate: start, startDate: start, endDate: end, paymentMethod: 'cash', paymentStatus,
    membershipHistory: [{ type: 'join', date: start, duration: '1', amount: 1500, paymentMode: 'cash', plan: '1month', paymentStatus, ...(paymentStatus === 'confirmed' ? { paidAt: start } : {}) }],
  });
};

before(async () => {
  await startDb();
  process.env.VERCEL = '1';
  process.env.MONGODB_URI = dbUri();
  server = require('../../server').listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  User = require('../../models/User');
  await require('../../models/Settings').getSettings();
  const Admin = require('../../models/Admin');
  const a = await Admin.create({ email: 'owner@pm.test', password: await bcrypt.hash('Passw0rd!x', 4), name: 'Owner', role: 'owner' });
  token = jwt.sign({ id: a._id, role: 'admin', tokenVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });
});
after(async () => { await new Promise((r) => server.close(r)); delete process.env.VERCEL; await stopDb(); });

for (const status of ['confirmed', 'pending']) {
  test(`a ${status} cash member can be changed to online`, async () => {
    const m = await mkMember(status === 'confirmed' ? '9811100001' : '9811100002', status);
    const r = await api('PATCH', `/api/users/${m._id}`, { paymentMethod: 'online' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const fresh = await User.findById(m._id).lean();
    assert.equal(fresh.paymentMethod, 'online');
    assert.equal(fresh.membershipHistory.at(-1).paymentMode, 'online', 'the payment record says online too');
  });
}
