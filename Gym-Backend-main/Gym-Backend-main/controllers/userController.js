const { badInput } = require('../utils/badInput');
const v = require('../utils/validate');
const DAY = 24 * 60 * 60 * 1000;
// Membership dates set by hand: not before 2000, and not years ahead (a typo like 20266)
const MEMBERSHIP_MIN = new Date('2000-01-01T00:00:00Z');
const membershipDate = (value, field, label) => v.date(value, field, {
  label, min: MEMBERSHIP_MIN, max: new Date(Date.now() + 5 * 366 * DAY),
  rangeMessage: `${label} must be between the year 2000 and 5 years from today.`
});
const { DEFAULT_MEMBER_PHOTO } = require('../config/urls');
const { istStartOfToday, istStartOfDay, istDaysLeft, computeSubscriptionStatus, istDaysBetween } = require('../utils/formatters');

const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * Is this start date within [from - back days, from + ahead days] (IST days)? A start date
 * moves the whole membership: a far-future one turns a 1-month payment into a pass that
 * looks valid for years, so the public form and staff without money rights are kept close
 * to today.
 */
const startDateWithin = (date, { from = new Date(), back = 0, ahead = 30 } = {}) => {
  const d = istStartOfDay(new Date(date)).getTime();
  const base = istStartOfDay(new Date(from)).getTime();
  return d >= base - back * DAY_MS && d <= base + ahead * DAY_MS;
};
const User = require('../models/User');
const Attendance = require('../models/Attendance');
const StoreSale = require('../models/StoreSale');
const { sendEmail, createRegistrationEmail, createPaymentConfirmationEmail, escapeHtml } = require('../services/emailService');
// Loaded on first use: pdfkit + fonts add ~0.8s to every serverless cold start
const generateReceipt = (...args) => require('../services/pdfService').generateReceipt(...args);
const { uploadToCloudinary, deleteFromCloudinary } = require('../services/cloudinaryService');
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
// Note: email is sent via sendEmail() from emailService, not via transporter directly
const { sendWhatsAppText, formatPhoneE164 } = require('../services/whatsappService');
const { getBackendUrl, getFrontendUrl, getAssetUrl } = require('../config/urls');
const { isAllowedOrigin, toOrigin } = require('../config/origins');
const logger = require('../utils/logger');
const { actorOf } = require('../utils/actor');
/** What the reminder screen shows: what went out, and why anything didn't */
const reminderMessage = (user, emailSent, waSent) => {
  const { hasRealEmail } = require('../services/emailService');
  const noEmail = !hasRealEmail(user.email);
  if (emailSent && waSent) return 'Reminder sent by email and WhatsApp.';
  if (emailSent) return user.phone ? 'Reminder sent by email. WhatsApp wasn’t delivered.' : 'Reminder sent by email.';
  if (waSent) return noEmail ? 'Reminder sent on WhatsApp. There’s no email on file.' : 'Reminder sent on WhatsApp. The email wasn’t delivered.';
  return noEmail ? 'Nothing was sent: there’s no email on file and WhatsApp wasn’t delivered.' : 'Nothing was sent: neither the email nor WhatsApp was delivered.';
};

/** For messages sent alongside WhatsApp: a failed or impossible email must not stop the rest */
const sendEmailQuietly = (opts) => sendEmail(opts).catch((e) => logger.warn('Email not sent: %s', e.message));
const { runInBackground } = require('../utils/background');
const { normalizePhone, normalizeEmail, findContactConflict, conflictMessage, maskEmail } = require('../utils/contact');
const { isValidDuration } = require('../utils/membershipState');
const {
  getPlanAmount,
  getPlanAmountAsync,
  calculateDiscountedPrice,
  getPlanDisplayName,
  parsePlanMonths,
  addPlanDurationToDate,
  addMonthsToDate,
  planDurationLabel,
  isPurchasablePlanAsync,
  isValidPlan,
  formatIndianPrice
} = require('../utils/formatters');
const { clearMembershipHistoryCache } = require('../utils/cacheManager');

const { clearCache } = require('../middleware/cache');

let dashboardSummaryCache = { data: null, timestamp: 0 };
let dashboardStatsCache = { data: null, timestamp: 0 };
// Store balance per member/guest for the members list (was exports._balanceCache, which
// invalidateUserCaches never cleared, so balances stayed stale for up to 2 minutes)
let balanceCache = { data: null, timestamp: 0 };
const BALANCE_CACHE_TTL = 2 * 60 * 1000;
const CACHE_DURATION = 2 * 60 * 1000; // 2 minutes — shorter than Vercel's ~5min cold-start window

// Save with optimistic concurrency: fails if the member document changed since we
// read it (e.g. a double-clicked approve/renew running in parallel), so the same
// renewal can never be applied twice. Sends a 409 and returns false on conflict.
const saveUserGuarded = async (user, res) => {
  user.increment();
  try {
    await user.save();
    return true;
  } catch (err) {
    if (err && err.name === 'VersionError') {
      res.status(409).json({
        status: 'error',
        message: 'This member was just updated by another request. Please refresh and try again.'
      });
      return false;
    }
    throw err;
  }
};

const invalidateUserCaches = () => {
  dashboardSummaryCache = { data: null, timestamp: 0 };
  dashboardStatsCache = { data: null, timestamp: 0 };
  balanceCache = { data: null, timestamp: 0 };
  clearMembershipHistoryCache();
  // Clear the 30-second route cache middleware as well
  try {
    // Only member data: a bare clearCache() also wiped the store / gallery caches
    clearCache('/api/users/');
  } catch (err) {
    console.error('Error clearing route response cache:', err);
  }
};

const syncTodayAttendance = async (userId, fields = {}) => {
  try {
    const todayIst = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());

    // Attendance rows only know active/expiring/expired (a 'frozen' or 'pending' member
    // keeps the status the row had at check-in) and pending/confirmed payments
    const safe = {};
    if (['active', 'expiring', 'expired'].includes(fields.status)) safe.status = fields.status;
    if (['pending', 'confirmed'].includes(fields.paymentStatus)) safe.paymentStatus = fields.paymentStatus;
    if (typeof fields.plan === 'string' && fields.plan) safe.plan = fields.plan;
    if (Object.keys(safe).length === 0) return;
    await Attendance.updateOne(
      { userId, date: todayIst },
      { $set: safe },
      { runValidators: true }
    );
  } catch (err) {
    logger.warn('Could not sync today attendance for user %s: %s', userId, err.message);
  }
};

exports.invalidateUserCaches = invalidateUserCaches;

const verifyRenewalJwt = (token) => {
  const renewalSecret = process.env.RENEWAL_JWT_SECRET || (process.env.JWT_SECRET + '_renewal');
  const decoded = jwt.verify(token, renewalSecret);
  if (!decoded || decoded.typ !== 'member_renewal' || !decoded.userId) {
    const err = new Error('Invalid renewal token');
    err.name = 'JsonWebTokenError';
    throw err;
  }
  return decoded;
};

/**
 * One pass over non-deleted members producing every dashboard count. Shared by
 * getDashboardSummary and getDashboardStats (which used to run 10 separate
 * countDocuments, several with case-insensitive regexes, in 3 sequential rounds).
 */
const planIs = (regex, today) => ({
  $and: [
    { $regexMatch: { input: { $ifNull: ['$plan', ''] }, regex } },
    { $gte: ['$endDate', today] }
  ]
});
const countIf = (cond) => ({ $sum: { $cond: [cond, 1, 0] } });
const memberMetricsPipeline = (today, sevenDaysFromNow) => [
  { $match: { isDeleted: { $ne: true } } },
  { $project: { _id: 0, paymentStatus: 1, endDate: 1, plan: 1, isFrozen: 1 } },
  {
    $group: {
      _id: null,
      total: { $sum: 1 },
      paid: countIf({ $eq: ['$paymentStatus', 'confirmed'] }),
      pending: countIf({ $eq: ['$paymentStatus', 'pending'] }),
      // A paused member's stored end date moves on resume: not expired
      expired: countIf({ $and: [{ $lt: ['$endDate', today] }, { $ne: ['$isFrozen', true] }] }),
      monthly: countIf(planIs(/^1_?months?(_?plan)?$/i, today)),
      twoMonth: countIf(planIs(/^2_?months?(_?plan)?$/i, today)),
      threeMonth: countIf(planIs(/^3_?months?(_?plan)?$/i, today)),
      sixMonth: countIf(planIs(/^6_?months?(_?plan)?$/i, today)),
      yearly: countIf(planIs(/^(yearly|1_?years?|12_?months?)(_?plan)?$/i, today)),
      expiringSoon: countIf({ $and: [{ $gte: ['$endDate', today] }, { $lte: ['$endDate', sevenDaysFromNow] }] })
    }
  },
  { $project: { _id: 0 } }
];
const EMPTY_METRICS = {
  total: 0, paid: 0, pending: 0, expired: 0, monthly: 0, twoMonth: 0,
  threeMonth: 0, sixMonth: 0, yearly: 0, expiringSoon: 0
};

exports.getDashboardSummary = async (req, res) => {
  try {
    const now = Date.now();
    if (req.query.forceRefresh !== 'true' && dashboardSummaryCache.data && (now - dashboardSummaryCache.timestamp < CACHE_DURATION)) {
      return res.status(200).json({ status: 'success', data: dashboardSummaryCache.data, cached: true });
    }

    const today = istStartOfToday();
    // End of day 7 (IST), matching the client's daysLeft <= 7
    const sevenDaysFromNow = new Date(today.getTime() + 8 * 24 * 60 * 60 * 1000 - 1);

    const summary = await User.aggregate([
      {
        $facet: {
          metrics: memberMetricsPipeline(today, sevenDaysFromNow),
          revenue: [
            // Revenue should include deleted users who left, but exclude mistakes/duplicates
            { $match: { excludeFromRevenue: { $ne: true }, membershipHistory: { $exists: true, $ne: [] } } },
            { $unwind: '$membershipHistory' },
            { $match: { 'membershipHistory.paymentStatus': 'confirmed' } },
            {
              $group: {
                _id: null,
                totalRevenue: { $sum: '$membershipHistory.amount' }
              }
            }
          ]
        }
      }
    ]);

    const result = {
      ...EMPTY_METRICS,
      ...summary[0].metrics[0],
      totalRevenue: summary[0].revenue[0]?.totalRevenue || 0
    };

    dashboardSummaryCache = { data: result, timestamp: now };

    res.status(200).json({
      status: 'success',
      data: result
    });
  } catch (error) {
    logger.error('Error fetching dashboard summary: %s', error.message);
    res.status(500).json({
      status: 'error',
      message: 'Error fetching dashboard summary'
    });
  }
};

exports.getDashboardStats = async (req, res) => {
  try {
    const now = Date.now();
    if (req.query.forceRefresh !== 'true' && dashboardStatsCache.data && (now - dashboardStatsCache.timestamp < CACHE_DURATION)) {
      return res.status(200).json({ status: 'success', data: dashboardStatsCache.data, cached: true });
    }

    const today = istStartOfToday();
    // End of day 7 (IST), matching the client's daysLeft <= 7
    const sevenDaysFromNow = new Date(today.getTime() + 8 * 24 * 60 * 60 * 1000 - 1);

    // Single aggregation instead of 10 countDocuments in 3 sequential rounds
    const [metrics] = await User.aggregate(memberMetricsPipeline(today, sevenDaysFromNow));
    const result = { ...EMPTY_METRICS, ...(metrics || {}) };

    dashboardStatsCache = { data: result, timestamp: now };

    res.status(200).json({
      status: 'success',
      data: result
    });
  } catch (error) {
    logger.error('Error fetching dashboard stats: %s', error.message);
    res.status(500).json({
      status: 'error',
      message: 'Error fetching dashboard stats'
    });
  }
};

