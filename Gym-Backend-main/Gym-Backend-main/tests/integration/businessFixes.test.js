// Business-logic fixes: shop cash orders, PT money + soft delete, receipts (no payment,
// pay QR, per-payment numbers), expiry messages (pending renewals, windows, catch-up),
// late renewal approval, absent list, 29 Feb birthdays. Run: npm run test:integration
const { describe, test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { startDb, stopDb, clearDb, makeUser, callController } = require('./setup');

// Notifications are captured instead of sent (stubbed before the services that use them load)
const sent = [];
const emailService = require('../../services/emailService');
const whatsappService = require('../../services/whatsappService');
emailService.sendEmail = async (msg) => { sent.push({ via: 'email', to: msg.email, subject: msg.subject }); };
whatsappService.sendWhatsAppText = async (msg) => { sent.push({ via: 'whatsapp', to: msg.phone, text: msg.message }); return { ok: true }; };

let User, Product, ProductCategory, StoreSale, PTPackage, Admin, Attendance, Payment;
before(async () => {
  await startDb();
  User = require('../../models/User');
  Product = require('../../models/Product');
  ProductCategory = require('../../models/ProductCategory');
  StoreSale = require('../../models/StoreSale');
  PTPackage = require('../../models/PTPackage');
  Admin = require('../../models/Admin');
  Attendance = require('../../models/Attendance');
  Payment = require('../../models/Payment');
});
after(stopDb);
beforeEach(async () => { await clearDb(); sent.length = 0; });

const DAY = 864e5;
const OWNER = { id: String(new mongoose.Types.ObjectId()), role: 'admin', staffRole: 'owner' };
const istMidnight = () => {
  const ist = new Date(Date.now() + 5.5 * 3600e3);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 5.5 * 3600e3);
};
const istYmd = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
const paidEntry = (over = {}) => ({
  _id: new mongoose.Types.ObjectId(), type: 'join', date: new Date(), duration: '1', amount: 1500,
  paymentMode: 'cash', plan: '1month', paymentStatus: 'confirmed', paidAt: new Date(), ...over,
});

// ─── 1. Cash shop orders are not cancelled after 30 minutes ─────────────────────────
describe('expired shop orders', () => {
  const order = async (paymentMode, ageMs) => {
    const cat = await ProductCategory.create({ name: `Cat ${Math.random()}` });
    const p = await Product.create({ name: 'Whey', category: cat._id, price: 100, stockQuantity: 5 });
    const sale = await StoreSale.create({
      guestDetails: { name: 'G', phone: '9000000001' },
      items: [{ product: p._id, productName: 'Whey', quantity: 2, priceAtSale: 100 }],
      totalAmount: 200, paidAmount: 0, balanceAmount: 200, orderStatus: 'pending', paymentStatus: 'unpaid',
      paymentMode, createdAt: new Date(Date.now() - ageMs),
    });
    return { p, sale };
  };
  const release = () => require('../../services/paymentService').releaseExpiredStoreOrders({ force: true });

  test('a "pay at the counter" cash order 2 hours old keeps its stock', async () => {
    const { p, sale } = await order('cash', 2 * 3600e3);
    assert.equal(await release(), 0);
    assert.equal((await StoreSale.findById(sale._id)).orderStatus, 'pending');
    assert.equal((await Product.findById(p._id)).stockQuantity, 5);
  });

  test('an unpaid online order 2 hours old is released', async () => {
    const { p, sale } = await order('online', 2 * 3600e3);
    assert.equal(await release(), 1);
    assert.equal((await StoreSale.findById(sale._id)).orderStatus, 'cancelled');
    assert.equal((await Product.findById(p._id)).stockQuantity, 7);
  });

  test('a cash order left unpaid for over 3 days is released', async () => {
    const { sale } = await order('cash', 4 * DAY);
    assert.equal(await release(), 1);
    assert.equal((await StoreSale.findById(sale._id)).orderStatus, 'cancelled');
  });
});

