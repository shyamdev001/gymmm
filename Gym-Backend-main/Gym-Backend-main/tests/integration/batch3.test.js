// Phase 1 / batch 3 (ECC tdd-workflow): money and date bugs. Each describe block is a
// reproducer written BEFORE the fix. Run: npm run test:integration
const { describe, test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawnSync } = require('child_process');
const mongoose = require('mongoose');
const { startDb, stopDb, clearDb, makeUser, callController } = require('./setup');

// Notifications are captured instead of sent. Stubbed BEFORE the services that use them load.
const sent = [];
let onEmail = null;
const emailService = require('../../services/emailService');
const whatsappService = require('../../services/whatsappService');
emailService.sendEmail = async (msg) => { sent.push({ via: 'email', to: msg.email, subject: msg.subject }); if (onEmail) await onEmail(msg); };
whatsappService.sendWhatsAppText = async (msg) => { sent.push({ via: 'whatsapp', to: msg.phone, text: msg.message }); return { ok: true }; };

let User, Product, ProductCategory, StoreSale, PTPackage, Admin;
let subscriptionService, userController, storeController, ptController;

before(async () => {
  await startDb();
  User = require('../../models/User');
  Product = require('../../models/Product');
  ProductCategory = require('../../models/ProductCategory');
  StoreSale = require('../../models/StoreSale');
  PTPackage = require('../../models/PTPackage');
  Admin = require('../../models/Admin');
  subscriptionService = require('../../services/subscriptionService');
  userController = require('../../controllers/userController');
  storeController = require('../../controllers/storeController');
  ptController = require('../../controllers/ptController');
});
after(stopDb);
beforeEach(async () => { await clearDb(); sent.length = 0; onEmail = null; });

const DAY = 864e5;
// Midnight IST of today, as an instant
const istMidnight = () => {
  const ist = new Date(Date.now() + 5.5 * 3600e3);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 5.5 * 3600e3);
};
const OWNER = { id: 'o', role: 'admin', staffRole: 'owner' };

// ─── 1. Plan end dates must not depend on the server's timezone ─────────────────────
describe('plan end dates are computed in India time on any server', () => {
  const cases = [
    // [start instant, plan, expected end instant, why]
    ['2026-02-28T23:40:00.000Z', '1month', '2026-03-31T23:40:00.000Z', '1 Mar 05:10 IST + 1 month = 1 Apr 05:10 IST'],
    ['2026-03-30T21:30:00.000Z', '1month', '2026-04-29T21:30:00.000Z', '31 Mar 03:00 IST + 1 month = 30 Apr (last day)'],
    ['2026-01-31T04:30:00.000Z', '1month', '2026-02-28T04:30:00.000Z', '31 Jan + 1 month = 28 Feb'],
    ['2027-12-31T20:00:00.000Z', '12month', '2028-12-31T20:00:00.000Z', '1 Jan 01:30 IST + 1 year'],
    ['2026-02-28T23:40:00.000Z', '15_days', '2026-03-15T23:40:00.000Z', 'day plans add exact days'],
  ];
  const code = `
    const { addPlanDurationToDate } = require('./utils/formatters');
    const cases = ${JSON.stringify(cases)};
    process.stdout.write(JSON.stringify(cases.map(([s, p]) => addPlanDurationToDate(new Date(s), p).toISOString())));`;
  for (const tz of ['UTC', 'Asia/Kolkata', 'America/New_York']) {
    test(`server timezone ${tz}`, () => {
      const r = spawnSync(process.execPath, ['-e', code], {
        cwd: path.join(__dirname, '../..'), encoding: 'utf8',
        env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TZ: tz },
      });
      assert.equal(r.status, 0, r.stderr);
      const got = JSON.parse(r.stdout);
      cases.forEach(([, , want, why], i) => assert.equal(got[i], want, `${tz}: ${why}`));
    });
  }
});