exports.register = async (req, res) => {
  try {

    // Validate required fields (endDate is computed server-side from plan + startDate)
    const requiredFields = ['name', 'email', 'phone', 'gender', 'address', 'plan', 'startDate', 'paymentMethod'];
    const missingFields = requiredFields.filter(field => !req.body[field]);

    if (missingFields.length > 0) {
      console.log('Missing fields:', missingFields);
      return res.status(400).json({
        status: 'error',
        message: `Missing required fields: ${missingFields.join(', ')}`,
        details: {
          missingFields,
          receivedFields: Object.keys(req.body)
        }
      });
    }

    // Public form: each field must be text of a sensible length (an array or object used to
    // crash on .toLowerCase() or be saved as "[object Object]")
    let cleanName, cleanEmail, cleanPhone, cleanAddress;
    try {
      cleanName = v.text(req.body.name, 'name', { label: 'Name', max: 80, required: true, oneLine: true });
      cleanEmail = v.email(req.body.email, 'email', { required: true });
      cleanPhone = v.phone(req.body.phone, 'phone', { required: true });
      cleanAddress = v.text(req.body.address, 'address', { label: 'Address', max: 300, required: true });
    } catch (e) {
      if (v.sendInputError(res, e)) return;
      throw e;
    }

    // Validate gender
    if (!['Male', 'Female', 'Other'].includes(req.body.gender)) {
      return res.status(400).json({
        status: 'error',
        message: 'Invalid gender. Must be Male, Female, or Other'
      });
    }

    // Validate plan type dynamically from active Settings pricing or standard list
    if (!req.body.plan || typeof req.body.plan !== 'string' || req.body.plan.trim() === '') {
      return res.status(400).json({
        status: 'error',
        message: 'Please select a valid membership plan.'
      });
    }

    // Validate payment method
    if (!['cash', 'online'].includes(req.body.paymentMethod)) {
      return res.status(400).json({
        status: 'error',
        message: 'Invalid payment method. Must be either cash or online'
      });
    }

    // Handle photo upload
    let photoPath = null;
    if (req.file) {
      try {
        console.log('File details:', {
          originalname: req.file.originalname,
          mimetype: req.file.mimetype,
          size: req.file.size
        });

        // Upload to Cloudinary
        photoPath = await uploadToCloudinary(req.file.buffer, req.file.mimetype);
      } catch (uploadError) {
        console.error('Error uploading to Cloudinary:', uploadError);
        return res.status(500).json({
          status: 'error',
          message: 'Error uploading photo',
          details: process.env.NODE_ENV === 'development' ? uploadError.stack : undefined
        });
      }
    } else {
      // Set default photo path
      photoPath = DEFAULT_MEMBER_PHOTO;
      console.log('Using default avatar:', photoPath);
    }

    // Validate plan
    const requestedPlan = req.body.plan;
    // Must be a priced plan with a real duration (any string used to be accepted: ₹0 price,
    // and endDate = startDate for unknown/day plans)
    if (!(await isPurchasablePlanAsync(requestedPlan))) {
      return res.status(400).json({
        status: 'error',
        message: 'Invalid plan selected. Unknown plans are not allowed.'
      });
    }
    const durationLabel = planDurationLabel(requestedPlan);

    // Format & validate start date
    const startDate = new Date(req.body.startDate || Date.now());
    if (isNaN(startDate.getTime())) {
      return res.status(400).json({
        status: 'error',
        message: 'Invalid start date format'
      });
    }
    // Public form: today up to 30 days ahead (any date used to be accepted: 2030 + 1 month
    // paid = a membership that looked valid for years)
    if (!startDateWithin(startDate, { back: 1, ahead: 30 })) {
      return res.status(400).json({
        status: 'error',
        field: 'startDate',
        message: 'Pick a start date between today and 30 days from now.'
      });
    }

    // Secure Server Authority: month plans avoid day overflow; day plans add days
    const calculatedEndDate = addPlanDurationToDate(startDate, requestedPlan);

    const userData = {
      name: cleanName,
      email: cleanEmail,
      phone: cleanPhone,
      gender: req.body.gender,
      address: cleanAddress,
      plan: requestedPlan,
      originalJoinDate: startDate,
      startDate: startDate,
      endDate: calculatedEndDate,
      paymentMethod: req.body.paymentMethod,
      paymentStatus: 'pending',
      photo: photoPath
    };

    const user = new User(userData);

    // Lock in the price at the moment of registration applying server-side discount
    try {
      const priceCalculation = await calculateDiscountedPrice(requestedPlan);
      const lockedAmount = priceCalculation.finalPrice;
      user.membershipHistory = [{
        type: 'join',
        date: startDate,
        duration: durationLabel,
        amount: lockedAmount,
        paymentMode: req.body.paymentMethod,
        plan: requestedPlan,
        paymentStatus: 'pending', // will be flipped to 'confirmed' on approval
        offer: priceCalculation.appliedOffer || undefined
      }];
    } catch (priceErr) {
      // Without a history entry this payment would never count as revenue — fail loudly instead
      logger.error('Could not lock plan price at registration: %s', priceErr.message);
      return res.status(500).json({
        status: 'error',
        message: 'Could not calculate the plan price. Please try again.'
      });
    }

    await user.save();

    // Online payments: create the UPI order here, in the same request, so a payment failure
    // can't leave an orphaned pending member behind (the old flow made a second client call).
    let paymentData = null;
    // A ₹0 price (100% offer) has nothing to collect online; it is approved like cash
    if (req.body.paymentMethod === 'online' && user.membershipHistory[0].amount > 0) {
      try {
        const { createPayment } = require('../services/paymentService');
        const { payment } = await createPayment({
          userId: user._id,
          plan: requestedPlan,
          amount: user.membershipHistory[0].amount, // offer-aware price locked above
          kind: 'join',
          historyEntryId: user.membershipHistory[0]._id
        });
        paymentData = {
          orderId: payment.orderId,
          paymentId: payment._id,
          upiIntent: payment.upiIntent,
          qrImage: payment.qrImage,
          amount: payment.amount,
          currency: payment.currency,
          expiresAt: payment.expiresAt,
          status: payment.status
        };
      } catch (paymentError) {
        logger.error('Payment setup failed during registration, rolling back user %s: %s', user._id, paymentError.message);
        await User.deleteOne({ _id: user._id }).catch((e) =>
          logger.error('Rollback of user %s failed: %s', user._id, e.message)
        );
        return res.status(502).json({
          status: 'error',
          message: 'Could not set up online payment. Nothing was saved — please try again or choose cash.'
        });
      }
    }

    invalidateUserCaches();
    logger.info('User created successfully: %s (%s)', user.name, user._id);
    require('../services/staffNotify').notifyStaff('new_join', {
      memberId: String(user._id), name: user.name, plan: getPlanDisplayName(requestedPlan),
      method: req.body.paymentMethod, amount: user.membershipHistory?.[0]?.amount,
    });

    runInBackground('register welcome', async () => {
      try {
        await sendEmail({
          email: user.email,
          subject: 'Welcome to {{GYM_NAME}} - Registration Successful',
          html: createRegistrationEmail(user)
        });
        console.log('Welcome email sent successfully');
      } catch (emailError) {
        console.error('Error sending welcome email:', emailError);
      }
      try {
        const text = `Hi ${user.name}, welcome to {{GYM_NAME}}! Your plan ${getPlanDisplayName(user.plan)} starts on ${new Date(user.startDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' })} and ends on ${new Date(user.endDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' })}.`;
        await sendWhatsAppText({ phone: user.phone, message: text, kind: 'welcome', params: { name: user.name, plan: getPlanDisplayName(user.plan), start: new Date(user.startDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' }), end: new Date(user.endDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' }) } });
      } catch (waError) {
        console.error('WhatsApp welcome message error:', waError);
      }
    });

    res.status(201).json({
      status: 'success',
      data: { user, payment: paymentData }
    });
  } catch (error) {
    // Never log the whole error: a duplicate-key error carries the member's email or phone
    console.error('Registration error:', error && error.code === 11000 ? 'duplicate contact (E11000)' : error && error.message);

    // Email or phone already on file. This form is public: the answer must not confirm that
    // someone is a member (no field name, same words for email and phone).
    if (error.code === 11000) {
      return res.status(400).json({
        status: 'error',
        code: 'CONTACT_UNAVAILABLE',
        message: "We couldn't use these details. If you're already a member, sign in to the member app or ask the front desk."
      });
    }

    // Handle validation errors
    if (error.name === 'ValidationError') {
      const messages = Object.values(error.errors).map(err => err.message);
      return res.status(400).json({
        status: 'error',
        message: messages.join(', '),
        details: error.errors
      });
    }

    res.status(500).json({
      status: 'error',
      message: 'An error occurred during registration',
      details: process.env.NODE_ENV === 'development' ? error.stack : undefined
    });
  }
};

exports.approvePayment = async (req, res) => {
  try {
    const { userId } = req.params;
    const user = await User.findById(userId);

    if (!user) {
      return res.status(404).json({
        status: 'error',
        message: 'User not found'
      });
    }

    // Guard against race conditions and double-approval
    if (user.paymentStatus === 'confirmed' && !user.pendingRenewal?.requestedPlan && !user.membershipHistory?.some(h => h.paymentStatus === 'pending')) {
      return res.status(200).json({
        status: 'success',
        message: 'Payment has already been confirmed.'
      });
    }

    // If there is a pending renewal request, apply it upon admin approval
    if (user.pendingRenewal?.requestedPlan) {
      // Approved after the member lapsed: start today, not on the (past) requested day
      require('../utils/renewalDates').restartLapsedRenewal(user);
      user.plan = user.pendingRenewal.requestedPlan;
      user.startDate = user.pendingRenewal.requestedStartDate;
      user.endDate = user.pendingRenewal.calculatedEndDate;
      user.paymentMethod = user.pendingRenewal.paymentMethod || user.paymentMethod;

      user.renewals = user.renewals || [];
      user.renewals.push({
        plan: user.pendingRenewal.requestedPlan,
        startDate: user.pendingRenewal.requestedStartDate,
        endDate: user.pendingRenewal.calculatedEndDate,
        paymentMethod: user.pendingRenewal.paymentMethod || user.paymentMethod,
        renewedAt: new Date(),
        previousPlan: user.pendingRenewal.previousPlan,
        previousAmount: await getPlanAmountAsync(user.pendingRenewal.previousPlan),
        newAmount: user.pendingRenewal.amount
      });
      user.renewalCount = (user.renewalCount || 0) + 1;
      user.pendingRenewal = null;
    }

    // Confirm pending membership history entry (whether join or renewal).
    if (!user.membershipHistory) {
      user.membershipHistory = [];
    }

    // The newest pending entry is the payment being approved (.find took the oldest)
    const pendingEntry = [...user.membershipHistory].reverse().find(
      h => h.paymentStatus === 'pending'
    );

    if (pendingEntry) {
      // Confirm the existing entry — price stays exactly as locked at registration/renewal
      pendingEntry.paymentStatus = 'confirmed';
      pendingEntry.paidAt = pendingEntry.paidAt || new Date();
      pendingEntry.confirmedBy = actorOf(req);
    } else {
      // Fallback for members with no pending entry
      const hasAnyConfirmed = user.membershipHistory.some(
        h => h.paymentStatus === 'confirmed'
      );
      if (!hasAnyConfirmed) {
        const fallbackAmount = await getPlanAmountAsync(user.plan);
        user.membershipHistory.push({
          type: 'join',
          date: user.startDate || new Date(),
          duration: planDurationLabel(user.plan) || '1',
          amount: fallbackAmount,
          paymentMode: user.paymentMethod || 'cash',
          plan: user.plan,
          paymentStatus: 'confirmed',
          paidAt: new Date(), // revenue goes to the month it was approved/collected
          recordedBy: actorOf(req),
          confirmedBy: actorOf(req)
        });
        logger.warn('No pending history entry found for user %s — created fallback confirmed entry.', user.name);
      }
    }

    // Confirm the user-level payment status and activate subscription if valid
    user.paymentStatus = 'confirmed';
    user.subscriptionStatus = computeSubscriptionStatus(user.endDate, { isFrozen: user.isFrozen });
    if (!(await saveUserGuarded(user, res))) return;

    // Close this member's open online membership orders as paid (no effects re-applied):
    // their payment page shows success, and a late webhook can't extend the plan again.
    try {
      const { settleOpenPaymentsManually } = require('../services/paymentService');
      await settleOpenPaymentsManually({ user: user._id, sale: null } /* null also matches a missing field */, 'approved_by_admin');
    } catch (e) {
      logger.error('Could not settle open payments for user %s: %s', user._id, e.message);
    }

    // Invalidate caches immediately so revenue and member stats reflect the approval
    invalidateUserCaches();
    await syncTodayAttendance(user._id, {
      status: user.subscriptionStatus || 'active',
      paymentStatus: 'confirmed',
      plan: user.plan
    });

    logger.info('Payment approved successfully for user: %s', user.name);

    // Return success to the client IMMEDIATELY so the UI doesn't hang
    // The PDF generation and Email/WhatsApp takes 5-30 seconds.
    res.status(200).json({
      status: 'success',
      message: 'Payment approved successfully. Receipt will be sent shortly.',
    });

    // Run PDF generation, Email, and WhatsApp in the background
    runInBackground('approvePayment notifications', async () => {
      try {
        // Generate receipt URL with graceful fallback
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

            const vercelPreviewPattern = /-[a-z0-9]{7,}-[a-z0-9-]+\.vercel\.app/i;
            if (vercelPreviewPattern.test(emailBaseUrl)) {
              console.error('❌ BLOCKED: Attempted to use Vercel preview URL for email:', emailBaseUrl);
              // keep the configured URL: never fall back to another deployment's address
            }

            const normalizedReceiptUrl = receiptUrl.startsWith('/') ? receiptUrl : `/${receiptUrl}`;
            finalReceiptUrl = `${emailBaseUrl}${normalizedReceiptUrl}`;
          }
        } catch (receiptErr) {
          console.error('⚠️ Receipt URL generation non-fatal error:', receiptErr.message);
        }

        const isRenewal = (user.membershipHistory && user.membershipHistory.length > 1) || (user.renewals && user.renewals.length > 0);

        // Send confirmation email with the professional Tax Invoice template
        if (user.email) {
          try {
            console.log(`📧 Dispatching payment approval email to member: ${maskEmail(user.email)}`);
            const emailHtml = createPaymentConfirmationEmail(user, finalReceiptUrl);
            const mailResult = await sendEmail({
              email: user.email,
              subject: isRenewal ? '⭐ Renewal Confirmed - {{GYM_NAME}} Official Receipt' : '⭐ Payment Confirmed - {{GYM_NAME}} Official Receipt & Tax Invoice',
              html: emailHtml
            });
            console.log('✅ Payment approval email dispatched successfully to %s. MessageId: %s', maskEmail(user.email), mailResult?.messageId);
          } catch (emailError) {
            console.error('❌ Failed to send confirmation email to %s: %s', maskEmail(user.email), emailError.message);
          }
        } else {
          console.warn('⚠️ User %s has no email address. Skipping email confirmation.', user.name);
        }

        // WhatsApp confirmation
        if (user.phone) {
          try {
            const text = `Payment confirmed for your {{GYM_NAME}} ${getPlanDisplayName(user.plan)} plan. Start: ${new Date(user.startDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' })}, End: ${new Date(user.endDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' })}. Thank you! 💪`;
            const waPay = await sendWhatsAppText({ phone: user.phone, message: text, kind: 'payment_confirmed', params: { name: user.name, plan: getPlanDisplayName(user.plan), start: new Date(user.startDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' }), end: new Date(user.endDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' }) } });
            if (waPay && waPay.ok) console.log('WhatsApp payment confirmation accepted by Meta');
          } catch (waError) {
            console.error('WhatsApp payment confirm error:', waError.message);
          }
        }
      } catch (backgroundError) {
        console.error('❌ Background notification task encountered unexpected error:', backgroundError);
      }
    });
  } catch (error) {
    logger.error('Error approving payment: %s', error.message, { stack: error.stack });
    res.status(500).json({
      status: 'error',
      message: 'Something went wrong. Please try again.'
    });
  }
};