// ─── 2. PT packages: soft delete, and their money in a year ─────────────────────────
describe('PT packages', () => {
  const pt = () => require('../../controllers/ptController');
  const pkg = async (over = {}) => {
    const trainer = await Admin.create({ email: `t${Math.random()}@x.test`, password: 'x'.repeat(20), role: 'trainer' });
    const member = await makeUser();
    return PTPackage.create({ user: member._id, trainer: trainer._id, packageName: '10 PT', totalSessions: 10, price: 5000, ...over });
  };

  test('deleting a package cancels it (record kept) and hides it from the list', async () => {
    const p = await pkg();
    const del = await callController(pt().deletePackage, { params: { id: String(p._id) }, user: OWNER });
    assert.equal(del.statusCode, 200, JSON.stringify(del.body));
    const kept = await PTPackage.findById(p._id);
    assert.ok(kept, 'record still there');
    assert.equal(kept.status, 'cancelled');
    assert.ok(kept.cancelledAt);
    const list = await callController(pt().listPackages, { user: OWNER });
    assert.equal(list.body.data.length, 0);
    const cancelled = await callController(pt().listPackages, { user: OWNER, query: { status: 'cancelled' } });
    assert.equal(cancelled.body.data.length, 1);
    const again = await callController(pt().deletePackage, { params: { id: String(p._id) }, user: OWNER });
    assert.equal(again.statusCode, 404);
  });

  test('PT sales for a year: IST dated, cancelled ones left out', async () => {
    await pkg({ price: 3000, startedAt: new Date('2026-03-10T06:00:00Z') });
    await pkg({ price: 7000, startedAt: new Date('2026-12-31T20:00:00Z') }); // 1 Jan 2027 IST
    await pkg({ price: 9999, startedAt: new Date('2026-04-01T06:00:00Z'), status: 'cancelled' });
    const res = await callController(pt().getCommissionSummary, { query: { view: 'sales', year: '2026' }, user: OWNER });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.data.map((r) => r.amount), [3000]);
    const next = await callController(pt().getCommissionSummary, { query: { view: 'sales', year: '2027' }, user: OWNER });
    assert.deepEqual(next.body.data.map((r) => r.amount), [7000]);
    const bad = await callController(pt().getCommissionSummary, { query: { view: 'sales', year: 'abc' }, user: OWNER });
    assert.equal(bad.statusCode, 400);
  });
});

// ─── 3/4. Receipts: no payment = no receipt; pay QR only when money is due ──────────
describe('receipt PDF', () => {
  const pdf = () => require('../../services/pdfService');
  const receipts = () => require('../../controllers/receiptController');
  const QRCode = require('qrcode');
  const withQrSpy = async (fn) => {
    const real = QRCode.toDataURL;
    const calls = [];
    QRCode.toDataURL = async (text, opts) => { calls.push(text); return real(text, opts); };
    try { await fn(); } finally { QRCode.toDataURL = real; }
    return calls;
  };

  test('a member with no confirmed payment gets 400 "No payment recorded yet", not a "paid" receipt', async () => {
    const m = await makeUser({ paymentStatus: 'pending', membershipHistory: [paidEntry({ paymentStatus: 'pending', paidAt: undefined })] });
    await assert.rejects(() => pdf().generateReceiptForDownload(m.toObject()), (e) => e.code === 'NO_PAYMENT');
    const res = await callController(receipts().downloadReceipt, { params: { userId: String(m._id) }, user: OWNER });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.message, /no payment recorded yet/i);
    const prev = await callController(receipts().previewReceipt, { params: { userId: String(m._id) }, user: OWNER });
    assert.equal(prev.statusCode, 400);
  });

  test('a fully paid receipt has no pay QR', async () => {
    const m = await makeUser({ membershipHistory: [paidEntry()] });
    const calls = await withQrSpy(async () => {
      const buf = await pdf().generateReceiptForDownload(m.toObject());
      assert.ok(Buffer.isBuffer(buf) && buf.length > 2000);
    });
    assert.equal(calls.filter((t) => String(t).startsWith('upi://')).length, 0);
  });

  test('with an unpaid renewal waiting, the QR asks for the amount due', async () => {
    const m = await makeUser({
      paymentStatus: 'pending',
      membershipHistory: [paidEntry(), paidEntry({ type: 'renewal', amount: 1200, paymentStatus: 'pending', paidAt: undefined })],
    });
    const calls = await withQrSpy(() => pdf().generateReceiptForDownload(m.toObject()));
    const upi = calls.filter((t) => String(t).startsWith('upi://'));
    assert.equal(upi.length, 1);
    assert.match(upi[0], /am=1200\.00/);
  });
});

