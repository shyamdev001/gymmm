// Business-logic loopholes found in the security review (members and front-desk staff).
// Each test names the trick it stops.
const { describe, test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { startDb, stopDb, clearDb, makeUser, callController } = require('./setup');

let users, pt, store, User, Admin, PTPackage;
before(async () => {
  await startDb();
  users = require('../../controllers/userController');
  pt = require('../../controllers/ptController');
  store = require('../../controllers/storeController');
  User = require('../../models/User');
  Admin = require('../../models/Admin');
  PTPackage = require('../../models/PTPackage');
});
after(stopDb);
beforeEach(clearDb);

const DAY = 864e5;
const OWNER = { id: 'o', role: 'admin', staffRole: 'owner' };
const DESK = { id: 'r', role: 'receptionist', staffRole: 'receptionist', permissions: { actions: {} } };
const TRAINER = (id) => ({ id: String(id), role: 'trainer', staffRole: 'trainer' });

describe('start dates', () => {
  const join = (startDate) => callController(users.register, {
    user: undefined,
    body: {
      name: 'Asha', email: `a${Date.now()}@x.test`, phone: `98${String(Date.now()).slice(-8)}`,
      gender: 'Female', address: 'x', plan: '1month', paymentMethod: 'cash', startDate,
    },
  });

  test('LOOPHOLE: the public join form refuses a far-future start (1 month paid = years valid)', async () => {
    const res = await join(new Date(Date.now() + 400 * DAY).toISOString());
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.field, 'startDate');
    assert.equal(await User.countDocuments({}), 0);
  });

  test('the public join form accepts today', async () => {
    const res = await join(new Date().toISOString());
    assert.ok([200, 201].includes(res.statusCode), JSON.stringify(res.body));
  });

  test('LOOPHOLE: the front desk cannot renew starting years ahead; the owner can', async () => {
    const u = await makeUser();
    const far = new Date(Date.now() + 3 * 365 * DAY).toISOString();
    const body = { plan: '1month', paymentMethod: 'cash', manualStartDate: far };
    const desk = await callController(users.adminRenewMembership, { params: { userId: String(u._id) }, body, user: DESK });
    assert.equal(desk.statusCode, 403);
    const before = await User.findById(u._id).lean();
    assert.equal(new Date(before.endDate).getTime(), new Date(u.endDate).getTime(), 'nothing changed');
    const owner = await callController(users.adminRenewMembership, { params: { userId: String(u._id) }, body, user: OWNER });
    assert.ok([200, 201].includes(owner.statusCode), JSON.stringify(owner.body));
  });

  test('LOOPHOLE: the front desk cannot add a member starting far in the future', async () => {
    const res = await callController(users.adminCreateMember, {
      user: DESK,
      body: { name: 'B', email: 'b@x.test', phone: '9123456780', gender: 'Male', address: 'x', plan: '1month', paymentMethod: 'cash', startDate: new Date(Date.now() + 200 * DAY).toISOString() },
    });
    assert.equal(res.statusCode, 403);
  });
});

describe('pausing a membership', () => {
  test('LOOPHOLE: an ended membership cannot be paused (to collect free days on resume)', async () => {
    const u = await makeUser({ endDate: new Date(Date.now() - 5 * DAY) });
    const res = await callController(users.freezeMembership, { params: { userId: String(u._id) }, body: {}, user: DESK });
    assert.equal(res.statusCode, 400);
    assert.equal((await User.findById(u._id)).isFrozen, false);
  });

  test('LOOPHOLE: the front desk gives back at most 90 days a year; the owner can give more', async () => {
    const u = await makeUser();
    await User.updateOne({ _id: u._id }, { $set: { isFrozen: true, frozenAt: new Date(Date.now() - 200 * DAY), subscriptionStatus: 'frozen' } });
    const desk = await callController(users.unfreezeMembership, { params: { userId: String(u._id) }, user: DESK });
    assert.equal(desk.statusCode, 200, JSON.stringify(desk.body));
    assert.equal(desk.body.data.daysExtended, 90);

    const v = await makeUser();
    await User.updateOne({ _id: v._id }, { $set: { isFrozen: true, frozenAt: new Date(Date.now() - 200 * DAY), subscriptionStatus: 'frozen' } });
    const owner = await callController(users.unfreezeMembership, { params: { userId: String(v._id) }, user: OWNER });
    assert.ok(owner.body.data.daysExtended >= 199);
  });
});

describe('renewals', () => {
  test('LOOPHOLE: a member cannot renew on top of an unpaid join (two periods for one payment)', async () => {
    const u = await makeUser({ paymentStatus: 'pending' });
    const res = await callController(users.memberRenewMembership, { member: { _id: u._id }, body: { plan: '1month', paymentMethod: 'cash' } });
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.code, 'JOIN_UNPAID');
  });

  test('rejecting a renewal keeps days added while it waited (a freeze resumed meanwhile)', async () => {
    const u = await makeUser();
    const r = await callController(users.memberRenewMembership, { member: { _id: u._id }, body: { plan: '1month', paymentMethod: 'cash' } });
    assert.ok([200, 201].includes(r.statusCode), JSON.stringify(r.body));
    const later = new Date(new Date(u.endDate).getTime() + 10 * DAY); // e.g. 10 paused days given back
    await User.updateOne({ _id: u._id }, { $set: { endDate: later } });
    const rej = await callController(users.rejectRenewal, { params: { userId: String(u._id) }, body: {}, user: OWNER });
    assert.equal(rej.statusCode, 200, JSON.stringify(rej.body));
    assert.equal(new Date((await User.findById(u._id)).endDate).getTime(), later.getTime());
  });
});

