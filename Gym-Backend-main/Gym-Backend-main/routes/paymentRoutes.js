const express = require('express');
const router = express.Router();
require('../middleware/validId').guardIds(router);
const {
  paymentKindOf,
  expireStalePayments,
  createStorePayment,
  markPaymentPaid,
  markPaymentFailed,
  verifyWebhookSecret
} = require('../services/paymentService');
const Payment = require('../models/Payment');
const User = require('../models/User');
const { protect, ownerOnly } = require('../middleware/auth');

// (POST /create removed: it was public, accepted any userId/plan, and the client never used it.
// Membership orders are created by registration and renewal on the server.)

// Create payment for store sale
const { requireFeature } = require('../utils/features');
const { rateLimit } = require('../middleware/rateLimiter');
const storePayLimiter = rateLimit({ prefix: 'store_pay', windowMs: 15 * 60 * 1000, max: 20, message: 'Too many payment attempts. Please try again in a few minutes.' });
router.post('/create-store', requireFeature('store'), storePayLimiter, async (req, res) => {
  try {
    const { saleId, amount } = req.body || {};
    const customerName = typeof req.body?.customerName === 'string' ? req.body.customerName.slice(0, 80) : undefined;
    if (!saleId || !require('mongoose').Types.ObjectId.isValid(String(saleId))) {
      return res.status(400).json({ status: 'error', message: 'Order not found. Please try again from the shop.' });
    }
    const { payment } = await createStorePayment({ saleId, amount, customerName });
    return res.status(201).json({
      status: 'success',
      data: {
        orderId: payment.orderId,
        paymentId: payment._id,
        upiIntent: payment.upiIntent,
        qrImage: payment.qrImage,
        amount: payment.amount,
        currency: payment.currency,
        expiresAt: payment.expiresAt,
        status: payment.status
      }
    });
  } catch (error) {
    if (error.expose) return res.status(error.status || 400).json({ status: 'error', message: error.message });
    console.error('Create store payment error:', error);
    return res.status(500).json({ status: 'error', message: 'Could not start the payment. Please try again.' });
  }
});

// What the order is for, so the payment page can show the right copy / destination
// Client contract: 'store' | 'renewal' | 'membership' (a join is reported as 'membership')
const paymentKind = (p) => {
  const k = paymentKindOf(p);
  return k === 'join' ? 'membership' : k;
};

// Public status check for polling
router.get('/status/:orderId', async (req, res) => {
  try {
    await expireStalePayments({ orderId: req.params.orderId });
    const payment = await Payment.findOne({ orderId: req.params.orderId }).lean();
    if (!payment) {
      return res.status(404).json({ status: 'error', message: 'Payment not found' });
    }
    return res.json({
      status: 'success',
      data: {
        orderId: payment.orderId,
        state: payment.status,
        paidAt: payment.paidAt,
        transactionRef: payment.transactionRef,
        expiresAt: payment.expiresAt,
        kind: paymentKind(payment)
      }
    });
  } catch (error) {
    console.error('Status error:', error);
    return res.status(500).json({ status: 'error', message: 'Failed to fetch status' });
  }
});

// Get full payment details including QR code
router.get('/details/:orderId', async (req, res) => {
  try {
    const payment = await Payment.findOne({ orderId: req.params.orderId }).lean();
    if (!payment) {
      return res.status(404).json({ status: 'error', message: 'Payment not found' });
    }
    return res.json({
      status: 'success',
      data: {
        orderId: payment.orderId,
        paymentId: payment._id,
        upiIntent: payment.upiIntent,
        qrImage: payment.qrImage,
        amount: payment.amount,
        currency: payment.currency,
        expiresAt: payment.expiresAt,
        status: payment.status,
        kind: paymentKind(payment)
      }
    });
  } catch (error) {
    console.error('Payment details error:', error);
    return res.status(500).json({ status: 'error', message: 'Failed to fetch payment details' });
  }
});