// ─── 5. One receipt number per payment ──────────────────────────────────────────────
describe('per-payment receipt numbers', () => {
  const { ensureReceiptNo } = require('../../utils/receiptNumber');
  const { verifyRefOfReceiptNo, verifyRefOf } = require('../../utils/receiptCode');
  const receipts = () => require('../../controllers/receiptController');
  const html = (ref) => callController(receipts().verifyReceiptHtml, { params: { receiptNumber: ref } });

  test('each confirmed payment gets its own number, kept once given', async () => {
    const a = paidEntry({ amount: 1000, paidAt: new Date('2026-01-05T06:00:00Z') });
    const b = paidEntry({ type: 'renewal', amount: 1300, paidAt: new Date('2026-02-05T06:00:00Z') });
    const m = await makeUser({ membershipHistory: [a, b] });
    const [na, nb] = [await ensureReceiptNo(m._id, a), await ensureReceiptNo(m._id, b)];
    assert.match(na, /^RCP-\d{8}$/);
    assert.notEqual(na, nb);
    const fresh = await User.findById(m._id).lean();
    assert.equal(await ensureReceiptNo(m._id, fresh.membershipHistory[0]), na, 'same number next time');
    assert.equal(await ensureReceiptNo(m._id, paidEntry({ paymentStatus: 'pending' })), null, 'unpaid: no number');
  });

  test('two receipts made at once for the same payment agree on one number', async () => {
    const a = paidEntry();
    const m = await makeUser({ membershipHistory: [a] });
    const [x, y] = await Promise.all([ensureReceiptNo(m._id, { ...a }), ensureReceiptNo(m._id, { ...a })]);
    assert.equal(x, y);
  });

  test('the verify page shows the payment its number names, and needs that number’s code', async () => {
    const a = paidEntry({ amount: 1000, paidAt: new Date('2026-01-05T06:00:00Z') });
    const b = paidEntry({ type: 'renewal', amount: 1300, paidAt: new Date('2026-02-05T06:00:00Z') });
    const m = await makeUser({ name: 'Meera Pay', membershipHistory: [a, b] });
    const na = await ensureReceiptNo(m._id, a);
    const ok = await html(verifyRefOfReceiptNo(na));
    assert.equal(ok.statusCode, 200);
    assert.match(ok.body, /AUTHENTIC RECEIPT/);
    assert.match(ok.body, /Rs\. 1,000/);
    assert.match(ok.body, /Meera Pay/);
    const wrong = await html(`${na}-00000000`);
    assert.equal(wrong.statusCode, 404);
    assert.doesNotMatch(wrong.body, /Meera/);
    // The old per-member link still resolves
    const legacy = await html(verifyRefOf(m._id));
    assert.equal(legacy.statusCode, 200);
    assert.match(legacy.body, /AUTHENTIC RECEIPT/);
  });

  test('staff lookup by the new number returns that payment; receipts and links use it', async () => {
    const a = paidEntry({ amount: 1000, paidAt: new Date('2026-01-05T06:00:00Z') });
    const b = paidEntry({ type: 'renewal', amount: 1300, paidAt: new Date('2026-02-05T06:00:00Z') });
    const m = await makeUser({ membershipHistory: [a, b] });
    const na = await ensureReceiptNo(m._id, a);
    const res = await callController(receipts().verifyReceipt, { query: { receiptNumber: na }, user: OWNER });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.receipt.receiptNumber, na);
    assert.equal(res.body.data.receipt.amount, 1000);
    assert.ok(res.body.data.receipt.verifyUrl.endsWith(`/verify/${verifyRefOfReceiptNo(na)}`));
    // Old member number: latest paid payment, numbered lazily
    const old = await callController(receipts().verifyReceipt, { query: { receiptNumber: `RCP-${String(m._id).slice(-8).toUpperCase()}` }, user: OWNER });
    assert.equal(old.statusCode, 200);
    assert.equal(old.body.data.receipt.amount, 1300);
    assert.match(old.body.data.receipt.receiptNumber, /^RCP-\d{8}$/);
    // The emailed receipt link numbers the payment when it is made
    const c = paidEntry({ amount: 900 });
    const m2 = await makeUser({ membershipHistory: [c] });
    await require('../../services/pdfService').generateReceipt(m2);
    assert.match((await User.findById(m2._id).lean()).membershipHistory[0].receiptNo, /^RCP-\d{8}$/);
  });
});