// ─── 2. Midnight job: atomic expiry, no duplicate notices, right reminder days ─────
describe('midnight expiry job', () => {
  const expiredYesterday = () => new Date(istMidnight().getTime() - 6 * 3600e3); // 18:00 IST yesterday

  test('a member renewed while the job is running is NOT marked expired', async () => {
    const a = await makeUser({ endDate: expiredYesterday(), email: 'a@x.test' });
    const b = await makeUser({ endDate: expiredYesterday(), email: 'b@x.test' });
    // While the job is emailing A, the desk renews B
    onEmail = async (msg) => {
      if (msg.email === 'a@x.test') {
        await User.updateOne({ _id: b._id }, { $set: { endDate: new Date(Date.now() + 30 * DAY), subscriptionStatus: 'active' } });
      }
    };
    await subscriptionService.checkExpiredSubscriptions();
    assert.equal((await User.findById(a._id)).subscriptionStatus, 'expired');
    assert.equal((await User.findById(b._id)).subscriptionStatus, 'active', 'renewed member stays active');
    assert.ok(!sent.some((m) => m.to === 'b@x.test'), 'renewed member got no "expired" notice');
  });

  test('running the job twice sends each notice once', async () => {
    await makeUser({ endDate: expiredYesterday(), email: 'gone@x.test' });
    await makeUser({ endDate: new Date(istMidnight().getTime() + 3 * DAY + 12 * 3600e3), email: 'soon@x.test' });
    await subscriptionService.checkExpiredSubscriptions();
    await subscriptionService.checkExpiredSubscriptions();
    assert.equal(sent.filter((m) => m.via === 'email' && m.to === 'gone@x.test').length, 1);
    assert.equal(sent.filter((m) => m.via === 'email' && m.to === 'soon@x.test').length, 1);
  });

  test('"7 days left" goes 7 calendar days before, even for an evening end time', async () => {
    await makeUser({ endDate: new Date(istMidnight().getTime() + 7 * DAY + 18 * 3600e3), email: 'seven@x.test' });
    await subscriptionService.checkExpiredSubscriptions();
    const m = sent.find((x) => x.via === 'email' && x.to === 'seven@x.test');
    assert.ok(m, 'reminder sent');
    assert.match(m.subject, /7 Days/);
  });

  test('no "1 day left" reminder on the expiry day itself', async () => {
    await makeUser({ endDate: new Date(istMidnight().getTime() + 20 * 3600e3), email: 'today@x.test' });
    await subscriptionService.checkExpiredSubscriptions();
    assert.ok(!sent.some((x) => x.to === 'today@x.test' && /1 Day/.test(x.subject || '')));
  });

  test('frozen members are left alone', async () => {
    const f = await makeUser({ endDate: expiredYesterday(), isFrozen: true, subscriptionStatus: 'frozen', email: 'frozen@x.test' });
    await subscriptionService.checkExpiredSubscriptions();
    assert.equal((await User.findById(f._id)).subscriptionStatus, 'frozen');
    assert.equal(sent.length, 0);
  });

  test('the job reports what it did', async () => {
    await makeUser({ endDate: expiredYesterday() });
    await makeUser({ endDate: new Date(istMidnight().getTime() + 1 * DAY + 10 * 3600e3) });
    const result = await subscriptionService.checkExpiredSubscriptions();
    assert.deepEqual({ expired: result?.expired, reminded: result?.reminded }, { expired: 1, reminded: 1 });
  });
});