// Payment confirmation webhook (secured by header secret). Only an explicit success status
// with the exact order amount marks an order paid; anything else changes nothing.
const PAID_STATUSES = new Set(['paid', 'success', 'captured', 'completed']);
const FAILED_STATUSES = new Set(['failed', 'failure', 'declined']);
router.post('/webhook', async (req, res) => {
  try {
    const provided = req.headers['x-webhook-secret'];
    if (!verifyWebhookSecret(provided)) {
      return res.status(401).json({ status: 'error', message: 'Invalid webhook secret' });
    }

    const { orderId, transactionRef, status, amount } = req.body || {};
    if (!orderId || typeof orderId !== 'string') {
      return res.status(400).json({ status: 'error', message: 'orderId required' });
    }

    const order = await Payment.findOne({ orderId }).select('orderId amount status').lean();
    if (!order) {
      // 404, not 500: a gateway retries 5xx forever
      return res.status(404).json({ status: 'error', message: 'Payment not found' });
    }

    const state = String(status || '').toLowerCase();
    let payment;
    if (PAID_STATUSES.has(state)) {
      // Money in must match the order exactly (to the paisa), or nothing is applied.
      const paid = Number(amount);
      if (!Number.isFinite(paid) || Math.round(paid * 100) !== Math.round(Number(order.amount) * 100)) {
        console.warn(`Webhook amount mismatch for ${orderId}: got ${amount}, expected ${order.amount}`);
        return res.status(409).json({ status: 'error', message: 'Amount does not match the order' });
      }
      payment = await markPaymentPaid({ orderId, transactionRef });
      if (payment.status !== 'paid') {
        // Order was cancelled or past its grace window: the money is real, so a person must look
        await Payment.updateOne({ _id: payment._id }, { $set: {
          needsReview: true, reviewReason: 'paid_after_order_closed',
          'meta.needsReview': true, 'meta.reviewReason': 'paid_after_order_closed', 'meta.lateTransactionRef': transactionRef || null,
        } });
        console.warn(`Webhook: money received for closed order ${orderId} (${payment.status}); flagged for review`);
        return res.json({ status: 'success', data: { orderId, state: payment.status, needsReview: true } });
      }
    } else if (FAILED_STATUSES.has(state)) {
      payment = await markPaymentFailed({ orderId, reason: 'webhook_failed' });
    } else {
      // pending / refunded / unknown: acknowledge so the gateway stops retrying, change nothing
      return res.json({ status: 'success', data: { orderId, state: order.status, ignored: true } });
    }

    return res.json({ status: 'success', data: { orderId: payment.orderId, state: payment.status } });
  } catch (error) {
    console.error('Webhook error:', error);
    return res.status(500).json({ status: 'error', message: 'Failed to process webhook' });
  }
});

// Admin: paid online orders that could not be applied automatically (see flagPaymentForReview)
const REVIEW_FILTER = { $or: [{ needsReview: true }, { 'meta.needsReview': true }], reviewedAt: null };

router.get('/needs-review', protect, ownerOnly, async (req, res) => {
  try {
    const payments = await Payment.find(REVIEW_FILTER)
      .sort({ createdAt: -1 })
      .limit(100)
      .populate('user', 'name phone plan')
      .select('orderId amount status paidAt transactionRef kind plan meta reviewReason user createdAt')
      .lean();
    return res.json({
      status: 'success',
      data: payments.map(p => ({
        id: p._id,
        orderId: p.orderId,
        amount: p.amount,
        paidAt: p.paidAt,
        transactionRef: p.transactionRef,
        kind: paymentKindOf(p),
        plan: p.plan || p.meta?.plan || null,
        reason: p.reviewReason || p.meta?.reviewReason || 'unknown',
        member: p.user ? { id: p.user._id, name: p.user.name, phone: p.user.phone, plan: p.user.plan } : null,
        createdAt: p.createdAt
      }))
    });
  } catch (error) {
    console.error('Needs-review list error:', error);
    return res.status(500).json({ status: 'error', message: 'Failed to fetch payments needing review' });
  }
});

// Admin: mark a flagged payment as handled (refunded, applied by hand, etc.). Writes a note; never changes money.
router.post('/:id/resolve-review', protect, ownerOnly, async (req, res) => {
  try {
    if (!require('mongoose').isValidObjectId(req.params.id)) {
      return res.status(400).json({ status: 'error', message: 'Invalid payment id' });
    }
    const note = String(req.body?.note || '').trim().slice(0, 500);
    if (!note) {
      return res.status(400).json({ status: 'error', message: 'Write what you did (e.g. "refunded" or "added 1 month by hand")' });
    }
    const payment = await Payment.findOneAndUpdate(
      { _id: req.params.id, ...REVIEW_FILTER },
      { $set: { needsReview: false, 'meta.needsReview': false, reviewedAt: new Date(), reviewNote: note } },
      { new: true }
    );
    if (!payment) {
      return res.status(404).json({ status: 'error', message: 'Payment not found or already resolved' });
    }
    return res.json({ status: 'success', data: { id: payment._id, reviewedAt: payment.reviewedAt } });
  } catch (error) {
    console.error('Resolve review error:', error);
    return res.status(500).json({ status: 'error', message: 'Failed to resolve payment' });
  }
});

// Admin helper: list recent payments (protected route)
router.get('/recent', protect, ownerOnly, async (req, res) => {
  try {
    const payments = await Payment.find().sort({ createdAt: -1 }).limit(20).lean();
    return res.json({ status: 'success', data: payments });
  } catch (error) {
    console.error('Recent payments error:', error);
    return res.status(500).json({ status: 'error', message: 'Failed to fetch payments' });
  }
});

module.exports = router;

