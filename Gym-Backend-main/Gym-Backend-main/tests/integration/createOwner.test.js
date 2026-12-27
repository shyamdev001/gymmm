const { describe, test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { startDb, stopDb, clearDb } = require('./setup');

let createOwner, Admin;
before(async () => {
  await startDb();
  ({ createOwner } = require('../../scripts/createOwner'));
  Admin = require('../../models/Admin');
});
after(stopDb);
beforeEach(clearDb);

const GOOD = 'harbour7lantern';

describe('setting up a gym’s owner account', () => {
  test('creates an owner who can sign in with that password', async () => {
    const r = await createOwner({ email: ' Owner@MyGym.in ', password: GOOD, name: 'Gym Owner' });
    assert.equal(r.action, 'created');
    const a = await Admin.findOne({ email: 'owner@mygym.in' }).select('+password').lean();
    assert.equal(a.role, 'owner');
    assert.equal(a.isActive, true);
    assert.equal(a.name, 'Gym Owner');
    assert.ok(await bcrypt.compare(GOOD, a.password), 'stored as a hash that matches');
    assert.notEqual(a.password, GOOD, 'never stored as plain text');
  });

  test('refuses a weak password or a bad email, and saves nothing', async () => {
    await assert.rejects(createOwner({ email: 'owner@mygym.in', password: 'short1' }), /at least 8/);
    await assert.rejects(createOwner({ email: 'owner@mygym.in', password: 'onlyletters' }), /letters and numbers/);
    await assert.rejects(createOwner({ email: 'not-an-email', password: GOOD }), /email/i);
    assert.equal(await Admin.countDocuments({}), 0);
  });

  test('won’t quietly take over an account that already exists', async () => {
    await createOwner({ email: 'owner@mygym.in', password: GOOD });
    await assert.rejects(createOwner({ email: 'owner@mygym.in', password: 'another9password' }), /already exists/);
    const a = await Admin.findOne({ email: 'owner@mygym.in' }).select('+password').lean();
    assert.ok(await bcrypt.compare(GOOD, a.password), 'old password unchanged');
  });

  test('with reset, sets a new password, makes it an active owner, and signs out old sessions', async () => {
    const first = await Admin.create({
      email: 'desk@mygym.in', password: await bcrypt.hash('old1password', 12), role: 'receptionist', isActive: false, tokenVersion: 3,
    });
    const r = await createOwner({ email: 'desk@mygym.in', password: GOOD, reset: true });
    assert.equal(r.action, 'reset');
    const a = await Admin.findById(first._id).select('+password').lean();
    assert.equal(a.role, 'owner');
    assert.equal(a.isActive, true);
    assert.equal(a.tokenVersion, 4);
    assert.ok(await bcrypt.compare(GOOD, a.password));
  });
});
