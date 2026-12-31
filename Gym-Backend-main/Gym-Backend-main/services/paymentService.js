const { istStartOfToday, istDaysLeft } = require('../utils/formatters');
const { maskEmail } = require('../utils/contact');
const crypto = require('crypto');
const mongoose = require('mongoose');
const QRCode = require('qrcode');
const Payment = require('../models/Payment');
const User = require('../models/User');
const { getPlanAmountAsync, addPlanDurationToDate, planDurationLabel, computeSubscriptionStatus } = require('../utils/formatters');
const { sendEmail, createStorePurchaseSuccessEmail, createPaymentConfirmationEmail } = require('./emailService');
// Loaded on first use (pdfkit is slow to load on cold start)
const generateReceipt = (...args) => require('./pdfService').generateReceipt(...args);
const { getBackendUrl } = require('../config/urls');
const { runInBackground } = require('../utils/background');

// UPI Payment Configuration (per gym): Admin → Gym Info → Payment settings,
// falling back to UPI_VPA / UPI_PAYEE_NAME in .env. See utils/branding.js.
const { getBranding } = require('../utils/branding');
const WEBHOOK_SECRET = process.env.PAYMENT_WEBHOOK_SECRET || 'changeme';

const NO_UPI_MSG = 'UPI ID is not configured. Set it in Admin → Gym Info → Payment settings (or UPI_VPA in .env).';

const generateOrderId = () =>
  `ORD-${crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(8).toString('hex')}`;

const buildUpiIntent = async ({ amount, orderId, note }) => {
  const { upiVpa, upiPayeeName } = await getBranding();
  if (!upiVpa) {
    throw new Error(NO_UPI_MSG);
  }

  const encodedNote = encodeURIComponent(note || `Gym subscription ${orderId}`);
  const encodedVPA = encodeURIComponent(upiVpa);
  const encodedName = encodeURIComponent(upiPayeeName);

  // UPI payment format: upi://pay?pa=<VPA>&pn=<Name>&am=<Amount>&cu=<Currency>&tn=<Note>&tr=<TransactionRef>
  // Important: First parameter uses ? and subsequent use &
  const upiIntent = `upi://pay?pa=${encodedVPA}&pn=${encodedName}&am=${amount.toFixed(2)}&cu=INR&tn=${encodedNote}&tr=${orderId}`;

  return upiIntent;
};

/**
 * Create a UPI order for one membershipHistory entry (server code only; never a client route).
 * The amount is the price already locked in that entry, so the order, the entry and revenue
 * always agree. `kind` is 'join' or 'renewal'.
 */
const createPayment = async ({ userId, plan, amount, kind, historyEntryId }) => {
  if (!['join', 'renewal'].includes(kind)) throw new Error('createPayment: kind must be join or renewal');
  if (!historyEntryId) throw new Error('createPayment: historyEntryId is required');

  const exists = await User.exists({ _id: userId });
  if (!exists) {
    throw new Error('User not found');
  }

  const resolvedPlan = plan;
  const resolvedAmount = Number(amount);
  // A ₹0 price (e.g. a 100% offer) has nothing to collect online: the caller must not create an order
  if (!(resolvedAmount > 0)) {
    throw new Error(`Nothing to pay online for plan '${resolvedPlan}' (amount ${amount})`);
  }

  const orderId = generateOrderId();
  const upiIntent = await buildUpiIntent({
    amount: resolvedAmount,
    orderId,
    note: `Subscription ${resolvedPlan}`
  });
  const qrImage = await QRCode.toDataURL(upiIntent, { margin: 1, scale: 6 });

  const payment = await Payment.create({
    user: userId,
    orderId,
    amount: resolvedAmount,
    currency: 'INR',
    status: 'created',
    upiIntent,
    qrImage,
    expiresAt: new Date(Date.now() + 15 * 60 * 1000),
    kind,
    plan: resolvedPlan,
    historyEntryId,
    // Mirrors kept so older readers of meta still work
    meta: { plan: resolvedPlan, isRenewal: kind === 'renewal' }
  });

  return { payment };
};