exports.getAllUsers = async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(500, Math.max(0, Number.parseInt(req.query.limit, 10) || 0));
    const skip = (page - 1) * limit;

    // Use limit 0 by default so frontend compatibility is maintained initially, but skip/limit is available when the frontend passes them.
    const query = { isDeleted: { $ne: true } };
    // Trainers only see the members assigned to them unless granted broader admin member sections.
    const trainerSections = req.user?.permissions?.sections || [];
    const trainerAllMembers = require('../utils/permissions').seesAllMembers(trainerSections);
    if (req.user && req.user.staffRole === 'trainer' && !trainerAllMembers) query.assignedTrainer = req.user.id;

    const skipBalances = req.query.skipBalances === 'true';

    // Store balances per member/guest (short-lived cache; cleared by invalidateUserCaches)
    const loadBalanceMap = async () => {
      if (skipBalances) return {};
      const now = Date.now();
      if (balanceCache.data && (now - balanceCache.timestamp < BALANCE_CACHE_TTL)) {
        return balanceCache.data;
      }
      const balances = await StoreSale.aggregate([
        // Zero-balance sales add nothing to the sum, so skip them (same totals, fewer docs)
        { $match: { orderStatus: { $ne: 'cancelled' }, balanceAmount: { $ne: 0 } } },
        {
          $group: {
            _id: {
              $cond: [
                { $ne: ["$member", null] },
                "$member",
                { $concat: ["guest_", { $ifNull: ["$guestDetails.phone", "unknown"] }] }
              ]
            },
            totalBalance: { $sum: "$balanceAmount" }
          }
        }
      ]);
      const map = balances.reduce((acc, curr) => {
        acc[curr._id.toString()] = curr.totalBalance;
        return acc;
      }, {});
      balanceCache = { data: map, timestamp: now };
      return map;
    };

    // Fetch users - sorted alphabetically by name. Leave out fields the admin UI never reads
    // (and secrets: renewal nonce, PIN hash). membershipHistory/renewals/freezeHistory stay:
    // the member page, view modal and renewals screen render them from this list.
    let usersQuery = User.find(query)
      // pendingRenewal kept: Renewals screen lists/approves it. PIN bookkeeping never leaves the server.
      .select('-subscriptionHistory -renewalTokenNonce -pin -pinFailedAttempts -pinLockUntil -pinLockLevel -memberTokenVersion ' +
        '-pinResetCodeExpires -pinResetAttempts -pinIssuedBy -pinCodeDay -pinCodesSentToday -pinCodeFailsToday -pinCodeLastSentAt')
      .sort({ name: 1 });
    if (limit > 0) {
      usersQuery = usersQuery.skip(skip).limit(limit);
    }

    // Guest protein buyers are only shown on the first page, and never to a trainer limited
    // to their own members (guests' phones and emails are not theirs to see)
    const loadGuestSales = (page === 1 || limit === 0) && !query.assignedTrainer
      ? StoreSale.find({
          member: null,
          orderStatus: { $ne: 'cancelled' },
          'items.categoryName': { $regex: /protein/i },
          // Last 12 months only: the all-time list grew with every walk-in sale
          saleDate: { $gte: new Date(Date.now() - 365 * 24 * 60 * 60 * 1000) }
        })
          .select('guestDetails saleDate paymentMode')
          .sort({ saleDate: -1 })
          .lean()
      : Promise.resolve([]);

    // All independent → run together. Count only when paginating (limit 0 = everything,
    // so the total is just the number of rows returned).
    const [users, balanceMap, guestProteinSales, countedTotal] = await Promise.all([
      usersQuery.lean(),
      loadBalanceMap(),
      loadGuestSales,
      limit > 0 ? User.countDocuments(query) : Promise.resolve(null)
    ]);
    const totalUsers = countedTotal ?? users.length;

    const assetBaseUrl = getAssetUrl();
    const processedUsers = users.map(user => {
      const userObj = user;
      userObj.storeBalance = balanceMap[userObj._id.toString()] || 0;

      if (userObj.photo && userObj.photo.includes('cloudinary.com')) {
        // use as is
      } else if (userObj.photo && (userObj.photo.startsWith('/uploads/') || userObj.photo === '/default-avatar.png')) {
        userObj.photo = `${assetBaseUrl}${userObj.photo}`;
      }
      return userObj;
    });

    const guestUsersMap = new Map();
    guestProteinSales.forEach(sale => {
      const guest = sale.guestDetails;
      if (!guest || !guest.phone) return;

      const guestId = `guest_${guest.phone}`;
      if (!guestUsersMap.has(guestId)) {
        guestUsersMap.set(guestId, {
          _id: guestId,
          name: `${guest.name} (Guest)`,
          email: guest.email || '',
          phone: guest.phone,
          isProteinUser: true,
          isGuest: true, // Tag as guest
          plan: 'Non-Member Buyer',
          startDate: sale.saleDate,
          endDate: sale.saleDate,
          paymentMethod: sale.paymentMode,
          subscriptionStatus: 'active',
          paymentStatus: 'confirmed',
          storeBalance: balanceMap[guestId] || 0,
          photo: DEFAULT_MEMBER_PHOTO,
          originalJoinDate: sale.saleDate
        });
      }
    });

    const finalUsers = [...processedUsers, ...Array.from(guestUsersMap.values())];

    res.status(200).json({
      status: 'success',
      data: {
        users: finalUsers,
        pagination: {
          total: totalUsers,
          page: page,
          limit: limit,
          pages: limit > 0 ? Math.ceil(totalUsers / limit) : 1
        }
      }
    });
  } catch (error) {
    console.error('Error fetching users:', error);
    res.status(500).json({
      status: 'error',
      message: 'Error fetching users'
    });
  }
};

exports.updateUser = async (req, res) => {
  try {
    const allowedUpdates = ['name', 'email', 'phone', 'gender', 'dob', 'address', 'plan', 'startDate', 'endDate', 'paymentStatus', 'paymentMethod'];
    const updates = {};

    // Only include allowed fields that are present in the request
    for (const key of Object.keys(req.body)) {
      if (!allowedUpdates.includes(key) || req.body[key] === undefined) continue;
      if (key === 'phone') {
        const value = req.body.phone;
        // Only an explicit empty value clears the phone. A number is accepted as digits;
        // any other type (object/array/bool) is rejected instead of silently $unset-ing it.
        if (value !== null && typeof value !== 'string' && typeof value !== 'number') {
          return res.status(400).json({ status: 'error', field: 'phone', message: 'Phone number must be a valid 10-digit mobile number.' });
        }
        const raw = value === null ? '' : String(value).trim();
        if (!raw) {
          updates.$unset = updates.$unset || {};
          updates.$unset.phone = 1;
          continue;
        }
        const phone = normalizePhone(raw);
        if (!phone) {
          return res.status(400).json({ status: 'error', field: 'phone', message: 'Phone number must be a valid 10-digit mobile number.' });
        }
        updates.phone = phone;
      } else if (key === 'email') {
        const email = normalizeEmail(req.body.email);
        if (!email) {
          return res.status(400).json({ status: 'error', field: 'email', message: 'Please enter a valid email address.' });
        }
        updates.email = email;
      } else if (key === 'dob') {
        if (!req.body.dob) {
          updates.dob = null;
        } else {
          updates.dob = v.dob(req.body.dob);
        }
      } else if (key === 'name') {
        updates.name = v.text(req.body.name, 'name', { label: 'Name', max: 80, required: true, oneLine: true });
      } else if (key === 'address') {
        updates.address = v.text(req.body.address, 'address', { label: 'Address', max: 300, required: true });
      } else if (key === 'gender') {
        updates.gender = v.oneOf(req.body.gender, 'gender', ['Male', 'Female', 'Other'], { label: 'Gender', required: true });
      } else if (key === 'paymentMethod') {
        updates.paymentMethod = v.oneOf(req.body.paymentMethod, 'paymentMethod', ['cash', 'online'], { label: 'Payment method', required: true });
      } else if (key === 'paymentStatus') {
        updates.paymentStatus = v.oneOf(req.body.paymentStatus, 'paymentStatus', ['pending', 'confirmed'], { label: 'Payment status', required: true });
      } else if (key === 'plan') {
        updates.plan = v.text(req.body.plan, 'plan', { label: 'Plan', max: 40, required: true });
      } else if (key === 'startDate' || key === 'endDate') {
        const d = membershipDate(req.body[key], key, key === 'startDate' ? 'Start date' : 'End date');
        if (d) updates[key] = d;
      } else {
        updates[key] = req.body[key];
      }
    }
    if (updates.startDate && updates.endDate && updates.endDate <= updates.startDate) {
      return res.status(400).json({ status: 'error', field: 'endDate', message: 'End date must be after the start date.' });
    }

    // Get the user first to check current values
    const user = await User.findById(req.params.id);
    if (!user) {
      return res.status(404).json({
        status: 'error',
        message: 'User not found'
      });
    }

    // No two members may share an email or phone number
    const conflict = await findContactConflict(User, {
      email: updates.email && updates.email !== user.email ? updates.email : null,
      phone: updates.phone && updates.phone !== user.phone ? updates.phone : null,
      excludeId: user._id
    });
    if (conflict) {
      return res.status(400).json({ status: 'error', field: conflict.field, message: conflictMessage(conflict) });
    }

    // Auto-calculate end date if start date is updated or plan is changed
    const plan = updates.plan || user.plan;
    if (updates.plan && updates.plan !== user.plan && !(await isPurchasablePlanAsync(updates.plan))) {
      return res.status(400).json({
        status: 'error',
        message: 'Invalid plan selected'
      });
    }
    if (updates.paymentStatus && !['pending', 'confirmed'].includes(updates.paymentStatus)) {
      return res.status(400).json({ status: 'error', message: 'Payment status must be pending or confirmed' });
    }
    // A waiting renewal request must go through Approve/Reject (that applies its plan and dates)
    if (updates.paymentStatus === 'confirmed' && user.pendingRenewal?.requestedPlan) {
      return res.status(409).json({
        status: 'error',
        message: 'This member has a renewal request waiting. Approve or reject it from the Renewals screen.'
      });
    }
    for (const key of ['startDate', 'endDate']) {
      if (updates[key] && Number.isNaN(new Date(updates[key]).getTime())) {
        return res.status(400).json({ status: 'error', field: key, message: 'Please enter a valid date.' });
      }
    }
    const startDate = updates.startDate ? new Date(updates.startDate) : new Date(user.startDate);

    // If start date is being updated or plan is being changed, recalculate end date safely
    if ((updates.startDate || updates.plan) && !updates.endDate) {
      if (startDate && !isNaN(startDate.getTime())) {
        // Day plans add days; month plans avoid day overflow (was months-only: null for day plans)
        updates.endDate = addPlanDurationToDate(startDate, plan);
      }
    }

    // If endDate is changed (explicitly or via calculation), update subscriptionStatus
    if (updates.endDate) {
      const end = new Date(updates.endDate);
      if (!isNaN(end.getTime())) {
        // Keeps 'frozen' for a frozen member (was overwritten with active/expired)
        updates.subscriptionStatus = computeSubscriptionStatus(end, { isFrozen: user.isFrozen });
      }
    }

    // If plan changed, do NOT rewrite an already confirmed payment history entry!
    // Only update the latest entry if it was still pending.
    const history = user.membershipHistory || [];
    const newestPending = [...history].reverse().find((h) => h.paymentStatus === 'pending');

    // History entries are changed ONE AT A TIME, and only if still in the state we read
    // (array filters). Writing the whole array back could erase a payment confirmed or
    // added by someone else between our read and this write.
    const entrySet = {};
    const entryUnset = {};
    const arrayFilters = [];
    const PEND = 'membershipHistory.$[pend]';
    const usePending = () => {
      if (!arrayFilters.some((f) => f['pend._id'])) {
        arrayFilters.push({ 'pend._id': newestPending._id, 'pend.paymentStatus': 'pending' });
      }
    };

    if (updates.plan && updates.plan !== user.plan) {
      if (newestPending) {
        // Re-price the unpaid entry with the same offer-aware price as registration/renewal
        const priceCalculation = await calculateDiscountedPrice(updates.plan);
        entrySet[`${PEND}.plan`] = updates.plan;
        entrySet[`${PEND}.amount`] = priceCalculation.finalPrice;
        entrySet[`${PEND}.duration`] = planDurationLabel(updates.plan);
        if (priceCalculation.appliedOffer) entrySet[`${PEND}.offer`] = priceCalculation.appliedOffer;
        else entryUnset[`${PEND}.offer`] = 1;
        if (updates.paymentMethod) entrySet[`${PEND}.paymentMode`] = updates.paymentMethod;
        usePending();
      } else {
        logger.info('Plan changed for user %s but there is no unpaid entry; confirmed payments are not rewritten.', user.name);
      }
    }

    // "Paid by" was corrected (cash <-> online): the payment record it describes must say the
    // same, or the member page, receipts and the revenue split by method keep the old method.
    // The unpaid entry if there is one, otherwise the latest payment.
    if (updates.paymentMethod && updates.paymentMethod !== user.paymentMethod && !entrySet[`${PEND}.paymentMode`]) {
      if (newestPending) {
        entrySet[`${PEND}.paymentMode`] = updates.paymentMethod;
        usePending();
      } else {
        const latest = history[history.length - 1];
        if (latest && latest.paymentMode !== updates.paymentMethod) {
          entrySet['membershipHistory.$[method].paymentMode'] = updates.paymentMethod;
          arrayFilters.push({ 'method._id': latest._id, 'method.paymentStatus': latest.paymentStatus });
        }
      }
    }

    // Payment status edits change revenue, so they act on the right entry and record when
    let confirmedByHand = false;
    if (updates.paymentStatus === 'confirmed' && newestPending) {
      entrySet[`${PEND}.paymentStatus`] = 'confirmed';
      entrySet[`${PEND}.paidAt`] = new Date(); // revenue goes to the month it was confirmed
      usePending();
      confirmedByHand = true;
    } else if (updates.paymentStatus === 'pending' && user.paymentStatus === 'confirmed') {
      const latest = history[history.length - 1];
      if (latest && latest.paymentStatus === 'confirmed') {
        entrySet['membershipHistory.$[last].paymentStatus'] = 'pending';
        entryUnset['membershipHistory.$[last].paidAt'] = 1;
        arrayFilters.push({ 'last._id': latest._id, 'last.paymentStatus': 'confirmed' });
        logger.warn('Admin marked the latest payment of user %s (₹%s) as pending again: it no longer counts as revenue.', user.name, latest.amount);
      }
    }

    const { $unset: fieldUnset, ...fieldSet } = updates;
    const write = { $set: { ...fieldSet, ...entrySet } };
    if (fieldUnset || Object.keys(entryUnset).length) write.$unset = { ...(fieldUnset || {}), ...entryUnset };
    // The phone is the member app login: a new (or removed) number ends the member's sessions
    // and any pending "forgot PIN" code
    const phoneChanged = (updates.phone && updates.phone !== user.phone) || (fieldUnset && fieldUnset.phone);
    if (phoneChanged) {
      write.$unset = { ...(write.$unset || {}), pinResetCodeHash: 1, pinResetCodeExpires: 1 };
    }

    // Write only if the member is still as we read it: same version, same plan, dates and
    // payment status, and the history entry we change still in the state we saw. Otherwise
    // a renewal or payment confirmed meanwhile would be overwritten with stale values.
    const unchanged = {
      _id: user._id,
      __v: user.__v ?? { $exists: false }, // legacy rows without a version
      plan: user.plan,
      endDate: user.endDate,
      paymentStatus: user.paymentStatus,
    };
    const entryConds = arrayFilters.map((af) => {
      const [name] = Object.keys(af)[0].split('.');
      return { membershipHistory: { $elemMatch: { _id: af[`${name}._id`], paymentStatus: af[`${name}.paymentStatus`] } } };
    });
    if (entryConds.length) unchanged.$and = entryConds;
    write.$inc = { __v: 1, ...(phoneChanged ? { memberTokenVersion: 1 } : {}) };

    const updatedUser = await User.findOneAndUpdate(
      unchanged,
      write,
      {
        new: true, // Return the updated document
        runValidators: true, // Run model validators
        ...(arrayFilters.length ? { arrayFilters } : {})
      }
    );
    if (!updatedUser) {
      return res.status(409).json({
        status: 'error',
        message: 'This member was just updated (a payment or renewal may have come in). Please reload and try again.'
      });
    }

    // Paid by hand: close this member's open online orders, or a late payment confirmation
    // would add a second confirmed entry for the same money
    if (updatedUser && confirmedByHand) {
      try {
        const { settleOpenPaymentsManually } = require('../services/paymentService');
        await settleOpenPaymentsManually({ user: updatedUser._id, sale: null }, 'confirmed_by_admin_edit');
      } catch (e) {
        logger.error('Could not settle open payments for user %s: %s', updatedUser._id, e.message);
      }
    }

    invalidateUserCaches();

    if (updatedUser) {
      const attFields = {};
      if (updates.subscriptionStatus) attFields.status = updates.subscriptionStatus;
      if (updates.plan) attFields.plan = updates.plan;
      if (updates.paymentStatus) attFields.paymentStatus = updates.paymentStatus;
      if (Object.keys(attFields).length > 0) {
        await syncTodayAttendance(updatedUser._id, attFields);
      }
    }

    res.status(200).json({
      status: 'success',
      data: {
        user: updatedUser
      }
    });
  } catch (error) {
    // Race: another member took this email/phone between our check and the save
    if (error.code === 11000) {
      const field = Object.keys(error.keyPattern || {})[0] === 'phone' ? 'phone' : 'email';
      return res.status(400).json({ status: 'error', field, message: conflictMessage({ field, isDeleted: false }) });
    }
    if (v.sendInputError(res, error)) return;
    if (badInput(res, error)) return;
    logger.error('Update user failed', { message: error.message, stack: error.stack });
    res.status(500).json({
      status: 'error',
      message: 'Error updating user'
    });
  }
};