// ─── 3. A member edit must not erase a payment confirmed at the same moment ────────
describe('member edit vs. a concurrent payment', () => {
  const entry = (fields) => ({
    _id: new mongoose.Types.ObjectId(), type: 'renewal', plan: '1month', duration: '1',
    amount: 1500, paymentStatus: 'pending', paymentMode: 'cash', date: new Date(), ...fields,
  });
  // Runs `concurrent` after updateUser has read the member but before it writes
  const withConcurrentWrite = async (concurrent, fn) => {
    // Hooks the member write in updateUser (findOneAndUpdate), once
    const original = User.findOneAndUpdate;
    User.findOneAndUpdate = async function (...args) {
      User.findOneAndUpdate = original;
      await concurrent();
      return original.apply(this, args);
    };
    try { return await fn(); } finally { User.findOneAndUpdate = original; }
  };
  const edit = (user, body) => callController(userController.updateUser, { params: { id: String(user._id) }, body, user: OWNER });

  test('a renewal confirmed during a plan change is kept', async () => {
    const user = await makeUser({ paymentStatus: 'pending', membershipHistory: [entry()] });
    const paidElsewhere = entry({ paymentStatus: 'confirmed', paidAt: new Date(), amount: 4000, plan: '3month', duration: '3' });
    const res = await withConcurrentWrite(
      () => User.updateOne({ _id: user._id }, { $push: { membershipHistory: paidElsewhere } }),
      () => edit(user, { plan: '3month' })
    );
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.ok((await User.findById(user._id)).membershipHistory.id(paidElsewhere._id), 'confirmed payment still there');
  });

  test('an entry paid online during the edit is not re-priced back to pending', async () => {
    const pending = entry();
    const user = await makeUser({ paymentStatus: 'pending', membershipHistory: [pending] });
    await withConcurrentWrite(
      () => User.updateOne({ _id: user._id, 'membershipHistory._id': pending._id },
        { $set: { 'membershipHistory.$.paymentStatus': 'confirmed', 'membershipHistory.$.paidAt': new Date() } }),
      () => edit(user, { plan: '3month' })
    );
    const e = (await User.findById(user._id)).membershipHistory.id(pending._id);
    assert.equal(e.paymentStatus, 'confirmed');
    assert.equal(e.amount, 1500, 'the paid amount is not rewritten');
  });

  test('a normal plan change still re-prices the unpaid entry', async () => {
    const pending = entry();
    const user = await makeUser({ paymentStatus: 'pending', membershipHistory: [pending] });
    const res = await edit(user, { plan: '3month' });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const e = (await User.findById(user._id)).membershipHistory.id(pending._id);
    assert.equal(e.plan, '3month');
    assert.equal(e.duration, '3');
  });

  test('confirming by hand marks the pending entry paid with a paid date', async () => {
    const pending = entry();
    const user = await makeUser({ paymentStatus: 'pending', membershipHistory: [pending] });
    await edit(user, { paymentStatus: 'confirmed' });
    const e = (await User.findById(user._id)).membershipHistory.id(pending._id);
    assert.equal(e.paymentStatus, 'confirmed');
    assert.ok(e.paidAt);
  });

  test('marking a confirmed payment pending again clears its paid date', async () => {
    const paid = entry({ paymentStatus: 'confirmed', paidAt: new Date() });
    const user = await makeUser({ paymentStatus: 'confirmed', membershipHistory: [paid] });
    await edit(user, { paymentStatus: 'pending' });
    const e = (await User.findById(user._id)).membershipHistory.id(paid._id);
    assert.equal(e.paymentStatus, 'pending');
    assert.equal(e.paidAt, undefined);
  });
});

// ─── 4. Store stock ──────────────────────────────────────────────────────────────────
describe('store stock', () => {
  const setup = async (stock = 10) => {
    const cat = await ProductCategory.create({ name: `Supplements ${Date.now()}${Math.random()}` });
    return Product.create({ name: 'Whey', category: cat._id, price: 2000, stockQuantity: stock });
  };

  test('two servers releasing the same expired order restore its stock once', async () => {
    const product = await setup(7);
    await StoreSale.create({
      guestDetails: { name: 'G', phone: '9000000000' },
      items: [{ product: product._id, productName: 'Whey', quantity: 3, priceAtSale: 2000 }],
      totalAmount: 6000, paidAmount: 0, balanceAmount: 6000,
      orderStatus: 'pending', paymentStatus: 'unpaid', paymentMode: 'online',
      createdAt: new Date(Date.now() - 2 * 3600e3),
    });
    // Two independent copies of the service = two server instances, each with its own throttle
    const load = () => {
      delete require.cache[require.resolve('../../services/paymentService')];
      return require('../../services/paymentService');
    };
    const one = load();
    const two = load();
    await Promise.all([one.releaseExpiredStoreOrders(), two.releaseExpiredStoreOrders()]);
    assert.equal((await Product.findById(product._id)).stockQuantity, 10, 'stock back to 7 + 3, not 7 + 6');
  });

  test('editing a product does not overwrite stock sold since the form was opened', async () => {
    const product = await setup(10);
    await Product.updateOne({ _id: product._id }, { $inc: { stockQuantity: -2 } }); // a sale after the form loaded
    const res = await callController(storeController.updateProduct, {
      params: { id: String(product._id) },
      body: { price: 2200, stockQuantity: 10, previousStockQuantity: 10 }, // form re-sends what it loaded
    });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const p = await Product.findById(product._id);
    assert.equal(p.price, 2200);
    assert.equal(p.stockQuantity, 8);
  });

  test('adding stock in the form adds to the live count', async () => {
    const product = await setup(10);
    await Product.updateOne({ _id: product._id }, { $inc: { stockQuantity: -2 } });
    await callController(storeController.updateProduct, {
      params: { id: String(product._id) }, body: { stockQuantity: 15, previousStockQuantity: 10 },
    });
    assert.equal((await Product.findById(product._id)).stockQuantity, 13);
  });

  test('stock can never go below zero, and protected fields are ignored', async () => {
    const product = await setup(3);
    const res = await callController(storeController.updateProduct, {
      params: { id: String(product._id) }, body: { stockQuantity: 0, previousStockQuantity: 10, createdAt: '2000-01-01' },
    });
    assert.equal(res.statusCode, 409, JSON.stringify(res.body));
    const p = await Product.findById(product._id);
    assert.equal(p.stockQuantity, 3);
    assert.notEqual(new Date(p.createdAt).getUTCFullYear(), 2000);
  });
});