const createStorePayment = async ({ saleId, amount: _clientAmount, customerName }) => {

  // Never trust the client's amount: charge exactly what is still owed on this sale
  const StoreSale = require('../models/StoreSale');
  // Errors carry an HTTP status so the route can answer 404/409 instead of 500
  const fail = (status, message) => Object.assign(new Error(message), { status, expose: true });
  const sale = await StoreSale.findById(saleId);
  if (!sale) throw fail(404, 'Order not found');
  if (sale.orderStatus === 'cancelled') throw fail(409, 'This order was cancelled. Please order again.');
  const amount = Math.round((sale.totalAmount - (sale.paidAmount || 0)) * 100) / 100;
  if (!(amount > 0)) throw fail(409, 'This order is already paid');

  // Opening the pay page again reuses the open QR for the same amount (it used to make a
  // new order on every call, so anyone could fill the payments list)
  const open = await Payment.findOne({ sale: saleId, status: 'created', amount, expiresAt: { $gt: new Date(Date.now() + 60 * 1000) } });
  if (open) return { payment: open };

  const orderId = generateOrderId();
  const upiIntent = await buildUpiIntent({
    amount: parseFloat(amount),
    orderId,
    note: `Store Purchase ${orderId}`
  });
  const qrImage = await QRCode.toDataURL(upiIntent, { margin: 1, scale: 6 });

  const payment = await Payment.create({
    sale: saleId,
    orderId,
    amount: parseFloat(amount),
    currency: 'INR',
    status: 'created',
    upiIntent,
    qrImage,
    expiresAt: new Date(Date.now() + 15 * 60 * 1000),
    kind: 'store',
    meta: { saleId, customerName }
  });

  return { payment };
};

// How long after expiresAt a late gateway confirmation for an expired/failed order is honoured
const LATE_CONFIRM_GRACE_MS = 30 * 60 * 1000;

/**
 * Nothing used to set status 'expired', so unpaid orders stayed 'created' (and payable) forever.
 * Marks 'created' orders whose expiresAt + grace has passed as 'expired'. Pass a filter to
 * limit it (e.g. one orderId). Returns the number of orders expired.
 */
const expireStalePayments = async (filter = {}) => {
  const res = await Payment.updateMany(
    { ...filter, status: 'created', expiresAt: { $lt: new Date(Date.now() - LATE_CONFIRM_GRACE_MS) } },
    { $set: { status: 'expired' } }
  );
  return res.modifiedCount || 0;
};

/**
 * An admin settled a membership / store sale by hand (cash, desk approval). Mark its open
 * online orders 'paid' WITHOUT applying effects again, so:
 *   - the customer's /payment/:orderId page stops polling 'created' and shows success
 *   - a later webhook for the same order can't apply it a second time (claim skips 'paid')
 */
const settleOpenPaymentsManually = async (filter, reason, session) => {
  const now = new Date();
  const res = await Payment.updateMany(
    { ...filter, status: { $in: ['created', 'expired', 'failed'] } },
    {
      $set: {
        status: 'paid',
        paidAt: now,
        'meta.settledManually': true,
        'meta.settledReason': reason,
        'meta.settledAt': now
      }
    },
    session ? { session } : {}
  );
  return res.modifiedCount || 0;
};

// An unpaid ONLINE order is abandoned after 30 minutes (the UPI page was closed).
// A CASH order tells the buyer to "pay at the gym counter", which can be the next visit, so
// it keeps its stock for 3 days; staff can still cancel it sooner from the orders list.
const STORE_ORDER_TTL_MS = 30 * 60 * 1000;
const CASH_STORE_ORDER_TTL_MS = 3 * 24 * 60 * 60 * 1000;
let lastStoreReleaseAt = 0;

/**
 * Release stock from unpaid pending store orders: online ones older than 30 minutes, cash ones
 * older than 3 days (throttled to every 5 min).
 */