// ─── 6 + 9. Expiry messages: pending renewals, "<= N days" windows, no duplicates ───
describe('expiry messages', () => {
  const svc = () => require('../../services/subscriptionService');
  const endIn = (days) => new Date(istMidnight().getTime() + days * DAY + 12 * 3600e3);
  const openRenewal = { requestedPlan: '1month', requestedStartDate: new Date(), calculatedEndDate: new Date(Date.now() + 30 * DAY), requestedAt: new Date() };

  test('a member who asked to renew gets no "expiring" or "expired" message', async () => {
    await makeUser({ endDate: endIn(3), email: 'soon@x.test', pendingRenewal: openRenewal });
    const gone = await makeUser({ endDate: new Date(istMidnight().getTime() - 6 * 3600e3), email: 'gone@x.test', pendingRenewal: openRenewal });
    await svc().checkExpiredSubscriptions();
    assert.equal(sent.length, 0, JSON.stringify(sent));
    assert.equal((await User.findById(gone._id)).subscriptionStatus, 'expired', 'still marked expired');
  });

  test('reminder windows: 7..4 days left -> one "7" reminder, then one "3", then one "1"', async () => {
    const { reminderWindowFor } = svc();
    assert.deepEqual([8, 7, 5, 4, 3, 2, 1, 0].map(reminderWindowFor), [null, 7, 7, 7, 3, 3, 1, null]);
  });

  test('a missed day still sends (5 days left gets the 7-day reminder), once', async () => {
    const m = await makeUser({ endDate: endIn(5), email: 'five@x.test' });
    await svc().sendExpiryNotices();
    await svc().sendExpiryNotices();
    const got = sent.filter((x) => x.via === 'email' && x.to === 'five@x.test');
    assert.equal(got.length, 1);
    assert.match(got[0].subject, /5 Days/);
    // Already had the 7-day one: 2 days left now falls in the 3-day window, sent once
    await User.updateOne({ _id: m._id }, { $set: { endDate: endIn(2) } });
    await User.updateOne({ _id: m._id }, { $set: { expiryReminderKey: `7d:${istYmd(endIn(2))}` } });
    await svc().sendExpiryNotices();
    await svc().sendExpiryNotices();
    assert.equal(sent.filter((x) => x.via === 'email' && x.to === 'five@x.test').length, 2);
  });

  test('midnight only marks expired; the daytime run sends the notice, once, even a day late', async () => {
    const gone = await makeUser({ endDate: new Date(istMidnight().getTime() - DAY - 6 * 3600e3), email: 'late@x.test' });
    const marked = await svc().markExpiredSubscriptions();
    assert.equal(marked.expired, 1);
    assert.equal(sent.length, 0, 'nothing sent at midnight');
    assert.equal((await User.findById(gone._id)).subscriptionStatus, 'expired');
    await svc().sendExpiryNotices();
    await svc().sendExpiryNotices();
    assert.equal(sent.filter((x) => x.via === 'email' && x.to === 'late@x.test').length, 1);
  });

  test('cron runs in India time: marking at 00:00, messages at 09:00', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '../../services/cronService.js'), 'utf8');
    assert.match(src, /'0 0 \* \* \*', runMidnightJob, IST/);
    assert.match(src, /'0 9 \* \* \*', runReminderJob, IST/);
    assert.match(src, /timezone: 'Asia\/Kolkata'/);
  });
});