// ─── 5. PT session punch ─────────────────────────────────────────────────────────────
describe('PT session punch', () => {
  const pkg = async () => {
    const trainer = await Admin.create({ email: `t${Date.now()}${Math.random()}@x.test`, password: 'x'.repeat(20), role: 'trainer' });
    const member = await makeUser();
    return PTPackage.create({ user: member._id, trainer: trainer._id, packageName: '10 sessions', totalSessions: 10, price: 5000 });
  };
  const punch = (p) => callController(ptController.punchSession, { params: { id: String(p._id) }, body: {}, user: { id: String(p.trainer), role: 'admin', staffRole: 'owner' } });

  test('a double tap counts one session', async () => {
    const p = await pkg();
    const [r1, r2] = await Promise.all([punch(p), punch(p)]);
    assert.deepEqual([r1.statusCode, r2.statusCode].sort(), [200, 409]);
    assert.equal((await PTPackage.findById(p._id)).usedSessions, 1);
  });

  test('a second punch right after is refused with a clear message', async () => {
    const p = await pkg();
    await punch(p);
    const again = await punch(p);
    assert.equal(again.statusCode, 409);
    assert.match(again.body.message, /just now|already/i);
  });

  test('a punch after the guard window counts again', async () => {
    const p = await pkg();
    await punch(p);
    await PTPackage.updateOne({ _id: p._id }, { $set: { lastPunchAt: new Date(Date.now() - 5 * 60e3) } }, { strict: false });
    assert.equal((await punch(p)).statusCode, 200);
    assert.equal((await PTPackage.findById(p._id)).usedSessions, 2);
  });
});

// ─── 6. "Start of day" / "end of day" are India days on any server ──────────────────
describe('India day boundaries on any server', () => {
  const code = `
    const f = require('./utils/formatters');
    const out = {
      start: f.istStartOfDay(new Date('2026-03-15')).toISOString(),          // date-picker value
      startLate: f.istStartOfDay(new Date('2026-03-15T20:00:00Z')).toISOString(), // 16 Mar 01:30 IST
      end: f.istEndOfDay(new Date('2026-03-15')).toISOString(),
      parts: f.istDateFromParts(2026, 3, 15).toISOString(),
      bad: f.istDateFromParts(2026, 2, 30),
    };
    process.stdout.write(JSON.stringify(out));`;
  for (const tz of ['UTC', 'America/New_York']) {
    test(`server timezone ${tz}`, () => {
      const r = spawnSync(process.execPath, ['-e', code], {
        cwd: path.join(__dirname, '../..'), encoding: 'utf8',
        env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TZ: tz },
      });
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(JSON.parse(r.stdout), {
        start: '2026-03-14T18:30:00.000Z',
        startLate: '2026-03-15T18:30:00.000Z',
        end: '2026-03-15T18:29:59.999Z',
        parts: '2026-03-14T18:30:00.000Z',
        bad: null,
      });
    });
  }
});