exports.deleteUser = async (req, res) => {
  try {
    const userId = req.params.id;
    const reason = (req.body?.reason === 'mistake' || req.query?.reason === 'mistake') ? 'mistake' : 'left';
    console.log('Attempting to delete user:', userId, 'reason:', reason);

    const user = await User.findById(userId);

    // Already removed (a retry or a second tab): doing it again would mangle the name twice
    if (!user || user.isDeleted) {
      return res.status(404).json({
        status: 'error',
        message: 'This member was already removed.'
      });
    }

    // Delete user's own photo from Cloudinary (never the shared default avatar)
    if (user.photo && user.photo.includes('cloudinary.com') && !/\/default-avatar(\.[a-z]+)?$/i.test(user.photo)) {
      try {
        // Extract public_id from the Cloudinary URL
        const urlParts = user.photo.split('/');
        const filename = urlParts[urlParts.length - 1].split('.')[0];
        const publicId = `gym-users/${filename}`;

        console.log('Attempting to delete photo from Cloudinary:', publicId);

        await deleteFromCloudinary(publicId);
        console.log('Successfully deleted photo from Cloudinary');
      } catch (photoError) {
        console.error('Error deleting photo from Cloudinary:', photoError);
        // Continue with user deletion even if photo deletion fails
      }
    }

    // Soft delete: Mark user as deleted; preserve revenue only when member left (not mistake/duplicate)
    user.isDeleted = true;
    user.deletedAt = new Date();
    user.deletedBy = actorOf(req);
    user.excludeFromRevenue = reason === 'mistake';
    user.name = `[DELETED] ${user.name}`;
    const ts = Date.now();
    user.email = `deleted_${ts}_${user.email}`;
    // Members without a phone stay without one (was "deleted_<ts>_undefined")
    user.phone = user.phone ? `deleted_${ts}_${user.phone}` : undefined;
    user.photo = DEFAULT_MEMBER_PHOTO;
    user.subscriptionStatus = 'expired';
    // Kill any outstanding renewal link and pending self-service request
    user.renewalTokenNonce = null;
    user.pendingRenewal = null;

    await user.save();
    await cancelOpenRenewalPayments(user._id, 'member_deleted').catch((e) =>
      logger.error('Could not cancel renewal payments for deleted user %s: %s', user._id, e.message)
    );
    invalidateUserCaches();
    console.log('User soft deleted successfully (revenue preserved):', userId);

    res.status(200).json({
      status: 'success',
      message: reason === 'mistake'
        ? 'Duplicate/mistake member deleted and excluded from revenue.'
        : 'User deleted successfully. Revenue data preserved for accounting purposes.'
    });
  } catch (error) {
    console.error('Error in deleteUser:', error);
    res.status(500).json({
      status: 'error',
      message: 'Failed to delete user and associated files'});
  }
};

exports.getUser = async (req, res, next) => {
  try {
    const user = await User.findById(req.params.userId).lean();

    if (!user) {
      return res.status(404).json({
        status: 'error',
        message: 'User not found'
      });
    }

    res.status(200).json({
      status: 'success',
      data: { user }
    });
  } catch (err) {
    console.error('userController failed:', err);
    res.status(500).json({
      status: 'error',
      message: 'Something went wrong. Please try again.'
    });
  }
};

exports.createTestUser = async (req, res) => {
  try {
    // Create test users with various expiry dates
    const testUsers = [
      {
        ...req.body,
        startDate: new Date(Date.now() - (25 * 24 * 60 * 60 * 1000)), // 25 days ago
        endDate: new Date(Date.now() + (5 * 24 * 60 * 60 * 1000)) // 5 days from now
      },
      {
        ...req.body,
        name: "Test Expired User",
        email: "expired@example.com",
        startDate: new Date(Date.now() - (35 * 24 * 60 * 60 * 1000)), // 35 days ago
        endDate: new Date(Date.now() - (5 * 24 * 60 * 60 * 1000)) // 5 days ago (expired)
      }
    ];

    const users = await User.create(testUsers);

    res.status(201).json({
      status: 'success',
      data: {
        users
      }
    });
  } catch (error) {
    console.error('Error creating test users:', error);
    res.status(500).json({
      status: 'error',
      message: 'Something went wrong. Please try again.'
    });
  }
};

// Add a cleanup function for test data
exports.cleanupTestUsers = async (req, res) => {
  try {
    await User.deleteMany({ email: { $in: ['test@example.com', 'expired@example.com'] } });
    res.status(200).json({
      status: 'success',
      message: 'Test users cleaned up'
    });
  } catch (error) {
    console.error('Error cleaning up test users:', error);
    res.status(500).json({
      status: 'error',
      message: 'Something went wrong. Please try again.'
    });
  }
};