// ─── 7. A renewal approved after the member lapsed starts on the approval day ───────
describe('late renewal approval', () => {
  const { addPlanDurationToDate } = require('../../utils/formatters');
  const lapsedWithRequest = async (paymentMethod = 'cash') => {
    const requestedStart = new Date(Date.now() - 19 * DAY);
    const entryId = new mongoose.Types.ObjectId();
    const m = await makeUser({
      startDate: new Date(Date.now() - 50 * DAY), endDate: new Date(Date.now() - 20 * DAY), subscriptionStatus: 'expired',
      membershipHistory: [
        paidEntry({ date: new Date(Date.now() - 50 * DAY), paidAt: new Date(Date.now() - 50 * DAY) }),
        { _id: entryId, type: 'renewal', date: requestedStart, duration: '1', amount: 1500, paymentMode: paymentMethod, plan: '1month', paymentStatus: 'pending' },
      ],
      pendingRenewal: { requestedPlan: '1month', requestedStartDate: requestedStart, calculatedEndDate: addPlanDurationToDate(requestedStart, '1month'), previousPlan: '1month', previousEndDate: new Date(Date.now() - 20 * DAY), amount: 1500, paymentMethod, requestedAt: requestedStart },
    });
    return { m, entryId };
  };
  const near = (a, b, ms = 60e3) => Math.abs(new Date(a).getTime() - new Date(b).getTime()) < ms;

  test('cash approval: starts today, ends one plan later', async () => {
    const { m, entryId } = await lapsedWithRequest('cash');
    const res = await callController(require('../../controllers/userController').approvePayment, { params: { userId: String(m._id) }, user: OWNER });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const after = await User.findById(m._id).lean();
    assert.ok(near(after.startDate, Date.now()), `start ${after.startDate}`);
    assert.ok(near(after.endDate, addPlanDurationToDate(after.startDate, '1month')));
    assert.equal(after.subscriptionStatus, 'active');
    const entry = after.membershipHistory.find((h) => String(h._id) === String(entryId));
    assert.equal(entry.paymentStatus, 'confirmed');
    assert.ok(near(entry.date, Date.now()), 'history entry moved to the new start');
  });

  test('online payment confirmed late: same rule', async () => {
    const { m, entryId } = await lapsedWithRequest('online');
    await User.updateOne({ _id: m._id }, { $set: { 'pendingRenewal.orderId': 'ORD-LATE-1' } });
    await Payment.create({ user: m._id, orderId: 'ORD-LATE-1', amount: 1500, kind: 'renewal', plan: '1month', historyEntryId: entryId, expiresAt: new Date(Date.now() + 10 * 60e3) });
    await require('../../services/paymentService').markPaymentPaid({ orderId: 'ORD-LATE-1', transactionRef: 'UTR1' });
    const after = await User.findById(m._id).lean();
    assert.ok(near(after.startDate, Date.now()), `start ${after.startDate}`);
    assert.ok(near(after.endDate, addPlanDurationToDate(after.startDate, '1month')));
  });

  test('a still-active member keeps the requested dates (starts when the old plan ends)', async () => {
    const oldEnd = new Date(Date.now() + 5 * DAY);
    const m = await makeUser({
      endDate: oldEnd,
      membershipHistory: [paidEntry(), { type: 'renewal', date: oldEnd, duration: '1', amount: 1500, paymentMode: 'cash', plan: '1month', paymentStatus: 'pending' }],
      pendingRenewal: { requestedPlan: '1month', requestedStartDate: oldEnd, calculatedEndDate: addPlanDurationToDate(oldEnd, '1month'), previousPlan: '1month', previousEndDate: oldEnd, amount: 1500, paymentMethod: 'cash', requestedAt: new Date() },
    });
    await callController(require('../../controllers/userController').approvePayment, { params: { userId: String(m._id) }, user: OWNER });
    const after = await User.findById(m._id).lean();
    assert.equal(new Date(after.startDate).getTime(), oldEnd.getTime());
  });
});