// ─── 7. Smaller money/data items from the batch 1–2 reviews ─────────────────────────
describe('smaller data-integrity items', () => {
  const Attendance = () => require('../../models/Attendance');
  const todayIst = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

  test('freezing a member who checked in today keeps the attendance status valid', async () => {
    const user = await makeUser();
    await Attendance().collection.insertOne({ userId: user._id, date: todayIst(), status: 'active', paymentStatus: 'confirmed', plan: '1month', checkInTime: new Date() });
    // An edit that ends up with status 'frozen' (frozen member, new end date)
    await User.updateOne({ _id: user._id }, { $set: { isFrozen: true, subscriptionStatus: 'frozen' } });
    const res = await callController(userController.updateUser, { params: { id: String(user._id) }, body: { endDate: new Date(Date.now() + 40 * DAY).toISOString() }, user: OWNER });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const row = await Attendance().findOne({ userId: user._id }).lean();
    assert.ok(['active', 'expiring', 'expired'].includes(row.status), `attendance status "${row.status}" is not a valid value`);
  });

  test('member list: a negative page or limit is not a server error', async () => {
    await makeUser();
    const res = await callController(userController.getAllUsers, { query: { page: '-3', limit: '-10' }, user: OWNER });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  });

  test('member list: a huge limit is capped', async () => {
    const res = await callController(userController.getAllUsers, { query: { page: '1', limit: '100000' }, user: OWNER });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const limit = res.body?.pagination?.limit ?? res.body?.data?.pagination?.limit;
    assert.ok(limit === undefined || limit <= 500, `limit ${limit} not capped`);
  });

  test('recording an OLD payment does not move the member back to that old plan', async () => {
    const user = await makeUser({ plan: '3month', endDate: new Date(Date.now() + 60 * DAY) });
    const res = await callController(userController.addMembershipHistory, {
      params: { userId: String(user._id) }, user: OWNER,
      body: { type: 'renewal', date: new Date(Date.now() - 400 * DAY).toISOString(), duration: '1', amount: 1500, paymentMode: 'cash', plan: '1month', paymentStatus: 'confirmed' },
    });
    assert.ok([200, 201].includes(res.statusCode), JSON.stringify(res.body));
    const after = await User.findById(user._id);
    assert.equal(after.plan, '3month', 'current plan kept');
    assert.equal(after.endDate.getTime(), user.endDate.getTime(), 'current end date kept');
    assert.equal(after.subscriptionStatus, 'active');
    assert.equal(after.membershipHistory.length, 1, 'the old payment is still recorded');
  });

  test('a new payment entry dated today still renews the member', async () => {
    const user = await makeUser({ endDate: new Date(Date.now() - 2 * DAY), subscriptionStatus: 'expired' });
    await callController(userController.addMembershipHistory, {
      params: { userId: String(user._id) }, user: OWNER,
      body: { type: 'renewal', date: new Date().toISOString(), duration: '1', amount: 1500, paymentMode: 'cash', plan: '1month', paymentStatus: 'confirmed' },
    });
    const after = await User.findById(user._id);
    assert.equal(after.subscriptionStatus, 'active');
    assert.ok(after.endDate > new Date(Date.now() + 25 * DAY));
  });

  test('payroll: syncing the same salary twice records one expense', async () => {
    const staffController = require('../../controllers/staffController');
    const Expense = require('../../models/Expense');
    await Expense.init();
    const body = { staffName: 'Ravi', amount: 12000, daysWorked: 26, month: 10, year: 2026, paymentMethod: 'Cash' };
    const [a, b] = await Promise.all([
      callController(staffController.syncPayrollExpense, { body, user: OWNER }),
      callController(staffController.syncPayrollExpense, { body, user: OWNER }),
    ]);
    assert.deepEqual([a.statusCode, b.statusCode].sort(), [201, 409]);
    assert.equal(await Expense.countDocuments({ category: 'Salaries' }), 1);
    // A different month is a new salary
    const c = await callController(staffController.syncPayrollExpense, { body: { ...body, month: 11 }, user: OWNER });
    assert.equal(c.statusCode, 201);
  });

  test('store: two shoppers buying the last unit at once cannot oversell', async () => {
    const cat = await ProductCategory.create({ name: `Cat ${Math.random()}` });
    const p = await Product.create({ name: 'Bar', category: cat._id, price: 100, stockQuantity: 1 });
    const buy = (n) => callController(storeController.createSale, {
      body: { items: [{ productId: String(p._id), quantity: 1 }], customerName: `Buyer ${n}`, customerPhone: `98765432${n}0`, paymentMode: 'cash' },
      user: undefined,
    });
    const results = await Promise.all([buy(1), buy(2), buy(3)]);
    const ok = results.filter((r) => r.statusCode === 201 || r.statusCode === 200);
    assert.equal(ok.length, 1, results.map((r) => `${r.statusCode} ${JSON.stringify(r.body).slice(0, 80)}`).join(' | '));
    assert.equal((await Product.findById(p._id)).stockQuantity, 0);
    for (const r of results.filter((x) => !ok.includes(x))) {
      assert.match(JSON.stringify(r.body), /stock|available/i, 'loser is told it is out of stock, not a raw database error');
    }
  });
});