const releaseExpiredStoreOrders = async ({ force = false } = {}) => {
  const now = Date.now();
  if (!force && now - lastStoreReleaseAt < 5 * 60 * 1000) return 0;
  lastStoreReleaseAt = now;

  const mongoose = require('mongoose');
  const StoreSale = require('../models/StoreSale');
  const Product = require('../models/Product');
  const cutoff = new Date(now - STORE_ORDER_TTL_MS);
  const cashCutoff = new Date(now - CASH_STORE_ORDER_TTL_MS);
  const stale = {
    orderStatus: 'pending',
    paymentStatus: 'unpaid',
    paidAmount: 0,
    $or: [
      { paymentMode: 'online', createdAt: { $lt: cutoff } },
      { paymentMode: { $ne: 'online' }, createdAt: { $lt: cashCutoff } }
    ]
  };

  let released = 0;
  const seen = [];
  // Drain in batches (bounded, so one run can't hold the server forever)
  for (let batch = 0; batch < 20; batch++) {
    const staleSales = await StoreSale.find({ ...stale, _id: { $nin: seen } }).select('_id items').limit(50).lean();
    if (staleSales.length === 0) break;
    for (const sale of staleSales) {
      seen.push(sale._id);
      try {
        if (await Payment.exists({ sale: sale._id, status: 'paid' })) {
          continue; // paid but not yet marked: the payment flow / review settles it
        }
        // Claim + stock restore + payment cancel succeed or fail TOGETHER, and only the
        // instance that flips the order from pending restores its stock
        const session = await mongoose.startSession();
        let didRelease = false;
        try {
          await session.withTransaction(async () => {
            const claimed = await StoreSale.updateOne(
              { _id: sale._id, orderStatus: 'pending', paymentStatus: 'unpaid', paidAmount: 0 },
              { $set: { orderStatus: 'cancelled' } },
              { session }
            );
            didRelease = false;
            if (claimed.modifiedCount !== 1) return;
            for (const item of sale.items) {
              await Product.updateOne({ _id: item.product }, { $inc: { stockQuantity: item.quantity } }, { session });
            }
            await Payment.updateMany(
              { sale: sale._id, status: { $in: ['created', 'expired', 'failed'] } },
              { $set: { status: 'cancelled', 'meta.cancelledReason': 'unpaid_order_expired', 'meta.cancelledAt': new Date() } },
              { session }
            );
            didRelease = true;
          });
          if (didRelease) released++;
        } finally {
          await session.endSession();
        }
      } catch (err) {
        console.error(`Could not release expired store order ${sale._id}:`, err.message);
      }
    }
    if (staleSales.length < 50) break;
  }
  return released;
};