describe('personal training', () => {
  test('LOOPHOLE: a trainer cannot create a package (and its commission) for themselves', async () => {
    const trainer = await Admin.create({ email: 't@x.test', password: 'x'.repeat(20), role: 'trainer' });
    const u = await makeUser();
    const res = await callController(pt.createPackage, {
      user: TRAINER(trainer._id),
      body: { userId: String(u._id), trainerId: String(trainer._id), totalSessions: 10, price: 100000, commissionPct: 100 },
    });
    assert.equal(res.statusCode, 403);
    assert.equal(await PTPackage.countDocuments({}), 0);
  });

  test('LOOPHOLE: the front desk cannot pick the commission; it stays the standard one', async () => {
    const trainer = await Admin.create({ email: 't2@x.test', password: 'x'.repeat(20), role: 'trainer' });
    const u = await makeUser();
    const res = await callController(pt.createPackage, {
      user: DESK,
      body: { userId: String(u._id), trainerId: String(trainer._id), totalSessions: 10, price: 5000, commissionPct: 100 },
    });
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    assert.equal((await PTPackage.findOne({})).commissionPct, 40);
  });
});

describe('shop and sign-in', () => {
  test('LOOPHOLE: one guest order cannot hold more than 10 units of stock', async () => {
    const id = String(new mongoose.Types.ObjectId());
    const res = await callController(store.createSale, {
      user: undefined,
      body: { items: [{ productId: id, quantity: 6 }, { productId: String(new mongoose.Types.ObjectId()), quantity: 5 }], paymentMode: 'online', customerName: 'G', customerPhone: '9876543210' },
    });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /at most 10/i);
  });

  test('LOOPHOLE: forgot-password answers the same for staff and unknown emails', async () => {
    await Admin.create({ email: 'boss@gym.test', password: 'x'.repeat(20), role: 'owner' });
    // The controller keeps its own reference to sendEmail: load a fresh copy with a fake one
    const emailService = require('../../services/emailService');
    const real = emailService.sendEmail;
    const authPath = require.resolve('../../controllers/authController');
    emailService.sendEmail = async () => ({ messageId: 't' });
    delete require.cache[authPath];
    try {
      const fresh = require(authPath);
      const known = await callController(fresh.forgotPassword, { body: { email: 'boss@gym.test' }, user: undefined });
      const unknown = await callController(fresh.forgotPassword, { body: { email: 'nobody@gym.test' }, user: undefined });
      assert.equal(known.statusCode, 200, JSON.stringify(known.body));
      assert.equal(known.body.message, unknown.body.message);
    } finally {
      emailService.sendEmail = real;
      delete require.cache[authPath];
    }
  });
});

describe('whole-app sweep fixes', () => {
  test('renewing a paused member gives the paused days back first', async () => {
    const end = new Date(Date.now() + 10 * DAY);
    const u = await makeUser({ endDate: end });
    await User.updateOne({ _id: u._id }, { $set: { isFrozen: true, frozenAt: new Date(Date.now() - 5 * DAY), subscriptionStatus: 'frozen' } });
    const res = await callController(users.adminRenewMembership, { params: { userId: String(u._id) }, body: { plan: '1month', paymentMethod: 'cash' }, user: OWNER });
    assert.ok([200, 201].includes(res.statusCode), JSON.stringify(res.body));
    const after = await User.findById(u._id).lean();
    assert.equal(after.isFrozen, false);
    // new plan starts after old end + 5 paused days
    assert.ok(new Date(after.startDate).getTime() >= end.getTime() + 4 * DAY, 'paused days kept');
    assert.equal(after.freezeHistory.at(-1).daysFrozen, 5);
  });

  test('a paused member cannot renew through the emailed link either', async () => {
    const u = await makeUser({ isFrozen: true });
    const res = await callController(users.memberRenewMembership, { member: { _id: u._id }, body: { plan: '1month', paymentMethod: 'cash' } });
    assert.equal(res.statusCode, 409);
  });

  test('removing a member twice does not mangle them again', async () => {
    const u = await makeUser();
    const first = await callController(users.deleteUser, { params: { id: String(u._id) }, user: OWNER });
    assert.equal(first.statusCode, 200, JSON.stringify(first.body));
    const name = (await User.findById(u._id)).name;
    const second = await callController(users.deleteUser, { params: { id: String(u._id) }, user: OWNER });
    assert.equal(second.statusCode, 404);
    assert.equal((await User.findById(u._id)).name, name);
  });

  test('"your membership has expired" is refused for an active member', async () => {
    const u = await makeUser({ endDate: new Date(Date.now() + 20 * DAY) });
    const res = await callController(users.notifyExpiredMember, { params: { userId: String(u._id) }, body: {}, user: OWNER });
    assert.equal(res.statusCode, 409);
  });

  test('a malformed id in the URL answers 400, not a server error', async () => {
    const { validIdParam } = require('../../middleware/validId');
    let status = 0; let called = false;
    const res = { status(c) { status = c; return this; }, json() { return this; } };
    validIdParam({}, res, () => { called = true; }, 'not-an-id');
    assert.equal(status, 400);
    assert.equal(called, false);
    validIdParam({}, res, () => { called = true; }, String(new mongoose.Types.ObjectId()));
    assert.equal(called, true);
  });

  test('bad input when adding a member is a 400 with a plain message', async () => {
    const res = await callController(users.adminCreateMember, {
      user: OWNER,
      body: { name: 'C', email: 'c@x.test', phone: 9123456781, gender: 'Nope', address: 'x', plan: '1month', paymentMethod: 'cash', startDate: new Date().toISOString() },
    });
    assert.equal(res.statusCode, 400, JSON.stringify(res.body));
  });
});