// ─── 8. Fixes from the ECC security review of batch 3 ───────────────────────────────
describe('security review follow-ups', () => {
  const product = async (stock = 100, price = 100) => {
    const cat = await ProductCategory.create({ name: `Cat ${Math.random()}` });
    return Product.create({ name: 'Bar', category: cat._id, price, stockQuantity: stock });
  };
  const checkout = (body) => callController(storeController.createSale, { body: { paymentMode: 'online', customerName: 'Guest', customerPhone: '9876543210', ...body }, user: undefined });

  test('public checkout rejects too many order lines', async () => {
    const p = await product();
    const items = Array.from({ length: 21 }, () => ({ productId: String(p._id), quantity: 1 }));
    const res = await checkout({ items });
    assert.equal(res.statusCode, 400);
    assert.equal((await Product.findById(p._id)).stockQuantity, 100);
  });

  test('public checkout caps quantity per line', async () => {
    const p = await product();
    const res = await checkout({ items: [{ productId: String(p._id), quantity: 60 }] });
    assert.equal(res.statusCode, 400);
  });

  test('one phone number cannot hold more than 3 unpaid orders', async () => {
    const p = await product();
    for (let i = 0; i < 3; i++) {
      const r = await checkout({ items: [{ productId: String(p._id), quantity: 1 }] });
      assert.equal(r.statusCode, 201, JSON.stringify(r.body));
    }
    const fourth = await checkout({ items: [{ productId: String(p._id), quantity: 1 }] });
    assert.equal(fourth.statusCode, 429, JSON.stringify(fourth.body));
    assert.equal((await Product.findById(p._id)).stockQuantity, 97);
  });

  test('unexpected checkout errors do not leak internals', async () => {
    const p = await product();
    const res = await checkout({ items: [{ productId: String(p._id), quantity: 1 }], customerEmail: { nested: 'x' } });
    assert.ok(res.statusCode >= 400);
    assert.doesNotMatch(JSON.stringify(res.body), /TypeError|is not a function|Cast to|validation failed|path `/i);
  });

  test('a stock edit with a nonsense "previous" count is refused', async () => {
    const p = await product(10);
    const res = await callController(storeController.updateProduct, { params: { id: String(p._id) }, body: { stockQuantity: 5, previousStockQuantity: -1000000 } });
    assert.equal(res.statusCode, 400);
    assert.equal((await Product.findById(p._id)).stockQuantity, 10);
  });

  test('when every channel fails, the reminder is counted as failed and retried next run', async () => {
    await makeUser({ endDate: new Date(istMidnight().getTime() + 3 * DAY + 12 * 3600e3), email: 'down@x.test' });
    const realEmail = emailService.sendEmail;
    const realWa = whatsappService.sendWhatsAppText;
    emailService.sendEmail = async () => { throw new Error('SMTP down'); };
    whatsappService.sendWhatsAppText = async () => ({ ok: false, error: 'not configured' });
    let first;
    try { first = await subscriptionService.checkExpiredSubscriptions(); } finally {
      emailService.sendEmail = realEmail;
      whatsappService.sendWhatsAppText = realWa;
    }
    assert.equal(first.failed, 1, JSON.stringify(first));
    assert.equal(first.reminded, 0);
    const second = await subscriptionService.checkExpiredSubscriptions();
    assert.equal(second.reminded, 1, 'retried once the channels work again');
  });

  test('deleted members get no expiry notices', async () => {
    await makeUser({ endDate: new Date(istMidnight().getTime() - 6 * 3600e3), isDeleted: true, email: 'deleted@x.test' });
    await subscriptionService.checkExpiredSubscriptions();
    assert.ok(!sent.some((m) => m.to === 'deleted@x.test'));
  });

  test('member edit answers 409 if the unpaid entry changed meanwhile, and changes nothing', async () => {
    const pending = { _id: new mongoose.Types.ObjectId(), type: 'renewal', plan: '1month', duration: '1', amount: 1500, paymentStatus: 'pending', paymentMode: 'cash', date: new Date() };
    const user = await makeUser({ paymentStatus: 'pending', membershipHistory: [pending] });
    const original = User.findByIdAndUpdate;
    const originalOne = User.findOneAndUpdate;
    let hooked = false;
    const race = async () => {
      if (hooked) return; hooked = true;
      await User.updateOne({ _id: user._id, 'membershipHistory._id': pending._id }, { $set: { 'membershipHistory.$.paymentStatus': 'confirmed', 'membershipHistory.$.paidAt': new Date() } });
    };
    User.findByIdAndUpdate = async function (...a) { await race(); return original.apply(this, a); };
    User.findOneAndUpdate = async function (...a) { await race(); return originalOne.apply(this, a); };
    let res;
    try {
      res = await callController(userController.updateUser, { params: { id: String(user._id) }, body: { plan: '3month' }, user: OWNER });
    } finally { User.findByIdAndUpdate = original; User.findOneAndUpdate = originalOne; }
    assert.equal(res.statusCode, 409, JSON.stringify(res.body));
    assert.equal((await User.findById(user._id)).plan, '1month', 'plan not changed either');
  });
});

// ─── 9. Fixes from the ECC code review of batch 3 ───────────────────────────────────
describe('code review follow-ups', () => {
  const fs = require('fs');
  const root = path.join(__dirname, '../..');
  const serverFiles = () => ['controllers', 'services', 'utils', 'routes']
    .flatMap((d) => fs.readdirSync(path.join(root, d)).filter((f) => f.endsWith('.js')).map((f) => path.join(d, f)));

  test('every date shown to people is formatted in India time (no server-timezone dates)', () => {
    const offenders = [];
    for (const file of serverFiles()) {
      const src = fs.readFileSync(path.join(root, file), 'utf8');
      // toLocaleDateString / toLocaleTimeString always format a date; toLocaleString does when called on a Date
      const re = /(toLocale(?:Date|Time)String|Date\([^()]*\)\.toLocaleString|Date\.toLocaleString)\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g;
      let m;
      while ((m = re.exec(src))) {
        if (!/timeZone/.test(m[2])) offenders.push(`${file}:${src.slice(0, m.index).split('\n').length} ${m[0].slice(0, 60)}`);
      }
    }
    assert.deepEqual(offenders, []);
  });

  test('a start date of 15 Mar prints as 15/03 on a UTC server', () => {
    const code = `const f = require('./utils/formatters');
      const start = f.istStartOfDay(new Date('2026-03-15'));
      process.stdout.write(f.formatIstDate(start) + '|' + f.formatIstDate(f.addPlanDurationToDate(start, '1month')));`;
    const r = spawnSync(process.execPath, ['-e', code], { cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TZ: 'UTC' } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, '15/03/2026|15/04/2026');
  });

  test('an old payment is filed in date order, so data-health sees no plan mismatch', async () => {
    const { checkMembership, latestEntry } = require('../../utils/membershipState');
    const current = { _id: new mongoose.Types.ObjectId(), type: 'renewal', plan: '3month', duration: '3', amount: 4000, paymentStatus: 'confirmed', paymentMode: 'cash', date: new Date(), paidAt: new Date() };
    const user = await makeUser({ plan: '3month', endDate: addDays(90), membershipHistory: [current] });
    await callController(userController.addMembershipHistory, {
      params: { userId: String(user._id) }, user: OWNER,
      body: { type: 'renewal', date: new Date(Date.now() - 400 * DAY).toISOString(), duration: '1', amount: 1500, paymentMode: 'cash', plan: '1month', paymentStatus: 'confirmed' },
    });
    const after = await User.findById(user._id).lean();
    assert.equal(after.membershipHistory.length, 2);
    assert.equal(String(latestEntry(after)._id), String(current._id), 'the current plan stays the latest entry');
    assert.ok(!checkMembership(after).some((i) => i.code === 'plan_mismatch'), JSON.stringify(checkMembership(after)));
  });

  test('a garbage start date is a 400, not a server error', async () => {
    const user = await makeUser();
    const res = await callController(userController.updateUser, { params: { id: String(user._id) }, body: { startDate: 'garbage' }, user: OWNER });
    assert.equal(res.statusCode, 400, JSON.stringify(res.body));
  });

  test('payroll: two staff with the same name can both be paid in a month', async () => {
    const staffController = require('../../controllers/staffController');
    const Expense = require('../../models/Expense');
    await Expense.init();
    const base = { staffName: 'Ravi', amount: 12000, daysWorked: 26, month: 10, year: 2026 };
    const a = await callController(staffController.syncPayrollExpense, { body: { ...base, staffId: String(new mongoose.Types.ObjectId()) }, user: OWNER });
    const b = await callController(staffController.syncPayrollExpense, { body: { ...base, staffId: String(new mongoose.Types.ObjectId()) }, user: OWNER });
    assert.deepEqual([a.statusCode, b.statusCode], [201, 201], JSON.stringify(b.body));
  });

  test('CSV import rejects a 3-digit year', () => {
    const code = `const { parseDate } = require('./controllers/importController')._test;
      process.stdout.write(JSON.stringify([parseDate('15/03/202') ?? 'bad', parseDate('15/03/26') && parseDate('15/03/26').toISOString()]));`;
    const r = spawnSync(process.execPath, ['-e', code], { cwd: root, encoding: 'utf8', env: { ...process.env, TZ: 'UTC' } });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), ['bad', '2026-03-14T18:30:00.000Z']);
  });

  test('a "15d" duration on an unknown plan adds 15 days, not 15 months', async () => {
    const user = await makeUser({ endDate: new Date(Date.now() - DAY), subscriptionStatus: 'expired' });
    const start = istMidnight();
    await callController(userController.addMembershipHistory, {
      params: { userId: String(user._id) }, user: OWNER,
      body: { type: 'renewal', date: start.toISOString(), duration: '15d', amount: 500, paymentMode: 'cash', plan: 'custom-trial', paymentStatus: 'confirmed' },
    });
    const after = await User.findById(user._id);
    const days = Math.round((after.endDate - start) / DAY);
    assert.ok(days === 15 || after.plan !== 'custom-trial', `end date is ${days} days after start`);
  });
});

const addDays = (n) => new Date(Date.now() + n * 864e5);

describe('expired store orders', () => {
  test('a forced run releases every expired order, even more than one batch of 50', async () => {
    const cat = await ProductCategory.create({ name: `Cat ${Math.random()}` });
    const p = await Product.create({ name: 'Gel', category: cat._id, price: 50, stockQuantity: 0 });
    const old = new Date(Date.now() - 2 * 3600e3);
    await StoreSale.insertMany(Array.from({ length: 60 }, (_, i) => ({
      guestDetails: { name: `G${i}`, phone: `90000${String(i).padStart(5, '0')}` },
      items: [{ product: p._id, productName: 'Gel', quantity: 1, priceAtSale: 50 }],
      totalAmount: 50, paidAmount: 0, balanceAmount: 50, orderStatus: 'pending', paymentStatus: 'unpaid', paymentMode: 'online', createdAt: old,
    })));
    const { releaseExpiredStoreOrders } = require('../../services/paymentService');
    const released = await releaseExpiredStoreOrders({ force: true });
    assert.equal(released, 60);
    assert.equal((await Product.findById(p._id)).stockQuantity, 60);
    assert.equal(await releaseExpiredStoreOrders({ force: true }), 0, 'second run finds nothing');
  });
});
