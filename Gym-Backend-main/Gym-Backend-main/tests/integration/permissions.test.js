// Phase 1 / batch 2: staff permissions are enforced by the server, not just hidden in the UI.
// Calls the real Express app over HTTP with real staff tokens. Run: npm run test:integration
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { startDb, stopDb, makeUser, dbUri } = require('./setup');

let server, base, Admin, User, Settings;
const tokens = {};
let member;

const api = async (who, method, path, body, headers = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(who ? { Authorization: `Bearer ${tokens[who]}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* not JSON */ }
  return { status: res.status, body: json };
};

const staff = async (key, fields) => {
  const admin = await Admin.create({
    email: `${key}@gym.test`,
    password: await bcrypt.hash('Passw0rd!x', 4),
    name: key,
    ...fields,
  });
  tokens[key] = jwt.sign({ id: admin._id, role: 'admin', tokenVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });
  return admin;
};

before(async () => {
  await startDb();
  process.env.VERCEL = '1'; // export the app without listening on a fixed port
  process.env.MONGODB_URI = dbUri();
  const app = require('../../server');
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;

  Admin = require('../../models/Admin');
  User = require('../../models/User');
  Settings = require('../../models/Settings');
  await Settings.getSettings();

  await staff('owner', { role: 'owner' });
  await staff('reception', { role: 'receptionist' });
  await staff('trainer', { role: 'trainer' });
  // A receptionist the owner limited to the attendance desk only
  await staff('deskonly', { role: 'receptionist', permissions: { useCustom: true, sections: ['attendance'], actions: {} } });
  // A receptionist the owner trusts with money
  await staff('cashier', { role: 'receptionist', permissions: { useCustom: true, sections: ['members'], actions: { viewRevenue: true } } });
  // A receptionist allowed into Settings (but the UPI ID stays owner-only)
  await staff('settingsclerk', { role: 'receptionist', permissions: { useCustom: true, sections: ['settings'], actions: {} } });
  member = await makeUser();
});

after(async () => {
  await new Promise((r) => server.close(r));
  delete process.env.VERCEL;
  await stopDb();
});

describe('section permissions are enforced on the server', () => {
  test('not logged in: 401', async () => {
    assert.equal((await api(null, 'GET', '/api/users')).status, 401);
  });

  test('receptionist (default role) can use the members list but not expenses', async () => {
    assert.equal((await api('reception', 'GET', '/api/users')).status, 200);
    assert.equal((await api('reception', 'GET', '/api/expenses')).status, 403);
  });

  test('owner-only payment screens are closed to staff', async () => {
    assert.equal((await api('reception', 'GET', '/api/payments/recent')).status, 403);
    assert.equal((await api('reception', 'GET', '/api/payments/needs-review')).status, 403);
    assert.equal((await api('owner', 'GET', '/api/payments/recent')).status, 200);
  });

  test('a desk-only receptionist cannot edit, create or renew members', async () => {
    const id = member._id;
    assert.equal((await api('deskonly', 'PATCH', `/api/users/${id}`, { name: 'X' })).status, 403);
    assert.notEqual((await User.findById(id)).name, 'X', 'refused edit changed nothing');
    assert.equal((await api('deskonly', 'GET', `/api/receipt/preview/${id}`)).status, 403);
    assert.equal((await api('deskonly', 'POST', '/api/users/admin-create', {})).status, 403);
    assert.equal((await api('deskonly', 'POST', `/api/users/admin-renew/${id}`, {})).status, 403);
    assert.equal((await api('deskonly', 'PATCH', `/api/users/approve/${id}`)).status, 403);
    assert.equal((await api('deskonly', 'GET', '/api/contact')).status, 403);
    assert.equal((await api('deskonly', 'GET', '/api/plans/templates')).status, 403);
    assert.equal((await api('deskonly', 'GET', '/api/store/sales')).status, 403);
    assert.equal((await api('deskonly', 'GET', '/api/users/dashboard-summary')).status, 403);
    // ...but the desk itself works
    assert.equal((await api('deskonly', 'GET', '/api/attendance/today')).status, 200);
  });

  test('trainer cannot reach expenses or the staff list', async () => {
    assert.equal((await api('trainer', 'GET', '/api/expenses')).status, 403);
    assert.equal((await api('trainer', 'GET', '/api/staff')).status, 403);
  });
});

describe('money records', () => {
  test('staff without money rights cannot add a payment entry with any amount', async () => {
    const res = await api('reception', 'POST', `/api/users/${member._id}/membership-history`, { amount: 99999, paymentStatus: 'confirmed' });
    assert.equal(res.status, 403);
  });

  test('staff may fix contact details while the form re-sends unchanged plan/dates/status', async () => {
    const m = await User.findById(member._id).lean();
    const res = await api('reception', 'PATCH', `/api/users/${m._id}`, {
      name: 'Renamed Member',
      plan: m.plan,
      paymentStatus: m.paymentStatus,
      startDate: m.startDate,
      endDate: new Date(m.endDate).toISOString(), // same day, re-sent as the form does
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal((await User.findById(m._id)).name, 'Renamed Member');
  });

  for (const [field, value] of [
    ['endDate', '2099-01-01'],
    ['paymentStatus', 'pending'],
    ['plan', '12month'],
  ]) {
    test(`receptionist cannot change ${field}`, async () => {
      const res = await api('reception', 'PATCH', `/api/users/${member._id}`, { [field]: value });
      assert.equal(res.status, 403, JSON.stringify(res.body));
      assert.deepEqual(res.body.fields, [field]);
    });
  }

  test('re-sending the unchanged plan cannot make the server recompute the end date', async () => {
    const odd = new Date(Date.now() + 47 * 864e5); // an end date no plan would produce
    await User.updateOne({ _id: member._id }, { $set: { endDate: odd } });
    const m = await User.findById(member._id).lean();
    const res = await api('reception', 'PATCH', `/api/users/${m._id}`, { plan: m.plan, name: 'Same Plan' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(new Date((await User.findById(m._id)).endDate).getTime(), odd.getTime());
    const res2 = await api('reception', 'PATCH', `/api/users/${m._id}`, { startDate: m.startDate });
    assert.equal(res2.status, 200, JSON.stringify(res2.body));
    assert.equal(new Date((await User.findById(m._id)).endDate).getTime(), odd.getTime());
  });

  test('receptionist cannot move the start date', async () => {
    const m = await User.findById(member._id).lean();
    const moved = new Date(new Date(m.startDate).getTime() - 10 * 864e5).toISOString();
    const res = await api('reception', 'PATCH', `/api/users/${m._id}`, { startDate: moved });
    assert.equal(res.status, 403);
    assert.deepEqual(res.body.fields, ['startDate']);
  });

  test('a malformed member id is a client error, not "try again"', async () => {
    const res = await api('reception', 'PATCH', '/api/users/not-an-id', { endDate: '2030-01-01' });
    assert.notEqual(res.status, 503);
    assert.notEqual(res.status, 200);
  });

  test('a receptionist given money rights, and the owner, can change dates', async () => {
    const m = await User.findById(member._id).lean();
    const later = new Date(new Date(m.endDate).getTime() + 5 * 864e5).toISOString();
    const res = await api('cashier', 'PATCH', `/api/users/${m._id}`, { endDate: later });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const evenLater = new Date(new Date(m.endDate).getTime() + 9 * 864e5).toISOString();
    assert.equal((await api('owner', 'PATCH', `/api/users/${m._id}`, { endDate: evenLater })).status, 200);
  });
});

describe('settings', () => {
  test('staff do not receive the billing state or role permissions; the owner does', async () => {
    await Settings.updateOne({}, { $set: { 'rolePermissions.receptionist.sections': ['attendance', 'members'] } });
    const staffView = await api('reception', 'GET', '/api/settings');
    assert.equal(staffView.status, 200);
    assert.ok(staffView.body.data.planPricing, 'prices still visible');
    assert.equal(staffView.body.data.systemSubscription, undefined);
    assert.equal(staffView.body.data.rolePermissions, undefined);

    const ownerView = await api('owner', 'GET', '/api/settings');
    assert.ok(ownerView.body.data.rolePermissions);
  });

  test('staff with the Settings section: the save response is filtered too, and the UPI ID is owner-only', async () => {
    const save = await api('settingsclerk', 'PATCH', '/api/settings', { gymInfo: { tagline: 'Lift heavy' } });
    assert.equal(save.status, 200, JSON.stringify(save.body));
    assert.equal(save.body.data.systemSubscription, undefined);
    assert.equal(save.body.data.rolePermissions, undefined);

    const upi = await api('settingsclerk', 'PATCH', '/api/settings', { paymentSettings: { upiVpa: 'thief@upi' } });
    assert.equal(upi.status, 403);
    assert.notEqual((await Settings.findOne().lean()).paymentSettings?.upiVpa, 'thief@upi');

    assert.equal((await api('owner', 'PATCH', '/api/settings', { paymentSettings: { upiVpa: 'gym@upi' } })).status, 200);
  });
});

describe('admin login lockout (controller, without the rate limiter in front)', () => {
  const login = async (password, ip) => {
    const { login: handler } = require('../../controllers/authController');
    const res = { statusCode: 200, body: null };
    res.status = (c) => { res.statusCode = c; return res; };
    res.json = (b) => { res.body = b; return res; };
    res.cookie = () => res;
    await handler({ body: { email: 'owner@gym.test', password }, ip, headers: {}, get: () => undefined }, res);
    return res;
  };

  test('5 failures lock that address only; the owner still gets in from elsewhere', async () => {
    for (let i = 0; i < 5; i++) assert.equal((await login('wrong-pass', '203.0.113.9')).statusCode, 401);
    assert.equal((await login('Passw0rd!x', '203.0.113.9')).statusCode, 429, 'locked from the attacking address');
    const owner = await login('Passw0rd!x', '198.51.100.7');
    assert.equal(owner.statusCode, 200, JSON.stringify(owner.body));
  });

  test('a whole IPv6 /64 shares one lockout', async () => {
    for (let i = 0; i < 5; i++) await login('wrong-pass', `2001:db8:1:2::${i + 1}`);
    assert.equal((await login('Passw0rd!x', '2001:db8:1:2::99')).statusCode, 429);
  });
});

// One list decides when a trainer works with every member (member list, plans, the app's page choice)
const { test: t2 } = require('node:test');
const assert2 = require('node:assert/strict');
t2('a trainer granted revenue, reports, follow-ups, renewals or dashboard sees all members; others only theirs', () => {
  const { seesAllMembers } = require('../../utils/permissions');
  for (const s of ['dashboard', 'renewals', 'follow-ups', 'revenue', 'reports']) assert2.equal(seesAllMembers([s]), true, s);
  assert2.equal(seesAllMembers(['attendance', 'plans']), false);
  assert2.equal(seesAllMembers(undefined), false);
});