exports.notifyExpiredMember = async (req, res) => {
  try {
    const { userId } = req.params;
    const { email, name } = req.body;

    const user = await User.findById(userId);
    if (!user || user.isDeleted) {
      return res.status(404).json({
        status: 'error',
        message: 'User not found'
      });
    }
    // "Your membership has expired" only to someone whose plan really ended
    if (user.isFrozen || istDaysLeft(user.endDate) >= 0) {
      return res.status(409).json({
        status: 'error',
        message: user.isFrozen ? 'This membership is paused, not ended.' : 'This membership has not ended yet. Send a renewal reminder instead.'
      });
    }

    // Create renewal token with dedicated secret, typ claim, and nonce
    const renewalNonce = crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex');
    user.renewalTokenNonce = renewalNonce;
    await user.save();

    const renewalSecret = process.env.RENEWAL_JWT_SECRET || (process.env.JWT_SECRET + '_renewal');
    const renewalToken = jwt.sign(
      { userId: user._id.toString(), nonce: renewalNonce, typ: 'member_renewal' },
      renewalSecret,
      { expiresIn: '7d' }
    );

    // Use centralized frontend URL
    // Determine frontend URL based on request origin to support both local and hosted environments
    const origin = req.headers.origin;
    let frontendUrl = process.env.FRONTEND_URL || getFrontendUrl();

    // If request comes from a valid frontend origin (localhost or netlify), use it for the link
    if (origin && isAllowedOrigin(origin)) { // only this gym's own site(s)
      frontendUrl = toOrigin(origin);
    }

    const renewalUrl = `${frontendUrl}/renew-membership/${renewalToken}`;
    const renewCall = await require('../utils/features').renewalCall(renewalUrl);


    // Send notification email
    try {
      let emailSent = false;
      let emailErrorMsg = null;
      try {
        await sendEmail({
          email: user.email,
          subject: 'Your {{GYM_NAME}} Membership Has Expired - Renew Now!',
          html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
              <h1 style="color: #333; text-align: center;">Membership Expired</h1>
              
              <div style="background-color: #f9f9f9; padding: 20px; border-radius: 8px;">
                <p>Dear ${escapeHtml(user.name)},</p>
                <p>We hope you've been enjoying your fitness journey with {{GYM_NAME}}! We noticed that your membership has expired on ${new Date(user.endDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' })}.</p>
                
                <div style="background-color: #fff; padding: 15px; border-radius: 8px; margin: 20px 0;">
                  <h3 style="color: #333; margin-top: 0;">Your Membership Details:</h3>
                  <p><strong>Plan:</strong> ${escapeHtml(getPlanDisplayName(user.plan))}</p>
                  <p><strong>Start Date:</strong> ${new Date(user.startDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' })}</p>
                  <p><strong>End Date:</strong> ${new Date(user.endDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' })}</p>
                </div>

                ${renewCall.button(`<div style="text-align: center; margin: 30px 0;">
                  <a href="${renewalUrl}" style="background: {{BRAND_FILL}}; color: {{BRAND_ON_FILL}}; border: 1px solid {{BRAND_INK}}; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">
                    Renew Membership
                  </a>
                </div>`)}

                <p style="font-size: 14px; color: #666;">
                  ${renewCall.on ? 'This renewal link will expire in 7 days. ' : ''}If you have any questions, please don't hesitate to contact us.
                </p>
              </div>
            </div>
          `
        });
        emailSent = true;
      } catch (emailError) {
        console.error('Email sending error:', emailError);
        emailErrorMsg = emailError.message;
      }

      let waSent = false;
      if (user.phone) {
        try {
          const text = `Hi ${user.name}, your {{GYM_NAME}} membership expired on ${new Date(user.endDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' })}. ${renewCall.text}`;
          const waResult = await sendWhatsAppText({ phone: user.phone, message: text, kind: 'expired', params: { name: user.name, date: new Date(user.endDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' }) } });
          waSent = Boolean(waResult && waResult.ok);
        } catch (waError) {
          console.error('WhatsApp expired notify error:', waError);
        }
      }

      res.status(200).json({
        status: 'success',
        message: reminderMessage(user, emailSent, waSent),
        emailSent,
        whatsappSent: waSent,
        emailError: emailErrorMsg
      });
    } catch (innerErr) {
      console.error('Inner error in notifyExpiredMember:', innerErr);
      res.status(500).json({ status: 'error', message: 'Something went wrong. Please try again.' });
    }
  } catch (error) {
    console.error('Error in notifyExpiredMember:', error);
    res.status(500).json({
      status: 'error',
      message: 'Internal server error'});
  }
};

exports.notifyExpiringMember = async (req, res) => {
  try {
    const { userId } = req.params;
    const { email, name } = req.body;

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({
        status: 'error',
        message: 'User not found'
      });
    }

    // Calculate days left
    const today = new Date();
    const endDate = new Date(user.endDate);
    const daysLeft = istDaysLeft(endDate);

    // Only send notification if subscription is expiring (7 days or less) and not expired
    if (daysLeft > 7 || daysLeft < 0) {
      return res.status(400).json({
        status: 'error',
        message: 'User subscription is not expiring (must be 7 days or less and not expired)'
      });
    }

    // Create renewal token with dedicated secret, typ claim, and nonce
    const renewalNonce = crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex');
    user.renewalTokenNonce = renewalNonce;
    await user.save();

    const renewalSecret = process.env.RENEWAL_JWT_SECRET || (process.env.JWT_SECRET + '_renewal');
    const renewalToken = jwt.sign(
      { userId: user._id.toString(), nonce: renewalNonce, typ: 'member_renewal' },
      renewalSecret,
      { expiresIn: '7d' }
    );

    // Use centralized frontend URL
    // Determine frontend URL based on request origin to support both local and hosted environments
    const origin = req.headers.origin;
    let frontendUrl = process.env.FRONTEND_URL || getFrontendUrl();

    // If request comes from a valid frontend origin (localhost or netlify), use it for the link
    if (origin && isAllowedOrigin(origin)) { // only this gym's own site(s)
      frontendUrl = toOrigin(origin);
    }

    const renewalUrl = `${frontendUrl}/renew-membership/${renewalToken}`;
    const renewCall = await require('../utils/features').renewalCall(renewalUrl);


    // Send ONE email and the WhatsApp reminder in parallel. (Previously two different emails
    // were sent one after another, then WhatsApp — the member got duplicates and the admin
    // waited on all three.) They're still awaited: on serverless, work left running after
    // the response is sent can be frozen/killed, and the admin UI reports what was delivered.
    try {
      const emailPromise = sendEmail({
        email: user.email,
        subject: 'Your {{GYM_NAME}} Membership Expires Soon - Renew Now!',
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; background-color: #f8f8f8; padding: 20px;">
            <div style="background-color: #ffffff; padding: 20px; border-radius: 10px; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
              <h1 style="color: #333; text-align: center; margin: 0;">⚠️ Membership Expiring Soon</h1>
              
              <div style="background-color: #fff3e0; padding: 20px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #ff9800;">
                <p style="color: #444; font-size: 16px; margin: 0 0 15px 0;">Dear ${escapeHtml(user.name)},</p>
                <p style="color: #444; line-height: 1.5; margin: 0 0 20px 0;">We wanted to remind you that your {{GYM_NAME}} membership will expire <strong>${daysLeft <= 0 ? 'today' : `in ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'}`}</strong> on ${new Date(user.endDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' })}.</p>
                
                <div style="background-color: #fff; padding: 15px; border-radius: 8px; margin: 20px 0;">
                  <h3 style="color: #333; margin-top: 0;">Your Membership Details:</h3>
                  <p style="margin: 8px 0; color: #666;"><strong>Plan:</strong> ${escapeHtml(getPlanDisplayName(user.plan))}</p>
                  <p style="margin: 8px 0; color: #666;"><strong>Start Date:</strong> ${new Date(user.startDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' })}</p>
                  <p style="margin: 8px 0; color: #666;"><strong>End Date:</strong> ${new Date(user.endDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' })}</p>
                  <p style="margin: 8px 0; color: #666;"><strong>Days Remaining:</strong> <span style="color: #ff9800; font-weight: bold;">${daysLeft <= 0 ? 'Last day today' : `${daysLeft} ${daysLeft === 1 ? 'day' : 'days'}`}</span></p>
                </div>

                ${renewCall.button(`<div style="text-align: center; margin: 30px 0;">
                  <a href="${renewalUrl}" style="background: {{BRAND_FILL}}; color: {{BRAND_ON_FILL}}; border: 1px solid {{BRAND_INK}}; padding: 12px 30px; text-decoration: none; border-radius: 25px; font-weight: bold; font-size: 16px;  display: inline-block; transition: all 0.3s ease;">
                    🔄 Renew Membership Now
                  </a>
                </div>`)}

                <p style="font-size: 14px; color: #666; margin-top: 20px;">
                  Don't miss out on your fitness journey! Renew now to continue enjoying all {{GYM_NAME}} facilities and services.
                </p>
                <p style="font-size: 12px; color: #999; margin-top: 15px;">
                  ${renewCall.on ? 'This renewal link will expire in 7 days. ' : ''}If you have any questions, please don't hesitate to contact us.
                </p>
              </div>
              
              <div style="text-align: center; margin-top: 30px; padding-top: 20px; border-top: 1px solid #eee;">
                <p style="color: #666; margin-bottom: 5px;">Need help? Contact us:</p>
                <p style="color: #666; margin: 0;">📍 Address: {{GYM_ADDRESS}}</p>
                <p style="color: #666; margin: 5px 0;">📞 Phone: {{GYM_PHONE}}</p>
                <p style="color: #666; margin: 5px 0;">📧 Email: {{GYM_EMAIL}}</p>
              </div>
            </div>
          </div>
        `
      });
      const waPromise = user.phone
        ? sendWhatsAppText({
            phone: user.phone,
            message: `Hi ${user.name}, your {{GYM_NAME}} membership expires ${daysLeft <= 0 ? 'today' : `in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`} on ${new Date(user.endDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' })}. ${renewCall.text}`,
            kind: 'expiring',
            params: { name: user.name, days: daysLeft <= 0 ? 'less than a day' : `${daysLeft} day${daysLeft === 1 ? '' : 's'}`, date: new Date(user.endDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' }) },
          })
        : Promise.resolve(null);

      const [emailResult, waResult] = await Promise.allSettled([emailPromise, waPromise]);
      const emailSent = emailResult.status === 'fulfilled';
      const emailErrorMsg = emailSent ? null : (emailResult.reason && emailResult.reason.message) || 'Email failed';
      if (!emailSent) console.error('Email sending error in notifyExpiringMember:', emailResult.reason);
      const waSent = Boolean(user.phone) && waResult.status === 'fulfilled' && Boolean(waResult.value && waResult.value.ok);
      if (user.phone && !waSent) console.error('WhatsApp expiring notify not sent:', waResult.status === 'fulfilled' ? (waResult.value && waResult.value.reason) : 'error');

      res.status(200).json({
        status: 'success',
        message: reminderMessage(user, emailSent, waSent),
        daysLeft: daysLeft,
        emailSent,
        whatsappSent: waSent,
        emailError: emailErrorMsg
      });
    } catch (innerErr) {
      console.error('Inner error in notifyExpiringMember:', innerErr);
      res.status(500).json({ status: 'error', message: 'Something went wrong. Please try again.' });
    }
  } catch (error) {
    console.error('Error in notifyExpiringMember:', error);
    res.status(500).json({
      status: 'error',
      message: 'Internal server error'});
  }
};

exports.verifyRenewalToken = async (req, res) => {
  try {
    const { token } = req.params;

    // Only accept genuine renewal tokens (no fallback to the shared JWT_SECRET)
    const decoded = verifyRenewalJwt(token);

    const user = await User.findById(decoded.userId)
      .select('name email plan endDate renewalTokenNonce')
      .lean();

    if (!user) {
      return res.status(404).json({
        status: 'error',
        message: 'User not found'
      });
    }

    if (user.isDeleted) {
      return res.status(404).json({ status: 'error', message: 'This membership no longer exists.' });
    }

    // Verify single-use nonce if present in token
    if (!decoded.nonce || !user.renewalTokenNonce || decoded.nonce !== user.renewalTokenNonce) {
      return res.status(401).json({
        status: 'error',
        message: 'This renewal link has already been used or expired. Please request a new one.'
      });
    }

    // Return user data without sensitive information
    res.status(200).json({
      status: 'success',
      user: {
        name: user.name,
        email: user.email,
        currentPlan: user.plan,
        endDate: user.endDate
      }
    });
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
      return res.status(401).json({
        status: 'error',
        message: 'Invalid or expired token'
      });
    }
    res.status(500).json({
      status: 'error',
      message: 'Error verifying token'
    });
  }
};

// Cancel a member's open renewal payment orders so a late webhook / confirmation can't
// apply a renewal that was rejected or superseded (markPaymentPaid skips 'cancelled').
const cancelOpenRenewalPayments = async (userId, reason) => {
  const Payment = require('../models/Payment');
  const result = await Payment.updateMany(
    {
      user: userId,
      status: { $in: ['created', 'failed', 'expired'] },
      $or: [{ kind: 'renewal' }, { 'meta.isRenewal': true }, { 'meta.type': 'renewal' }]
    },
    { $set: { status: 'cancelled', 'meta.cancelledReason': reason, 'meta.cancelledAt': new Date() } }
  );
  return result.modifiedCount || 0;
};

/**
 * Shared core of a member-initiated renewal request (emailed link OR member app).
 * Validates, stores user.pendingRenewal + a pending membershipHistory entry, creates the
 * UPI order for online payment, saves, notifies, and sends the HTTP response.
 * The admin still approves it in Renewals (cash) or the payment confirms it (online).
 */
const submitRenewalRequest = async (user, { plan, paymentMethod }, res, { fromLink = false } = {}) => {
  // All checks before the link is used up, so a rejected request can be retried
  if (user.isFrozen) {
    // Same rule for the app and the emailed link: approval would leave them paused
    return res.status(409).json({ status: 'error', code: 'FROZEN', message: 'Your membership is paused. Please ask the gym to resume it before renewing.' });
  }
  if (!['cash', 'online'].includes(paymentMethod)) {
    return res.status(400).json({ status: 'error', message: 'Payment method must be cash or online' });
  }
  if (!(await isPurchasablePlanAsync(plan))) {
    return res.status(400).json({ status: 'error', message: 'Invalid plan selected' });
  }
  // One open request at a time: a second one used to overwrite pendingRenewal and leave a
  // stray pending entry (and a payable order) behind
  if (user.pendingRenewal?.requestedPlan) {
    return res.status(409).json({
      status: 'error',
      message: 'You already have a renewal request waiting for approval. Please contact the gym.'
    });
  }

  // The join itself must be paid first: renewing on top of an unpaid join stacked two
  // periods, and paying only the renewal confirmed both
  const unpaidJoin = user.paymentStatus === 'pending' ||
    (user.membershipHistory || []).some((h) => h.type === 'join' && h.paymentStatus === 'pending');
  if (unpaidJoin) {
    return res.status(409).json({
      status: 'error',
      code: 'JOIN_UNPAID',
      message: 'Your joining payment hasn’t been confirmed yet. Please finish it at the front desk before renewing.'
    });
  }

  // Using any path to renew uses up the emailed link too (single-use)
  user.renewalTokenNonce = null;
  const durationLabel = planDurationLabel(plan);

  // Determine start date: if current membership is still active, start after existing endDate; otherwise today
  const now = new Date();
  const existingEnd = new Date(user.endDate);
  const calculatedStartDate = (!isNaN(existingEnd.getTime()) && existingEnd > now) ? new Date(existingEnd) : new Date(now);
  const calculatedEndDate = addPlanDurationToDate(calculatedStartDate, plan);

  const previousPlan = user.plan;
  const previousAmount = await getPlanAmountAsync(user.plan);
  const priceCalculation = await calculateDiscountedPrice(plan);
  const newAmount = priceCalculation.finalPrice;

  // If this is the first renewal, ensure originalJoinDate is preserved
  if (!user.originalJoinDate) {
    user.originalJoinDate = user.startDate;
  }

  // CRITICAL: Do NOT immediately overwrite active plan/dates. Store as pending renewal request.
  user.pendingRenewal = {
    requestedPlan: plan,
    requestedStartDate: calculatedStartDate,
    calculatedEndDate: calculatedEndDate,
    previousPlan: previousPlan,
    previousEndDate: user.endDate,
    amount: newAmount,
    paymentMethod: paymentMethod,
    orderId: null, // set below for online orders
    requestedAt: new Date()
  };

  // Add pending entry to membershipHistory so revenue & plan are tracked upon approval
  user.membershipHistory = user.membershipHistory || [];
  user.membershipHistory.push({
    type: 'renewal',
    date: calculatedStartDate,
    duration: durationLabel,
    amount: newAmount,
    paymentMode: paymentMethod,
    plan: plan,
    paymentStatus: 'pending',
    offer: priceCalculation.appliedOffer || undefined
  });
  const renewalEntry = user.membershipHistory[user.membershipHistory.length - 1];

  let paymentData = null;
  let createdPayment = null;

  // Online payment (nothing to collect for a ₹0 price: that request is approved like cash)
  if (paymentMethod === 'online' && newAmount > 0) {
    const { createPayment } = require('../services/paymentService');
    try {
      const { payment } = await createPayment({
        userId: user._id,
        plan: plan,
        amount: newAmount,
        kind: 'renewal',
        historyEntryId: renewalEntry._id
      });
      createdPayment = payment;
      user.pendingRenewal.orderId = payment.orderId;

      paymentData = {
        orderId: payment.orderId,
        paymentId: payment._id.toString(),
        upiIntent: payment.upiIntent,
        qrImage: payment.qrImage,
        amount: payment.amount,
        currency: payment.currency,
        expiresAt: payment.expiresAt,
        status: payment.status
      };
    } catch (paymentError) {
      // Nothing has been saved yet, so the request (and any renewal link) can be retried
      logger.error('Error creating payment for renewal (user %s): %s', user._id, paymentError.message);
      return res.status(502).json({
        status: 'error',
        message: fromLink
          ? 'Could not set up online payment. Your renewal link is still valid — please try again or choose cash.'
          : 'Could not set up online payment. Please try again or choose cash.'
      });
    }
  }

  // If the member can't be saved, the order must not stay payable on its own
  const cancelOrphanOrder = async () => {
    if (!createdPayment) return;
    const Payment = require('../models/Payment');
    await Payment.updateOne(
      { _id: createdPayment._id, status: 'created' },
      { $set: { status: 'cancelled', 'meta.cancelledReason': 'renewal_not_saved', 'meta.cancelledAt': new Date() } }
    ).catch((e) => logger.error('Could not cancel orphan renewal order %s: %s', createdPayment.orderId, e.message));
  };
  let saved;
  try {
    saved = await saveUserGuarded(user, res);
  } catch (saveErr) {
    await cancelOrphanOrder();
    throw saveErr;
  }
  if (!saved) { await cancelOrphanOrder(); return; }
  invalidateUserCaches();
  require('../services/staffNotify').notifyStaff('renewal_request', {
    memberId: String(user._id), name: user.name, plan: getPlanDisplayName(plan), method: paymentMethod, amount: newAmount,
  });

  runInBackground('renewMembership notifications', async () => {
    // Send confirmation email
    await sendEmailQuietly({
      email: user.email,
      subject: 'Membership Renewal Request Received - {{GYM_NAME}}',
      html: `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Renewal Request - {{GYM_NAME}}</title>
        </head>
        <body style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; background-color: #f8f8f8; padding: 20px;">
          <div style="background-color: #ffffff; padding: 20px; border-radius: 10px; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
            <div style="text-align: center; margin-bottom: 30px;">
              <h1 style="color: #333; margin: 0;">Renewal Request Received! 🎉</h1>
              <p style="color: #666; margin-top: 10px;">Your {{GYM_NAME}} membership renewal is being processed</p>
            </div>

            <div style="margin-bottom: 30px;">
              <p style="color: #444; font-size: 16px;">Dear ${escapeHtml(user.name)},</p>
              <p style="color: #444; line-height: 1.5;">Thank you for choosing to continue your fitness journey with {{GYM_NAME}}! Your renewal request has been received and is pending approval.</p>
            </div>

            <div style="background-color: #f5f5f5; padding: 20px; border-radius: 8px; margin-bottom: 30px;">
              <h2 style="color: #333; margin-top: 0; font-size: 18px;">Renewal Details</h2>
              <table style="width: 100%; border-collapse: collapse;">
                <tr>
                  <td style="padding: 8px 0; color: #666;">Previous Plan:</td>
                  <td style="padding: 8px 0; color: #333; font-weight: bold;">${getPlanDisplayName(previousPlan)}</td>
                </tr>
                <tr>
                  <td style="padding: 8px 0; color: #666;">Previous Amount:</td>
                  <td style="padding: 8px 0; color: #333; font-weight: bold;">₹${previousAmount.toLocaleString('en-IN')}</td>
                </tr>
                <tr>
                  <td style="padding: 8px 0; color: #666;">New Plan:</td>
                  <td style="padding: 8px 0; color: #333; font-weight: bold;">${getPlanDisplayName(plan)}</td>
                </tr>
                <tr>
                  <td style="padding: 8px 0; color: #666;">New Amount:</td>
                  <td style="padding: 8px 0; color: #333; font-weight: bold;">₹${newAmount.toLocaleString('en-IN')}</td>
                </tr>
                <tr>
                  <td style="padding: 8px 0; color: #666;">Start Date:</td>
                  <td style="padding: 8px 0; color: #333; font-weight: bold;">${new Date(calculatedStartDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' })}</td>
                </tr>
                <tr>
                  <td style="padding: 8px 0; color: #666;">End Date:</td>
                  <td style="padding: 8px 0; color: #333; font-weight: bold;">${new Date(calculatedEndDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' })}</td>
                </tr>
                <tr>
                  <td style="padding: 8px 0; color: #666;">Payment Method:</td>
                  <td style="padding: 8px 0; color: #333; font-weight: bold;">${paymentMethod.charAt(0).toUpperCase() + paymentMethod.slice(1)}</td>
                </tr>
                <tr>
                  <td style="padding: 8px 0; color: #666;">Status:</td>
                  <td style="padding: 8px 0; color: #ff9800; font-weight: bold;">Pending Approval</td>
                </tr>
              </table>
            </div>

            <div style="background-color: #fff3e0; padding: 15px; border-radius: 8px; margin-bottom: 30px;">
              <p style="color: #f57c00; margin: 0;">⚠️ Important Note:</p>
              <p style="color: #666; margin: 10px 0 0 0;">Your membership will be activated once the payment is confirmed by our admin team. Please ensure your payment is completed as per the selected payment method.</p>
            </div>

            <div style="background-color: #e8f5e9; padding: 15px; border-radius: 8px; margin-bottom: 30px;">
              <p style="color: #2e7d32; margin: 0;">✨ What's Next?</p>
              <ul style="color: #666; margin: 10px 0 0 0; padding-left: 20px;">
                <li>Complete your payment as per the selected method</li>
                <li>Wait for admin confirmation</li>
                <li>You'll receive another email once your renewal is approved</li>
                <li>Continue enjoying all {{GYM_NAME}} facilities</li>
              </ul>
            </div>
            
            <div style="text-align: center; margin-top: 30px; padding-top: 20px; border-top: 1px solid #eee;">
              <p style="color: #666; margin-bottom: 5px;">Need help? Contact us:</p>
              <p style="color: #666; margin: 0;">📍 Address: {{GYM_ADDRESS}}</p>
              <p style="color: #666; margin: 5px 0;">📞 Phone: {{GYM_PHONE}}</p>
              <p style="color: #666; margin: 5px 0;">📧 Email: {{GYM_EMAIL}}</p>
            </div>
          </div>
        </body>
        </html>
      `
    });
    // WhatsApp renewal received
    try {
      const text = `Hi ${user.name}, your {{GYM_NAME}} renewal request for ${getPlanDisplayName(plan)} has been received. Start: ${new Date(calculatedStartDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' })}, End: ${new Date(calculatedEndDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' })}.`;
      await sendWhatsAppText({ phone: user.phone, message: text, kind: 'renewal_received', params: { name: user.name, plan: getPlanDisplayName(plan), start: new Date(calculatedStartDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' }), end: new Date(calculatedEndDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' }) } });
    } catch (waError) {
      console.error('WhatsApp renewal message error:', waError);
    }
  });

  res.status(200).json({
    status: 'success',
    message: 'Renewal request submitted successfully',
    paymentData: paymentData,
    orderId: paymentData?.orderId || null
  });
};

exports.renewMembership = async (req, res) => {
  try {
    const { token } = req.params;
    // (A client-supplied orderId is no longer read: it let any order be attached to this member.)
    const { plan, paymentMethod } = req.body;

    // Only accept genuine renewal tokens (no fallback to the shared JWT_SECRET)
    const decoded = verifyRenewalJwt(token);

    const user = await User.findById(decoded.userId);
    if (!user || user.isDeleted) {
      return res.status(404).json({
        status: 'error',
        message: 'User not found'
      });
    }

    // Verify nonce
    if (!decoded.nonce || !user.renewalTokenNonce || decoded.nonce !== user.renewalTokenNonce) {
      return res.status(401).json({
        status: 'error',
        message: 'This renewal link has already been used. Please request a new one.'
      });
    }

    return await submitRenewalRequest(user, { plan, paymentMethod }, res, { fromLink: true });
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
      return res.status(401).json({
        status: 'error',
        message: 'Invalid or expired token'
      });
    }
    res.status(500).json({
      status: 'error',
      message: 'Error processing renewal request'
    });
  }
};

// ============================ MEMBER APP: in-app renewal ============================

// Renewal starts the day after the current plan ends (if still active), otherwise today
const renewalStartFor = (endDate) => {
  const now = new Date();
  const end = new Date(endDate);
  return (!isNaN(end.getTime()) && end > now) ? new Date(end) : new Date(now);
};

/**
 * GET /api/member/renewal-options
 * Plans with live prices (offers applied), dates each plan would cover, and any pending request.
 */
exports.memberRenewalOptions = async (req, res) => {
  try {
    const user = await User.findById(req.member._id).select('plan endDate isFrozen pendingRenewal isDeleted').lean();
    if (!user || user.isDeleted) return res.status(404).json({ status: 'error', message: 'Member not found' });

    const { getSettings } = require('../utils/formatters');
    const settings = await getSettings();
    const pricing = settings?.planPricing;
    const keys = pricing ? (typeof pricing.keys === 'function' ? [...pricing.keys()] : Object.keys(pricing)) : [];
    const startDate = renewalStartFor(user.endDate);

    const plans = [];
    for (const key of keys) {
      if (!(await isPurchasablePlanAsync(key))) continue;
      const basePrice = await getPlanAmountAsync(key);
      const { finalPrice, discount, appliedOffer } = await calculateDiscountedPrice(key);
      plans.push({
        plan: key,
        label: getPlanDisplayName(key),
        months: parsePlanMonths(key),
        basePrice,
        finalPrice,
        discount,
        offerName: appliedOffer?.name || null,
        startDate,
        endDate: addPlanDurationToDate(startDate, key),
        isCurrent: key === user.plan
      });
    }
    plans.sort((a, b) => (a.months || 0) - (b.months || 0));

    let pending = null;
    const pr = user.pendingRenewal;
    if (pr?.requestedPlan) {
      let orderStatus = null, orderExpiresAt = null;
      if (pr.orderId) {
        const Payment = require('../models/Payment');
        const order = await Payment.findOne({ orderId: pr.orderId }).select('status expiresAt').lean();
        orderStatus = order?.status || null;
        orderExpiresAt = order?.expiresAt || null;
      }
      pending = {
        plan: pr.requestedPlan,
        label: getPlanDisplayName(pr.requestedPlan),
        amount: pr.amount,
        paymentMethod: pr.paymentMethod,
        startDate: pr.requestedStartDate,
        endDate: pr.calculatedEndDate,
        requestedAt: pr.requestedAt,
        orderId: pr.orderId || null,
        orderStatus,
        // The UPI QR can still be paid only while the order is open and not expired
        canPayOnline: !!pr.orderId && orderStatus === 'created' && orderExpiresAt && new Date(orderExpiresAt) > new Date()
      };
    }

    res.set('Cache-Control', 'private, no-cache');
    res.status(200).json({
      status: 'success',
      data: {
        canRenew: !user.isFrozen && !pending,
        reason: user.isFrozen ? 'frozen' : pending ? 'pending' : null,
        currentPlan: user.plan,
        currentEndDate: user.endDate,
        plans,
        pending
      }
    });
  } catch (error) {
    logger.error('memberRenewalOptions: %s', error.message);
    res.status(500).json({ status: 'error', message: 'Could not load renewal options' });
  }
};

/**
 * POST /api/member/renew  { plan, paymentMethod: 'cash' | 'online' }
 * Same request as the emailed renewal link, but authenticated by the member's app session.
 */
exports.memberRenewMembership = async (req, res) => {
  try {
    const user = await User.findById(req.member._id);
    if (!user || user.isDeleted) return res.status(404).json({ status: 'error', message: 'Member not found' });
    if (user.isFrozen) {
      return res.status(409).json({ status: 'error', message: 'Your membership is paused. Please ask the gym to resume it before renewing.' });
    }
    const { plan, paymentMethod } = req.body || {};
    return await submitRenewalRequest(user, { plan, paymentMethod }, res, { fromLink: false });
  } catch (error) {
    logger.error('memberRenewMembership: %s', error.message);
    res.status(500).json({ status: 'error', message: 'Error processing renewal request' });
  }
};

exports.rejectRenewal = async (req, res) => {
  try {
    const { userId } = req.params;
    const user = await User.findById(userId);

    if (!user) {
      return res.status(404).json({
        status: 'error',
        message: 'User not found'
      });
    }

    // If there was a pending renewal, restore previous plan & dates
    // A request never changes the plan or dates (it waits in pendingRenewal), so there is
    // normally nothing to restore. Restoring anyway threw away days added since (a freeze
    // resumed while the request waited). Only undo dates an old version really applied.
    if (user.pendingRenewal?.requestedPlan) {
      const pr = user.pendingRenewal;
      const sameDay = (a, b) => a && b && new Date(a).getTime() === new Date(b).getTime();
      if (pr.calculatedEndDate && sameDay(user.endDate, pr.calculatedEndDate)) {
        if (pr.previousPlan) user.plan = pr.previousPlan;
        if (pr.previousEndDate) user.endDate = pr.previousEndDate;
      }
      user.pendingRenewal = null;
    }

    // Determine subscription status based on current active endDate
    user.subscriptionStatus = computeSubscriptionStatus(user.endDate, { isFrozen: user.isFrozen });

    // Cancel linked online orders first, so a late webhook can't reactivate this renewal
    const cancelledOrders = await cancelOpenRenewalPayments(user._id, 'renewal_rejected');
    if (cancelledOrders) logger.info('Cancelled %d renewal payment order(s) for rejected user %s', cancelledOrders, user._id);

    // Remove any pending renewal entry from membershipHistory
    if (user.membershipHistory && user.membershipHistory.length > 0) {
      user.membershipHistory = user.membershipHistory.filter(
        h => !(h.type === 'renewal' && h.paymentStatus === 'pending')
      );
    }

    if (!(await saveUserGuarded(user, res))) return;
    invalidateUserCaches();

    runInBackground('rejectRenewal notifications', async () => {
      // Send rejection email
      await sendEmailQuietly({
        email: user.email,
        subject: 'Membership Renewal Request Rejected - {{GYM_NAME}}',
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
            <h1 style="color: #333; text-align: center;">Renewal Request Rejected</h1>
            
            <div style="background-color: #f9f9f9; padding: 20px; border-radius: 8px;">
              <p>Dear ${escapeHtml(user.name)},</p>
              <p>We regret to inform you that your membership renewal request has been rejected.</p>
              
              <div style="background-color: #fff; padding: 15px; border-radius: 8px; margin: 20px 0;">
                <h3>Membership Details:</h3>
                <p><strong>Current Plan:</strong> ${escapeHtml(getPlanDisplayName(user.plan))}</p>
                <p><strong>End Date:</strong> ${new Date(user.endDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' })}</p>
              </div>
              
              <p style="font-size: 14px; color: #666; margin-top: 20px;">
                If you have any questions or concerns, please contact our support team.
              </p>
            </div>
          </div>
        `
      });
      // WhatsApp rejection notice
      try {
        const text = `Hi ${user.name}, your {{GYM_NAME}} renewal request was rejected. Please contact support if you have questions.`;
        await sendWhatsAppText({ phone: user.phone, message: text, kind: 'renewal_declined', params: { name: user.name } });
      } catch (waError) {
        console.error('WhatsApp renewal reject error:', waError);
      }
    });

    res.status(200).json({
      status: 'success',
      message: 'Renewal request rejected successfully'
    });
  } catch (error) {
    console.error('Error rejecting renewal:', error);
    res.status(500).json({
      status: 'error',
      message: 'Error rejecting renewal request'
    });
  }
};

exports.addMembershipHistory = async (req, res) => {
  try {
    const { userId } = req.params;
    const {
      type,
      date,
      duration,
      amount,
      paymentMode,
      plan,
      paymentStatus,
      transactionId,
      notes
    } = req.body;

    // Validate required fields
    if (!type || !date || !duration || amount === undefined || amount === '' || !paymentMode || !plan) {
      return res.status(400).json({
        status: 'error',
        message: 'Missing required fields for membership history'
      });
    }
    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount < 0) {
      return res.status(400).json({ status: 'error', message: 'Amount must be a number of 0 or more' });
    }
    if (!['join', 'renewal'].includes(type) || !['cash', 'online'].includes(paymentMode) ||
        (paymentStatus && !['pending', 'confirmed'].includes(paymentStatus))) {
      return res.status(400).json({ status: 'error', message: 'Invalid type, payment mode or payment status' });
    }
    if (isNaN(new Date(date).getTime())) {
      return res.status(400).json({ status: 'error', message: 'Invalid date' });
    }
    if (numericAmount > 1000000) {
      return res.status(400).json({ status: 'error', field: 'amount', message: 'Amount can be at most 1000000' });
    }
    // An old payment can be recorded; one dated next year is a typo
    const entryTime = new Date(date).getTime();
    if (entryTime < MEMBERSHIP_MIN.getTime() || entryTime > Date.now() + 366 * DAY) {
      return res.status(400).json({ status: 'error', field: 'date', message: 'The date must be after the year 2000 and within the next year.' });
    }
    if (typeof plan !== 'string' || plan.length > 40 || (typeof duration !== 'string' && typeof duration !== 'number')) {
      return res.status(400).json({ status: 'error', field: 'plan', message: 'Invalid plan or duration' });
    }
    for (const [key, val, max] of [['transactionId', transactionId, 100], ['notes', notes, 500]]) {
      if (val !== undefined && val !== null && (typeof val !== 'string' || val.length > max)) {
        return res.status(400).json({ status: 'error', field: key, message: `${key === 'notes' ? 'Notes' : 'Transaction ID'} must be text of at most ${max} characters` });
      }
    }

    const entryDuration = planDurationLabel(plan) || String(duration).trim();
    if (!isValidDuration(entryDuration)) {
      return res.status(400).json({ status: 'error', message: 'Duration must be months (e.g. "3") or days (e.g. "15d")' });
    }

    // Find the user
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({
        status: 'error',
        message: 'User not found'
      });
    }

    // Initialize membershipHistory array if it doesn't exist
    if (!user.membershipHistory) {
      user.membershipHistory = [];
    }

    // Add the membership history entry
    const membershipEntry = {
      type,
      date: new Date(date),
      // Prefer the plan's real duration; keep the admin's value for plans we can't parse
      duration: entryDuration,
      amount: numericAmount,
      paymentMode,
      plan,
      paymentStatus: paymentStatus || 'pending',
      // Confirmed entries need paidAt or revenue screens may file them under the wrong month
      // (an old payment recorded today belongs to its own date, not this month's takings)
      paidAt: (paymentStatus === 'confirmed') ? new Date(Math.min(new Date(date).getTime(), Date.now())) : undefined,
      transactionId,
      notes,
      recordedBy: actorOf(req),
      confirmedBy: paymentStatus === 'confirmed' ? actorOf(req) : undefined
    };

    // Update the member's current plan and dates only for an entry that starts on or after
    // the current plan (recording an old payment used to roll the member back to that plan)
    const currentStart = user.startDate ? istStartOfDay(user.startDate).getTime() : -Infinity;
    const isLatestEntry = istStartOfDay(new Date(date)).getTime() >= currentStart;
    // File the entry in date order: the last entry counts as the member's current plan
    // (data-health, "mark pending"), so an old payment must not be appended at the end
    if (isLatestEntry) {
      user.membershipHistory.push(membershipEntry);
    } else {
      const entryTime = new Date(date).getTime();
      const at = user.membershipHistory.findIndex((h) => new Date(h.date).getTime() > entryTime);
      user.membershipHistory.splice(at < 0 ? user.membershipHistory.length : at, 0, membershipEntry);
    }
    if ((type === 'join' || type === 'renewal') && isLatestEntry) {
      user.plan = plan;
      user.startDate = new Date(date);

      // End date from the plan when we know it (day plans included); else the admin's months
      user.endDate = planDurationLabel(plan)
        ? addPlanDurationToDate(date, plan)
        : (/^\d+d$/i.test(String(duration).trim())
          ? new Date(new Date(date).getTime() + parseInt(duration, 10) * 24 * 60 * 60 * 1000) // "15d" = days
          : addMonthsToDate(date, parseInt(duration, 10) || 1));
      user.subscriptionStatus = computeSubscriptionStatus(user.endDate, { isFrozen: user.isFrozen });

      user.paymentMethod = paymentMode;
      // Only a status the admin actually gave changes the member's status (an entry added
      // without one used to flip a paid member back to 'pending')
      if (paymentStatus) user.paymentStatus = paymentStatus;
    }

    // Save the user
    if (!(await saveUserGuarded(user, res))) return;
    invalidateUserCaches();

    res.status(200).json({
      status: 'success',
      data: {
        membershipHistory: user.membershipHistory,
        currentPlan: {
          plan: user.plan,
          startDate: user.startDate,
          endDate: user.endDate,
          paymentMethod: user.paymentMethod,
          paymentStatus: user.paymentStatus
        }
      }
    });
  } catch (error) {
    console.error('Error adding membership history:', error);
    res.status(500).json({
      status: 'error',
      message: 'Error adding membership history'
    });
  }
};

// Admin-side renewal: when user fails to renew from mail, admin can renew on their behalf
exports.adminRenewMembership = async (req, res) => {
  try {
    const { userId } = req.params;
    const { plan, paymentMethod, manualStartDate } = req.body;

    if (!plan || !paymentMethod) {
      return res.status(400).json({
        status: 'error',
        message: 'Plan and payment method are required'
      });
    }
    if (typeof plan !== 'string' || !['cash', 'online'].includes(paymentMethod)) {
      return res.status(400).json({ status: 'error', message: typeof plan !== 'string' ? 'Invalid plan selected' : 'Payment method must be cash or online' });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({
        status: 'error',
        message: 'User not found'
      });
    }

    // Reject an accidental repeat (double-click / retry) of the same renewal
    const lastRenewal = user.renewals && user.renewals[user.renewals.length - 1];
    if (lastRenewal && lastRenewal.plan === plan && lastRenewal.renewedAt &&
        Date.now() - new Date(lastRenewal.renewedAt).getTime() < 30 * 1000) {
      return res.status(409).json({
        status: 'error',
        message: 'This member was already renewed with this plan a moment ago.'
      });
    }

    // Store previous plan details
    const previousPlan = user.plan;
    const previousAmount = await getPlanAmountAsync(user.plan);
    // Same offer-aware price as self-service renewals and registration
    const priceCalculation = await calculateDiscountedPrice(plan);
    const newAmount = priceCalculation.finalPrice;

    // If this is the first renewal, set the originalJoinDate
    if (!user.originalJoinDate) {
      user.originalJoinDate = user.startDate;
    }

    // Calculate new start and end dates
    const now = new Date();
    const storedEndDate = new Date(user.endDate);
    // Renewing a paused member ends the pause: give the paused days back first, so the new
    // plan starts after them (they were lost before, though the history said returned)
    const pauseCredit = user.isFrozen ? pausedDaysToCredit(user, req.user, now) : null;
    const currentEndDate = pauseCredit
      ? new Date(storedEndDate.getTime() + pauseCredit.daysFrozen * DAY_MS)
      : storedEndDate;
    // If admin provided a manual start date, use it; otherwise auto-calculate
    let newStartDate;
    let overlapWarning = null;
    if (manualStartDate && Number.isNaN(new Date(manualStartDate).getTime())) {
      return res.status(400).json({ status: 'error', message: 'Please enter a valid start date.' });
    }
    if (manualStartDate && !require('../middleware/auth').canHandleMoney(req.user)) {
      // Front desk: a renewal starts when the current plan ends (or today), give or take a
      // week. A far-off start date would sell a month and grant years.
      const autoStart = currentEndDate > now ? currentEndDate : now;
      const ms = istStartOfDay(new Date(manualStartDate)).getTime();
      if (ms > istStartOfDay(autoStart).getTime() + 7 * DAY_MS || ms < istStartOfDay(now).getTime() - 30 * DAY_MS) {
        return res.status(403).json({
          status: 'error',
          field: 'manualStartDate',
          message: 'Only the owner can start a renewal more than a week after the current plan ends, or over 30 days back.'
        });
      }
    }
    if (manualStartDate) {
      // Owner: any date from 2000 up to 5 years ahead (a typo year like 20266 is refused)
      const ms = new Date(manualStartDate).getTime();
      if (ms < MEMBERSHIP_MIN.getTime() || ms > Date.now() + 5 * 366 * DAY) {
        return res.status(400).json({ status: 'error', field: 'manualStartDate', message: 'The start date must be after the year 2000 and within the next 5 years.' });
      }
      // Start of that day in India (setHours used the server's timezone: UTC on hosts)
      newStartDate = istStartOfDay(new Date(manualStartDate));
      if (currentEndDate > now && newStartDate < currentEndDate) {
        overlapWarning = 'Selected start date overlaps the active plan and shortened its remaining days.';
      }
    } else {
      // If membership hasn't expired yet, start from current end date; otherwise start from today
      newStartDate = currentEndDate > now ? currentEndDate : now;
    }
    if (!(await isPurchasablePlanAsync(plan))) {
      return res.status(400).json({ status: 'error', message: 'Invalid plan selected' });
    }
    if (!['cash', 'online'].includes(paymentMethod)) {
      return res.status(400).json({ status: 'error', message: 'Payment method must be cash or online' });
    }
    const durationLabel = planDurationLabel(plan);
    const newEndDate = addPlanDurationToDate(newStartDate, plan);

    // Update user's membership details
    user.plan = plan;
    user.startDate = newStartDate;
    user.endDate = newEndDate;
    user.paymentMethod = paymentMethod;
    user.paymentStatus = 'confirmed'; // Admin-approved, so directly confirmed
    user.subscriptionStatus = 'active';

    // A renewal ends any freeze (otherwise isFrozen stays true on an 'active' member)
    if (user.isFrozen) {
      user.freezeHistory = user.freezeHistory || [];
      if (user.frozenAt) {
        user.freezeHistory.push({
          frozenAt: user.frozenAt,
          resumedAt: now,
          daysFrozen: pauseCredit ? pauseCredit.daysFrozen : 0,
          reason: user.freezeReason,
          originalEndDate: storedEndDate,
          newEndDate: currentEndDate
        });
      }
      user.isFrozen = false;
      user.frozenAt = undefined;
      user.freezeReason = undefined;
    }

    // This admin renewal supersedes any self-service request still waiting for approval
    if (user.pendingRenewal?.requestedPlan) {
      user.pendingRenewal = null;
      user.membershipHistory = (user.membershipHistory || []).filter(
        h => !(h.type === 'renewal' && h.paymentStatus === 'pending')
      );
      await cancelOpenRenewalPayments(user._id, 'superseded_by_admin_renewal');
    }

    // Log this renewal in the renewals array
    user.renewals = user.renewals || [];
    user.renewals.push({
      plan,
      startDate: newStartDate,
      endDate: newEndDate,
      paymentMethod,
      renewedAt: new Date(),
      previousPlan,
      previousAmount,
      newAmount
    });

    // Increment renewal count
    user.renewalCount = (user.renewalCount || 0) + 1;

    // Add to membershipHistory for revenue tracking
    if (!user.membershipHistory) {
      user.membershipHistory = [];
    }
    user.membershipHistory.push({
      type: 'renewal',
      date: newStartDate,
      duration: durationLabel,
      amount: newAmount,
      paymentMode: paymentMethod,
      plan: plan,
      paymentStatus: 'confirmed',
      paidAt: new Date(),
      offer: priceCalculation.appliedOffer || undefined,
      recordedBy: actorOf(req),
      confirmedBy: actorOf(req)
    });

    if (!(await saveUserGuarded(user, res))) return;
    invalidateUserCaches();
    await syncTodayAttendance(user._id, {
      status: 'active',
      paymentStatus: 'confirmed',
      plan: user.plan
    });

    console.log(`Admin renewed membership for user ${user.name} (${userId}): ${previousPlan} -> ${plan}, renewalCount: ${user.renewalCount}`);

    // Return success to the client immediately so UI doesn't hang
    res.status(200).json({
      status: 'success',
      message: 'Membership renewed successfully',
      data: {
        user: user
      },
      ...(overlapWarning ? { warning: overlapWarning } : {})
    });

    // Run PDF generation, Email, and WhatsApp in the background
    runInBackground('adminRenewMembership notifications', async () => {
      try {
        // Generate receipt and send confirmation email
        let finalReceiptUrl = '';
        try {
          const receiptUrl = await generateReceipt(user);
          if (receiptUrl && typeof receiptUrl === 'string') {
            let emailBaseUrl = getBackendUrl();
            emailBaseUrl = emailBaseUrl.trim();
            if (!emailBaseUrl.startsWith('http://') && !emailBaseUrl.startsWith('https://')) {
              emailBaseUrl = `https://${emailBaseUrl}`;
            }
            emailBaseUrl = emailBaseUrl.replace(/\/+$/, '');

            const vercelPreviewPattern = /-[a-z0-9]{7,}-[a-z0-9-]+\.vercel\.app/i;
            if (vercelPreviewPattern.test(emailBaseUrl)) {
              // keep the configured URL: never fall back to another deployment's address
            }

            const normalizedReceiptUrl = receiptUrl.startsWith('/') ? receiptUrl : `/${receiptUrl}`;
            finalReceiptUrl = `${emailBaseUrl}${normalizedReceiptUrl}`;
          }
        } catch (receiptError) {
          console.error('Error generating receipt for admin renewal:', receiptError);
        }

        // Send confirmation email to user
        try {
          await sendEmail({
            email: user.email,
            subject: 'Membership Renewed - {{GYM_NAME}}',
            html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; background-color: #f8f8f8; padding: 20px;">
              <div style="background-color: #ffffff; padding: 20px; border-radius: 10px; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
                <h1 style="color: #333; text-align: center; margin: 0;">Membership Renewed! 🎉</h1>
                <p style="color: #666; text-align: center; margin: 10px 0 30px 0;">Your {{GYM_NAME}} membership has been renewed successfully</p>
                
                <div style="background-color: #f9f9f9; padding: 20px; border-radius: 8px; margin-bottom: 20px;">
                  <p style="color: #444; font-size: 16px; margin: 0 0 15px 0;">Dear ${escapeHtml(user.name)},</p>
                  <p style="color: #444; line-height: 1.5; margin: 0 0 20px 0;">Great news! Your membership has been renewed by the admin. Here are your updated membership details:</p>
                  
                  <div style="background-color: #fff; padding: 15px; border-radius: 8px; margin: 20px 0;">
                    <h3 style="color: #333; margin: 0 0 15px 0;">Renewal Details:</h3>
                    <table style="width: 100%; border-collapse: collapse;">
                      <tr>
                        <td style="padding: 8px 0; color: #666;">Previous Plan:</td>
                        <td style="padding: 8px 0; color: #333; font-weight: bold;">${getPlanDisplayName(previousPlan)}</td>
                      </tr>
                      <tr>
                        <td style="padding: 8px 0; color: #666;">New Plan:</td>
                        <td style="padding: 8px 0; color: #4caf50; font-weight: bold;">${getPlanDisplayName(plan)}</td>
                      </tr>
                      <tr>
                        <td style="padding: 8px 0; color: #666;">Amount:</td>
                        <td style="padding: 8px 0; color: #333; font-weight: bold;">${formatIndianPrice(newAmount)}</td>
                      </tr>
                      <tr>
                        <td style="padding: 8px 0; color: #666;">Start Date:</td>
                        <td style="padding: 8px 0; color: #333; font-weight: bold;">${new Date(newStartDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' })}</td>
                      </tr>
                      <tr>
                        <td style="padding: 8px 0; color: #666;">End Date:</td>
                        <td style="padding: 8px 0; color: #333; font-weight: bold;">${new Date(newEndDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' })}</td>
                      </tr>
                      <tr>
                        <td style="padding: 8px 0; color: #666;">Payment Method:</td>
                        <td style="padding: 8px 0; color: #333; font-weight: bold;">${paymentMethod === 'online' ? 'Online Payment' : 'Cash Payment'}</td>
                      </tr>
                      <tr>
                        <td style="padding: 8px 0; color: #666;">Payment Status:</td>
                        <td style="padding: 8px 0; color: #4caf50; font-weight: bold;">Confirmed ✓</td>
                      </tr>
                      <tr>
                        <td style="padding: 8px 0; color: #666;">Total Renewals:</td>
                        <td style="padding: 8px 0; color: {{BRAND_INK}}; font-weight: bold;">${user.renewalCount}</td>
                      </tr>
                    </table>
                  </div>
                  
                  ${finalReceiptUrl ? `
                  <div style="text-align: center; margin: 30px 0; padding: 20px; background-color: #f8f9fa; border-radius: 10px; border: 2px dashed #dee2e6;">
                    <h3 style="color: #333; margin: 0 0 15px 0; font-size: 18px;">📄 Your Payment Receipt</h3>
                    <p style="color: #666; margin: 0 0 20px 0; font-size: 14px;">Download your official payment receipt for your records</p>
                    <a href="${finalReceiptUrl.replace(/"/g, '&quot;')}" 
                       target="_blank"
                       rel="noopener noreferrer"
                       style="display: inline-block; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 12px 30px; text-decoration: none; border-radius: 25px; font-weight: bold; font-size: 16px; box-shadow: 0 4px 15px rgba(102, 126, 234, 0.4);">
                      📥 Download Receipt
                    </a>
                    <p style="color: #999; margin: 15px 0 0 0; font-size: 12px;">Keep this receipt safe for your records</p>
                  </div>
                  ` : ''}
                  
                  <p style="font-size: 14px; color: #666; margin-top: 20px; text-align: center;">
                    Thank you for continuing your fitness journey with {{GYM_NAME}}! 💪
                  </p>
                </div>
                
                <div style="text-align: center; margin-top: 30px; padding-top: 20px; border-top: 1px solid #eee;">
                  <p style="color: #666; margin-bottom: 5px;">Need help? Contact us:</p>
                  <p style="color: #666; margin: 0;">📍 Address: {{GYM_ADDRESS}}</p>
                  <p style="color: #666; margin: 5px 0;">📞 Phone: {{GYM_PHONE}}</p>
                  <p style="color: #666; margin: 5px 0;">📧 Email: {{GYM_EMAIL}}</p>
                </div>
              </div>
            </div>
            `
          });
          console.log('✅ Admin renewal confirmation email sent to:', maskEmail(user.email));
        } catch (emailError) {
          console.error('Error sending admin renewal email:', emailError);
        }

        // WhatsApp notification
        try {
          const text = `Hi ${user.name}, your {{GYM_NAME}} membership has been renewed! Plan: ${getPlanDisplayName(plan)}, Start: ${new Date(newStartDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' })}, End: ${new Date(newEndDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' })}. Amount: ${formatIndianPrice(newAmount)}. Renewal #${user.renewalCount}. Thank you! 💪`;
          await sendWhatsAppText({ phone: user.phone, message: text, kind: 'renewed', params: { name: user.name, plan: getPlanDisplayName(plan), start: new Date(newStartDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' }), end: new Date(newEndDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' }), amount: formatIndianPrice(newAmount) } });
        } catch (waError) {
          console.error('WhatsApp admin renewal notify error:', waError);
        }
      } catch (backgroundError) {
        console.error('Background receipt/notification task failed:', backgroundError);
      }
    });
  } catch (error) {
    console.error('Error in admin renewal:', error);
    res.status(500).json({
      status: 'error',
      message: 'Error renewing membership'
    });
  }
};

/**
 * Freeze a member's subscription (Pause validity)
 */
const FREEZE_CAP_DAYS = 90;
exports.freezeMembership = async (req, res) => {
  try {
    const { userId } = req.params;
    const rawReason = req.body?.reason;
    if (rawReason !== undefined && rawReason !== null && (typeof rawReason !== 'string' || rawReason.length > 200)) {
      return res.status(400).json({ status: 'error', field: 'reason', message: 'Reason must be text of at most 200 characters.' });
    }
    const reason = (rawReason || '').trim() || 'Member requested leave';

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ status: 'error', message: 'Member not found' });
    }

    if (user.isFrozen) {
      return res.status(400).json({ status: 'error', message: 'Membership is already paused/frozen' });
    }
    // Pausing adds the paused days back on resume: an ended or unpaid membership has no days
    // to protect, so pausing it would just hand out free days later.
    if (user.isDeleted) {
      return res.status(404).json({ status: 'error', message: 'Member not found' });
    }
    if (user.paymentStatus === 'pending') {
      return res.status(400).json({ status: 'error', message: 'Confirm this member’s payment before pausing the membership.' });
    }
    if (istDaysLeft(user.endDate) < 0) {
      return res.status(400).json({ status: 'error', message: 'This membership has already ended. Renew it instead of pausing it.' });
    }

    user.isFrozen = true;
    user.frozenAt = new Date();
    user.freezeReason = reason;
    user.subscriptionStatus = 'frozen';

    await user.save();
    invalidateUserCaches();

    res.status(200).json({
      status: 'success',
      message: `${user.name}'s membership has been paused.`,
      data: { user }
    });
  } catch (error) {
    console.error('Error freezing membership:', error);
    res.status(500).json({ status: 'error', message: 'Something went wrong. Please try again.' });
  }
};

/**
 * Unfreeze / Resume a member's subscription & auto-extend their end date
 */
// Days to give back when a pause ends: whole IST days paused, and for staff without money
// rights at most FREEZE_CAP_DAYS a year per member (past that the owner decides)
const pausedDaysToCredit = (user, staff, now = new Date()) => {
  const daysPaused = user.frozenAt ? Math.max(0, istDaysBetween(new Date(user.frozenAt), now)) : 0;
  let daysFrozen = daysPaused;
  if (!require('../middleware/auth').canHandleMoney(staff)) {
    const yearAgo = now.getTime() - 365 * DAY_MS;
    const usedThisYear = (user.freezeHistory || [])
      .filter((h) => h.resumedAt && new Date(h.resumedAt).getTime() > yearAgo)
      .reduce((sum, h) => sum + (Number(h.daysFrozen) || 0), 0);
    daysFrozen = Math.min(daysPaused, Math.max(0, FREEZE_CAP_DAYS - usedThisYear));
  }
  return { daysPaused, daysFrozen, capped: daysFrozen < daysPaused };
};

exports.unfreezeMembership = async (req, res) => {
  try {
    const { userId } = req.params;

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ status: 'error', message: 'Member not found' });
    }

    if (!user.isFrozen || !user.frozenAt) {
      return res.status(400).json({ status: 'error', message: 'Membership is not currently frozen' });
    }

    const now = new Date();
    // Whole IST calendar days paused (freeze + resume on the same day = 0, not a free day)
    const { daysPaused, daysFrozen, capped } = pausedDaysToCredit(user, req.user, now);

    // Shift current endDate forward by the number of frozen days
    const currentEnd = new Date(user.endDate);
    const newEnd = new Date(currentEnd.getTime() + daysFrozen * 24 * 60 * 60 * 1000);

    // Save to freeze history
    user.freezeHistory = user.freezeHistory || [];
    user.freezeHistory.push({
      frozenAt: user.frozenAt,
      resumedAt: now,
      daysFrozen,
      reason: user.freezeReason,
      originalEndDate: currentEnd,
      newEndDate: newEnd
    });

    user.isFrozen = false;
    user.frozenAt = undefined;
    user.freezeReason = undefined;
    user.endDate = newEnd;
    // Extended date may still be in the past (frozen after it had already expired)
    user.subscriptionStatus = computeSubscriptionStatus(newEnd);

    // Preserve frozen days if a renewal request is waiting for approval
    if (daysFrozen > 0 && user.pendingRenewal?.requestedPlan) {
      const shiftMs = daysFrozen * 24 * 60 * 60 * 1000;
      if (user.pendingRenewal.requestedStartDate) {
        user.pendingRenewal.requestedStartDate = new Date(new Date(user.pendingRenewal.requestedStartDate).getTime() + shiftMs);
      }
      if (user.pendingRenewal.calculatedEndDate) {
        user.pendingRenewal.calculatedEndDate = new Date(new Date(user.pendingRenewal.calculatedEndDate).getTime() + shiftMs);
      }
    }

    if (!(await saveUserGuarded(user, res))) return;
    invalidateUserCaches();
    await syncTodayAttendance(user._id, {
      status: user.subscriptionStatus,
      paymentStatus: user.paymentStatus || 'confirmed',
      plan: user.plan
    });

    res.status(200).json({
      status: 'success',
      message: daysFrozen > 0
        ? `${user.name}'s membership resumed! Validity extended by ${daysFrozen} day${daysFrozen === 1 ? '' : 's'} until ${newEnd.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}.${capped ? ` Paused ${daysPaused} days; only the owner can give back more than ${FREEZE_CAP_DAYS} days a year.` : ''}`
        : `${user.name}'s membership resumed (paused less than a day, end date unchanged).`,
      data: {
        daysExtended: daysFrozen,
        newEndDate: newEnd,
        user
      }
    });
  } catch (error) {
    console.error('Error unfreezing membership:', error);
    res.status(500).json({ status: 'error', message: 'Something went wrong. Please try again.' });
  }
};

// Admin-side direct member registration (phone is optional)
exports.adminCreateMember = async (req, res) => {
  try {
    const body = req.body || {};
    const { plan, startDate: inputStartDate } = body;

    // Validate required fields for admin registration
    if (v.isBlank(body.name) || v.isBlank(body.email) || !plan) {
      return res.status(400).json({
        status: 'error',
        message: 'Name, email, and plan are required'
      });
    }

    // Each field checked before anything is saved: text of a sensible length, a real email,
    // a 10-digit mobile (any +91 / spaces form), known gender / payment values, a real birth date
    const name = v.text(body.name, 'name', { label: 'Name', max: 80, required: true, oneLine: true });
    const email = v.email(body.email, 'email', { required: true });
    const cleanPhone = v.phone(body.phone, 'phone') || null;
    const gender = v.oneOf(body.gender, 'gender', ['Male', 'Female', 'Other'], { label: 'Gender' });
    const address = v.text(body.address, 'address', { label: 'Address', max: 300 });
    const paymentMethod = v.oneOf(body.paymentMethod, 'paymentMethod', ['cash', 'online'], { label: 'Payment method' }) || 'cash';
    const paymentStatus = v.oneOf(body.paymentStatus, 'paymentStatus', ['pending', 'confirmed'], { label: 'Payment status' }) || 'confirmed';
    const dob = v.dob(body.dob);
    if (typeof plan !== 'string' || plan.length > 40) {
      return res.status(400).json({ status: 'error', field: 'plan', message: 'Invalid plan selected. Unknown plans are not allowed.' });
    }

    if (!(await isPurchasablePlanAsync(plan))) {
      return res.status(400).json({
        status: 'error',
        message: 'Invalid plan selected. Unknown plans are not allowed.'
      });
    }

    const durationLabel = planDurationLabel(plan);
    if (inputStartDate && Number.isNaN(new Date(inputStartDate).getTime())) {
      return res.status(400).json({ status: 'error', field: 'startDate', message: 'Please enter a valid start date.' });
    }
    if (inputStartDate) membershipDate(inputStartDate, 'startDate', 'Start date');
    const startDate = istStartOfDay(inputStartDate ? new Date(inputStartDate) : new Date());
    if (Number.isNaN(startDate.getTime())) {
      return res.status(400).json({ status: 'error', message: 'Please enter a valid start date.' });
    }
    // Front desk: within 30 days of today either way; the owner can set any date (migrating
    // old members in)
    if (!require('../middleware/auth').canHandleMoney(req.user) && !startDateWithin(startDate, { back: 30, ahead: 30 })) {
      return res.status(403).json({
        status: 'error',
        field: 'startDate',
        message: 'Only the owner can set a start date more than 30 days from today.'
      });
    }

    const endDate = addPlanDurationToDate(startDate, plan);

    let photoPath = DEFAULT_MEMBER_PHOTO;
    if (req.file) {
      try {
        photoPath = await uploadToCloudinary(req.file.buffer, req.file.mimetype);
      } catch (uploadError) {
        console.error('Cloudinary photo upload error:', uploadError);
      }
    }

    const priceCalculation = await calculateDiscountedPrice(plan);
    const lockedAmount = priceCalculation.finalPrice;

    const userData = {
      name,
      email,
      gender: gender || 'Male',
      address: address || 'Gym Member',
      plan,
      originalJoinDate: startDate,
      startDate: startDate,
      endDate: endDate,
      paymentMethod: paymentMethod,
      paymentStatus: paymentStatus,
      // From the dates (a backdated plan may already be expired). Payment state lives in
      // paymentStatus, same as public registration; 'pending' here would also make the
      // member look like a self-service renewal request.
      subscriptionStatus: computeSubscriptionStatus(endDate),
      photo: photoPath
    };

    if (cleanPhone) {
      userData.phone = cleanPhone;
    }
    if (dob) userData.dob = dob;

    const user = new User(userData);

    // Lock price in membership history
    user.membershipHistory = [{
      type: 'join',
      date: startDate,
      duration: durationLabel,
      amount: lockedAmount,
      paymentMode: paymentMethod,
      plan: plan,
      paymentStatus: paymentStatus,
      paidAt: paymentStatus === 'confirmed' ? new Date() : undefined,
      offer: priceCalculation.appliedOffer || undefined
    }];

    await user.save();
    invalidateUserCaches();
    logger.info('Member created by Admin successfully: %s (%s)', user.name, user._id);

    runInBackground('adminCreateMember notifications', async () => {
      // Send Confirmation Email with receipt if payment is confirmed, or Welcome Email if pending
      if (user.email) {
        try {
          if (paymentStatus === 'confirmed') {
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
              console.warn('Could not generate receipt URL for admin created member:', rErr.message);
            }

            const emailHtml = createPaymentConfirmationEmail(user, finalReceiptUrl);
            await sendEmail({
              email: user.email,
              subject: '⭐ Payment Confirmed - {{GYM_NAME}} Official Receipt & Tax Invoice',
              html: emailHtml
            });
            console.log('✅ Admin-created member payment confirmation email sent to:', maskEmail(user.email));
          } else {
            await sendEmail({
              email: user.email,
              subject: 'Welcome to {{GYM_NAME}} - Registration Received',
              html: createRegistrationEmail(user)
            });
            console.log('✅ Admin-created member registration email sent to:', maskEmail(user.email));
          }
        } catch (emailError) {
          console.error('Error sending confirmation email for admin-created member:', emailError);
        }
      }

      // Send WhatsApp if phone exists
      if (user.phone) {
        try {
          const text = `Hi ${user.name}, welcome to {{GYM_NAME}}! Your plan ${getPlanDisplayName(user.plan)} starts on ${new Date(user.startDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' })} and ends on ${new Date(user.endDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' })}.`;
          await sendWhatsAppText({ phone: user.phone, message: text, kind: 'welcome', params: { name: user.name, plan: getPlanDisplayName(user.plan), start: new Date(user.startDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' }), end: new Date(user.endDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' }) } });
        } catch (waError) {
          console.error('WhatsApp welcome message error:', waError);
        }
      }
    });

    res.status(201).json({
      status: 'success',
      message: 'Member registered successfully by Admin',
      data: { user }
    });
  } catch (error) {
    if (v.sendInputError(res, error)) return;
    if (badInput(res, error)) return;
    console.error('Admin create member error:', error);
    if (error.code === 11000) {
      const field = Object.keys(error.keyPattern || {})[0] || 'Email or Phone';
      return res.status(400).json({
        status: 'error',
        message: `${field} already exists in database`,
        field
      });
    }
    res.status(500).json({
      status: 'error',
      message: 'Error creating member'
    });
  }
};
// PATCH /api/users/:id/trainer { trainerId: string | null } — owner / receptionist
exports.assignTrainer = async (req, res) => {
  try {
    const Admin = require('../models/Admin');
    const { trainerId } = req.body || {};
    let value = null;
    if (trainerId && (typeof trainerId !== 'string' || !require('mongoose').Types.ObjectId.isValid(trainerId))) {
      return res.status(400).json({ status: 'error', message: 'Trainer not found' });
    }
    if (trainerId) {
      const t = await Admin.findOne({ _id: trainerId, role: 'trainer', isActive: { $ne: false } }).select('_id').lean();
      if (!t) return res.status(400).json({ status: 'error', message: 'Trainer not found' });
      value = t._id;
    }
    const user = await User.findByIdAndUpdate(req.params.id, { assignedTrainer: value }, { new: true }).select('_id assignedTrainer');
    if (!user) return res.status(404).json({ status: 'error', message: 'Member not found' });
    invalidateUserCaches();
    res.json({ status: 'success', data: { assignedTrainer: user.assignedTrainer } });
  } catch (e) {
    res.status(400).json({ status: 'error', message: 'Could not assign trainer' });
  }
};