const markPaymentPaid = async ({ orderId, transactionRef }) => {
  // All DB writes (claim payment + extend membership / credit sale) run in ONE
  // transaction. The claim is an atomic conditional update, so two concurrent
  // confirmations (webhook retry, double-tap) can never both apply the effects.
  const session = await mongoose.startSession();
  let payment, paidUser = null, paidSale = null, alreadyPaid = false;
  try {
    await session.withTransaction(async () => {
      paidUser = null; paidSale = null; alreadyPaid = false; // reset on transient-error retry
      const existing = await Payment.findOne({ orderId }).session(session);
      if (!existing) throw new Error('Payment not found');

      payment = await Payment.findOneAndUpdate(
        // Only claim live orders: 'created', or 'expired'/'failed' within a short grace window
        // after expiry (a real bank confirmation that arrives late). Never 'paid' (already
        // applied, incl. manual settlement) or 'cancelled' (rejected/superseded renewal).
        // Every live status needs expiresAt within the grace window ('created' used to be
        // claimable forever); orders without expiresAt (none are created that way) stay claimable.
        {
          orderId,
          status: { $in: ['created', 'expired', 'failed'] },
          $or: [
            { expiresAt: { $gte: new Date(Date.now() - LATE_CONFIRM_GRACE_MS) } },
            { expiresAt: null }
          ]
        },
        { $set: { status: 'paid', transactionRef: transactionRef || existing.transactionRef || orderId, paidAt: new Date() } },
        { new: true, session }
      );
      if (!payment) { alreadyPaid = true; payment = existing; return; }

      if (payment.user) paidUser = await applyUserPayment(payment, session);
      if (payment.sale) paidSale = await applySalePayment(payment, session);
    });
  } finally {
    await session.endSession();
  }

  if (alreadyPaid) {
    // Not claimable: if it was a stale 'created' order, record that it has expired
    if (payment.status === 'created' && (await expireStalePayments({ orderId }))) {
      return Payment.findOne({ orderId });
    }
    return payment;
  }

  // Side effects only after a successful commit.
  // A paid membership changes dashboard counts/revenue; a paid sale changes store balances.
  // invalidateUserCaches clears all of those (plus membership history and route caches);
  // previously only the membership history cache was cleared here. Required lazily to
  // avoid a userController <-> paymentService require cycle.
  if (paidUser || paidSale) {
    try {
      require('../controllers/userController').invalidateUserCaches();
    } catch (e) {
      console.warn('Could not invalidate user caches after payment:', e.message);
    }
  }
  if (paidUser) {
    sendMembershipPaidEmail(paidUser);
  }
  if (paidSale) runInBackground('store online payment email', () => sendStorePaidEmail(paidSale._id));
  try {
    const { notifyStaff } = require('./staffNotify');
    if (paidUser) notifyStaff('payment_paid', { memberId: String(paidUser._id), name: paidUser.name, kind: paymentKindOf(payment), amount: payment.amount });
    if (paidSale) notifyStaff('store_payment_paid', { id: String(paidSale._id), name: paidSale.guestDetails?.name || 'A member', amount: payment.amount });
  } catch (e) { console.warn('Payment notification failed:', e.message); }

  return payment;
};

// What an order pays for. New orders carry `kind`; older ones only have meta.
const paymentKindOf = (p) =>
  p.kind || (p.sale ? 'store' : (p.meta?.isRenewal || p.meta?.type === 'renewal') ? 'renewal' : 'join');

// Money arrived for an order we can't apply: keep it 'paid' but flag it for the admin
const flagPaymentForReview = async (payment, reason, session) => {
  payment.needsReview = true;
  payment.reviewReason = reason;
  payment.meta = { ...(payment.meta || {}), needsReview: true, reviewReason: reason };
  await payment.save({ session });
  console.warn(`⚠️ Online payment ${payment.orderId} needs review: ${reason}`);
};