// ─── 14 + 15. Absent list and birthdays ─────────────────────────────────────────────
describe('absent members and birthdays', () => {
  const att = () => require('../../controllers/attendanceController');
  const punch = (userId, when) => Attendance.create({ userId, userName: 'x', date: istYmd(when), checkInTime: when, status: 'active', paymentStatus: 'confirmed', method: 'manual_punch' });

  test('absence counts from the latest of last punch, plan start and freeze resume, in IST days', async () => {
    const far = await makeUser({ startDate: new Date(Date.now() - 60 * DAY), name: 'Far' });
    await punch(far._id, new Date(istMidnight().getTime() - 8 * DAY + 10 * 3600e3)); // 8 IST days ago
    const unfrozen = await makeUser({ startDate: new Date(Date.now() - 60 * DAY), name: 'Back from freeze',
      freezeHistory: [{ frozenAt: new Date(Date.now() - 30 * DAY), resumedAt: new Date(Date.now() - 2 * DAY) }] });
    await punch(unfrozen._id, new Date(Date.now() - 31 * DAY));
    await makeUser({ startDate: new Date(Date.now() - 3 * DAY), name: 'New starter' });
    const recent = await makeUser({ startDate: new Date(Date.now() - 60 * DAY), name: 'Regular' });
    await punch(recent._id, new Date());

    const res = await callController(att().getAbsentMembers, { query: { days: '7' }, user: OWNER });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.data.map((u) => u.name), ['Far']);
    assert.equal(res.body.data[0].daysAbsent, 8);
  });

  test('a punch late yesterday evening is 1 day ago, not 0', () => {
    const lateYesterday = new Date(istMidnight().getTime() - 30 * 60e3); // 23:30 IST yesterday
    const ref = att().absenceReferenceDate({ startDate: new Date(Date.now() - 90 * DAY) }, lateYesterday);
    const dayNo = (d) => Math.floor((new Date(d).getTime() + 5.5 * 3600e3) / DAY);
    assert.equal(dayNo(Date.now()) - dayNo(ref), 1);
  });

  test('29 Feb birthdays are on 28 Feb in non-leap years only', () => {
    const { birthdayMatchesToday } = att();
    const dob = new Date('2000-02-29T00:00:00Z');
    assert.equal(birthdayMatchesToday(dob, '2027-02-28'), true);
    assert.equal(birthdayMatchesToday(dob, '2028-02-28'), false);
    assert.equal(birthdayMatchesToday(dob, '2028-02-29'), true);
    assert.equal(birthdayMatchesToday(new Date('1995-06-10T00:00:00Z'), '2027-06-10'), true);
  });

  test('today’s birthdays come from the database query, other days are not loaded', async () => {
    const today = istYmd(new Date());
    const [, mm, dd] = today.split('-');
    await makeUser({ name: 'Birthday Today', dob: new Date(`1990-${mm}-${dd}T00:00:00Z`) });
    await makeUser({ name: 'Other Day', dob: new Date(`1990-${mm === '06' ? '07' : '06'}-15T00:00:00Z`) });
    const res = await callController(att().getTodayMilestones, { user: OWNER });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.data.birthdaysToday.map((u) => u.name), ['Birthday Today']);
  });
});