const applyUserPayment = async (payment, session) => {
    const user = await User.findById(payment.user).session(session);
    if (!user) return null;

    if (!user.membershipHistory) user.membershipHistory = [];
    const history = user.membershipHistory;
    const kind = paymentKindOf(payment);
    const plan = payment.plan || payment.meta?.plan || user.plan;
    const paidAt = payment.paidAt || new Date();

    // The entry this order pays for. New orders name it; older orders fall back to the
    // newest pending entry for the same plan (the old code took the OLDEST pending entry of
    // any plan, so the wrong plan/amount could be confirmed).
    let entry = null;
    if (payment.historyEntryId) {
      entry = history.id(payment.historyEntryId);
      if (!entry) {
        // Entry was removed (renewal rejected / superseded) after the order was created
        await flagPaymentForReview(payment, 'membership_entry_missing', session);
        return null;
      }
    } else {
      entry = [...history].reverse().find((h) => h.paymentStatus === 'pending' && h.plan === plan) || null;
    }
    if (entry && entry.paymentStatus === 'confirmed') {
      // Already paid another way (e.g. confirmed by hand): never count the money twice
      await flagPaymentForReview(payment, 'membership_entry_already_confirmed', session);
      return null;
    }

    // Plan/date effects
    if (kind === 'renewal') {
      const pr = user.pendingRenewal;
      const prMatches = pr?.requestedPlan && (!pr.orderId || pr.orderId === payment.orderId);
      if (prMatches) {
        // Paid / confirmed after the member lapsed: start now, not on the (past) requested day
        require('../utils/renewalDates').restartLapsedRenewal(user);
        user.plan = pr.requestedPlan;
        user.startDate = pr.requestedStartDate || user.startDate;
        user.endDate = pr.calculatedEndDate || user.endDate;
        user.paymentMethod = 'online';
        user.renewals = user.renewals || [];
        user.renewals.push({
          plan: pr.requestedPlan,
          startDate: pr.requestedStartDate,
          endDate: pr.calculatedEndDate,
          paymentMethod: 'online',
          renewedAt: new Date(),
          previousPlan: pr.previousPlan || user.plan,
          previousAmount: await getPlanAmountAsync(pr.previousPlan),
          newAmount: payment.amount // what was actually paid
        });
        user.pendingRenewal = null;
      } else {
        // Renewal order without a matching request: extend from the current end date
        const now = new Date();
        const existingEnd = new Date(user.endDate);
        const newStart = (!isNaN(existingEnd.getTime()) && existingEnd > now) ? existingEnd : now;
        user.plan = plan;
        user.startDate = newStart;
        user.endDate = addPlanDurationToDate(newStart, plan);
      }
      user.renewalCount = (user.renewalCount || 0) + 1;
    }
    // 'join': the dates were set at registration; only the payment is confirmed

    if (entry) {
      entry.paymentStatus = 'confirmed';
      entry.paidAt = paidAt;
      entry.paymentMode = 'online';
      if (payment.transactionRef) entry.transactionId = payment.transactionRef;
      if (Number(entry.amount) !== Number(payment.amount)) {
        // Revenue must equal the money received; keep a note of the locked price
        entry.notes = [entry.notes, `Locked price ₹${entry.amount}, paid ₹${payment.amount} online`].filter(Boolean).join(' | ');
        entry.amount = payment.amount;
      }
    } else {
      // Legacy order with no pending entry: record the money as its own entry
      history.push({
        type: kind === 'renewal' ? 'renewal' : 'join',
        date: new Date(),
        duration: planDurationLabel(plan) || '1',
        amount: payment.amount,
        paymentMode: 'online',
        plan,
        paymentStatus: 'confirmed',
        paidAt,
        transactionId: payment.transactionRef
      });
    }

    user.paymentStatus = 'confirmed';
    user.subscriptionStatus = computeSubscriptionStatus(user.endDate, { isFrozen: user.isFrozen });
    await user.save({ session });
    return user;
};

const sendMembershipPaidEmail = (user) => {
      if (user.email) {
        runInBackground('online payment email', async () => {
          try {
            let finalReceiptUrl = '';
            try {
              const receiptUrl = await generateReceipt(user);
              if (receiptUrl && typeof receiptUrl === 'string') {
                let emailBaseUrl = getBackendUrl();
                emailBaseUrl = (emailBaseUrl || '').trim();
                if (!emailBaseUrl.startsWith('http://') && !emailBaseUrl.startsWith('https://')) {
                  emailBaseUrl = `https://${emailBaseUrl}`;
                }
                emailBaseUrl = emailBaseUrl.replace(/\/+$/, '');
                const normalizedReceiptUrl = receiptUrl.startsWith('/') ? receiptUrl : `/${receiptUrl}`;
                finalReceiptUrl = `${emailBaseUrl}${normalizedReceiptUrl}`;
              }
            } catch (rErr) {
              console.warn('Could not generate receipt URL for online payment email:', rErr.message);
            }

            const isRenewal = (user.membershipHistory && user.membershipHistory.length > 1) || (user.renewals && user.renewals.length > 0);
            const emailHtml = createPaymentConfirmationEmail(user, finalReceiptUrl);
            const { name: gymName } = await getBranding();
            await sendEmail({
              email: user.email,
              subject: isRenewal ? `⭐ Renewal Confirmed - ${gymName} Official Receipt` : `⭐ Payment Confirmed - ${gymName} Official Receipt & Tax Invoice`,
              html: emailHtml
            });
            console.log('✅ Online payment confirmation email dispatched successfully to:', maskEmail(user.email));
          } catch (err) {
            console.error('❌ Failed to send online payment confirmation email:', err);
          }
        });
      }
};

const applySalePayment = async (payment, session) => {
    const StoreSale = require('../models/StoreSale');
    const SalePayment = require('../models/SalePayment');

    const sale = await StoreSale.findById(payment.sale).session(session);
    if (sale) {
      // Never revive a cancelled order. The money did arrive, so flag it for a refund.
      if (sale.orderStatus === 'cancelled') {
        payment.meta = { ...(payment.meta || {}), needsRefund: true, refundReason: 'sale_cancelled' };
        // Also on the owner's "needs review" list, or nobody sees the refund is owed
        payment.needsReview = true;
        payment.reviewReason = 'sale_cancelled';
        payment.meta.needsReview = true;
        payment.meta.reviewReason = 'sale_cancelled';
        await payment.save({ session });
        console.warn(`⚠️ Online payment ${payment.orderId} received for CANCELLED sale ${sale._id} — needs refund`);
        return null;
      }

      // Add to what was already paid (cash/partial payments), capped at the total.
      // paymentStatus/balance are recalculated by the StoreSale pre-save hook.
      const before = sale.paidAmount || 0;
      sale.paidAmount = Math.min(sale.totalAmount, before + payment.amount);
      const credited = sale.paidAmount - before; // what actually counted toward this sale
      if (sale.paidAmount >= sale.totalAmount) sale.orderStatus = 'confirmed';
      await sale.save({ session });

      if (credited < payment.amount) {
        payment.meta = { ...(payment.meta || {}), overpaidBy: payment.amount - credited, needsRefund: true, needsReview: true, reviewReason: 'overpaid' };
        payment.needsReview = true;
        payment.reviewReason = 'overpaid';
        await payment.save({ session });
      }
      if (credited <= 0) return sale;

      // Ledger records only the credited amount, so SalePayments always sum to paidAmount
      await SalePayment.create([{
        sale: sale._id,
        amount: credited,
        paymentMode: 'online',
        receivedBy: 'System',
        transactionId: payment.transactionRef,
        notes: 'Automatically confirmed via online gateway'
      }], { session });
    }
    return sale;
};

const sendStorePaidEmail = async (saleId) => {
      const StoreSale = require('../models/StoreSale');
      try {
        const fullSale = await StoreSale.findById(saleId).populate('items.product').populate('member');
        const customerEmail = fullSale.member ? fullSale.member.email : fullSale.guestDetails?.email;
        const customerName = fullSale.member ? fullSale.member.name : fullSale.guestDetails?.name;

        if (customerEmail) {
          const { name: gymName } = await getBranding();
          await sendEmail({
            email: customerEmail,
            subject: `Purchase Successful - ${gymName} Store 🎉`,
            html: createStorePurchaseSuccessEmail(fullSale, customerName)
          });
        }
      } catch (mailError) {
        console.error('Failed to send online store payment email:', mailError);
      }
};

const markPaymentFailed = async ({ orderId, reason }) => {
  // One atomic conditional update: a confirmation landing at the same moment can never be
  // overwritten to 'failed' (paid and cancelled orders are left exactly as they are).
  const updated = await Payment.findOneAndUpdate(
    { orderId, status: { $nin: ['paid', 'cancelled'] } },
    { $set: { status: 'failed', 'meta.reason': reason, 'meta.failedAt': new Date() } },
    { new: true }
  );
  if (updated) return updated;
  const existing = await Payment.findOne({ orderId });
  if (!existing) throw new Error('Payment not found');
  return existing;
};

const verifyWebhookSecret = (secret) => {
  if (!secret || !WEBHOOK_SECRET || WEBHOOK_SECRET === 'changeme') {
    return false;
  }
  const secretBuf = Buffer.from(String(secret));
  const expectedBuf = Buffer.from(String(WEBHOOK_SECRET));
  if (secretBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(secretBuf, expectedBuf);
};

module.exports = {
  paymentKindOf,
  expireStalePayments,
  releaseExpiredStoreOrders,
  settleOpenPaymentsManually,
  createPayment,
  createStorePayment,
  markPaymentPaid,
  markPaymentFailed,
  verifyWebhookSecret
};
