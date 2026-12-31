const User = require('../models/User');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { istStartOfToday, istMonthRange, istYearRange, istDaysLeft, istDateString } = require('../utils/formatters');

// Revenue belongs to the month the money was collected (paidAt), falling back to the
// entry date for old records without paidAt — same rule as the admin revenue screens.
const revenueStages = (start, end) => [
  {
    $match: {
      'membershipHistory.paymentStatus': 'confirmed',
      $or: [
        { 'membershipHistory.paidAt': { $gte: start, $lte: end } },
        { 'membershipHistory.date': { $gte: start, $lte: end } }
      ]
    }
  },
  { $unwind: '$membershipHistory' },
  { $addFields: { _revDate: { $ifNull: ['$membershipHistory.paidAt', '$membershipHistory.date'] } } },
  { $match: { 'membershipHistory.paymentStatus': 'confirmed', _revDate: { $gte: start, $lte: end } } }
];

const DAY_MS = 24 * 60 * 60 * 1000;
const REMINDER_DAYS = [7, 3, 1];
const STILL_EXPIRING = { subscriptionStatus: { $nin: ['expired', 'frozen'] }, isFrozen: { $ne: true }, isDeleted: { $ne: true } };

const renewalLinkFor = (user, nonce) => {
  const renewalSecret = process.env.RENEWAL_JWT_SECRET || (process.env.JWT_SECRET + '_renewal');
  const token = jwt.sign({ userId: user._id.toString(), nonce, typ: 'member_renewal' }, renewalSecret, { expiresIn: '7d' });
  const { getFrontendUrl } = require('../config/urls');
  return `${process.env.FRONTEND_URL || getFrontendUrl()}/renew-membership/${token}`;
};

// Look the notifiers up at call time (lets tests and future queueing swap them)
const emailer = () => require('./emailService');
const whatsapp = () => require('./whatsappService');

const notifyExpired = async (user, nonce) => {
  let delivered = false;
  const renewalUrl = renewalLinkFor(user, nonce);
  const renewCall = await require('../utils/features').renewalCall(renewalUrl);
  const { escapeHtml, sendEmail } = emailer();
  const safeName = escapeHtml(user.name);
  const ended = new Date(user.endDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' });
  try {
    await sendEmail({
      email: user.email,
      subject: '{{GYM_NAME}} Membership Expired',
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h1>Your {{GYM_NAME}} Membership Has Expired</h1>
          <p>Dear ${safeName},</p>
          <p>Your membership plan has expired on ${ended}.</p>
          <p>To continue enjoying our services, please renew your membership.</p>
          ${renewCall.button(`<div style="text-align:center; margin: 30px 0;">
            <a href="${renewalUrl}" style="background: {{BRAND_FILL}}; color: {{BRAND_ON_FILL}}; border: 1px solid {{BRAND_INK}}; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">
              Renew Membership
            </a>
          </div>`)}
          <p>Thank you for choosing {{GYM_NAME}}!</p>
        </div>
      `
    });
    delivered = true;
  } catch (emailErr) {
    console.error(`Failed to send expired email to member ${user._id} (continuing run):`, emailErr.message);
  }
  try {
    const text = `Hi ${user.name}, your {{GYM_NAME}} membership expired on ${ended}. ${renewCall.text}`;
    const wa = await whatsapp().sendWhatsAppText({ phone: user.phone, message: text, kind: 'expired', params: { name: user.name, date: ended } });
    if (wa && wa.ok) delivered = true;
  } catch (waError) {
    console.error('WhatsApp expired notify error:', waError.message);
  }
  return delivered;
};

const notifyExpiring = async (user, daysLeft) => {
  let delivered = false;
  const { escapeHtml, sendEmail } = emailer();
  const safeName = escapeHtml(user.name);
  const ends = new Date(user.endDate).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' });
  const plural = daysLeft > 1 ? 's' : '';
  try {
    await sendEmail({
      email: user.email,
      subject: `{{GYM_NAME}} Membership Expiring in ${daysLeft} Day${plural}`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h1>Your {{GYM_NAME}} Membership is Expiring Soon</h1>
          <p>Dear ${safeName},</p>
          <p>Your membership plan will expire in ${daysLeft} day${plural} on ${ends}.</p>
          <p>To avoid any interruption in services, please renew your membership before it expires.</p>
          <p>Thank you for choosing {{GYM_NAME}}!</p>
        </div>
      `
    });
    delivered = true;
  } catch (emailErr) {
    console.error(`Failed to send expiring reminder email to member ${user._id} (continuing run):`, emailErr.message);
  }
  try {
    const text = `Hi ${user.name}, your {{GYM_NAME}} membership expires in ${daysLeft} day${plural} on ${ends}.`;
    const wa = await whatsapp().sendWhatsAppText({ phone: user.phone, message: text, kind: 'expiring', params: { name: user.name, days: `${daysLeft} day${plural}`, date: ends } });
    if (wa && wa.ok) delivered = true;
  } catch (waError) {
    console.error('WhatsApp expiry soon error:', waError.message);
  }
  return delivered;
};

// A member who has asked to renew (pendingRenewal.requestedPlan) is being dealt with by the
// desk: no "expiring" / "expired" nudges for them
const NO_OPEN_RENEWAL = { 'pendingRenewal.requestedPlan': { $in: [null, ''] } };
// An expired notice still owed is remembered on the member (expiryReminderKey), so a missed
// or failed run sends it later; only for memberships that ended in the last 30 days
const EXPIRED_NOTICE_DAYS = 30;
const expiredDueKey = (endDate) => `expired-due:${istDateString(endDate)}`;
const expiredSentKey = (endDate) => `expired:${istDateString(endDate)}`;

/**
 * The reminder a member is due for, as "<= N days" windows: 7 covers 7..4 days left, 3 covers
 * 3..2, 1 covers 1. A missed day still sends (with the real days left), and the key
 * (window + end date) makes each window send once.
 */
const reminderWindowFor = (daysLeft) => {
  if (!Number.isInteger(daysLeft) || daysLeft < Math.min(...REMINDER_DAYS)) return null;
  const fits = REMINDER_DAYS.filter((d) => daysLeft <= d);
  return fits.length ? Math.min(...fits) : null;
};

/**
 * Midnight step: mark lapsed memberships expired. Each member is CLAIMED with one conditional
 * update, so a renewal saved meanwhile is never overwritten and a second run finds nothing.
 * The expired notice is queued on the member (sent by sendExpiryNotices).
 */
const markExpiredSubscriptions = async () => {
  const today = istStartOfToday();
  const result = { expired: 0, failed: 0 };
  const lapsed = await User.find({ endDate: { $lt: today }, ...STILL_EXPIRING }).select('_id').lean();
  for (const { _id } of lapsed) {
    try {
      const user = await User.findOneAndUpdate(
        { _id, endDate: { $lt: today }, ...STILL_EXPIRING },
        { $set: { subscriptionStatus: 'expired', renewalTokenNonce: crypto.randomUUID() } },
        { new: true }
      ).select('endDate').lean();
      if (!user) continue; // renewed, frozen or already handled since the list was read
      result.expired += 1;
      await User.updateOne({ _id, endDate: user.endDate }, { $set: { expiryReminderKey: expiredDueKey(user.endDate) } });
    } catch (err) {
      result.failed += 1;
      console.error(`Error processing expired member ${_id}:`, err.message);
    }
  }
  return result;
};

/**
 * Daytime step (09:00 IST, and once on startup): send owed expired notices and the 7/3/1-day
 * reminders. Every message is claimed by a key first, so a rerun never sends it twice; a
 * message no channel delivered gives its key back and is retried next run.
 */
const sendExpiryNotices = async () => {
  const today = istStartOfToday();
  const result = { reminded: 0, noticed: 0, failed: 0 };

  // Expired notices owed (queued at midnight)
  const owed = await User.find({
    subscriptionStatus: 'expired',
    endDate: { $lt: today, $gte: new Date(today.getTime() - EXPIRED_NOTICE_DAYS * DAY_MS) },
    expiryReminderKey: /^expired-due:/,
    isFrozen: { $ne: true },
    isDeleted: { $ne: true },
    ...NO_OPEN_RENEWAL
  }).select('_id endDate').lean();
  for (const candidate of owed) {
    const dueKey = expiredDueKey(candidate.endDate);
    try {
      const user = await User.findOneAndUpdate(
        { _id: candidate._id, endDate: candidate.endDate, subscriptionStatus: 'expired', expiryReminderKey: dueKey, isDeleted: { $ne: true }, ...NO_OPEN_RENEWAL },
        { $set: { expiryReminderKey: expiredSentKey(candidate.endDate) } },
        { new: true }
      ).select('name email phone endDate renewalTokenNonce').lean();
      if (!user) continue; // renewed or already sent meanwhile
      let nonce = user.renewalTokenNonce;
      if (!nonce) {
        nonce = crypto.randomUUID();
        await User.updateOne({ _id: user._id }, { $set: { renewalTokenNonce: nonce } });
      }
      if (await notifyExpired(user, nonce)) {
        result.noticed += 1;
      } else {
        await User.updateOne({ _id: user._id, expiryReminderKey: expiredSentKey(candidate.endDate) }, { $set: { expiryReminderKey: dueKey } });
        result.failed += 1;
        console.error(`Expiry notice for member ${candidate._id} was not delivered by any channel`);
      }
    } catch (err) {
      result.failed += 1;
      console.error(`Error sending expiry notice to member ${candidate._id}:`, err.message);
    }
  }

  const windowEnd = new Date(today.getTime() + (Math.max(...REMINDER_DAYS) + 1) * DAY_MS);
  const nearing = await User.find({
    endDate: { $gte: today, $lt: windowEnd },
    subscriptionStatus: 'active',
    isFrozen: { $ne: true },
    isDeleted: { $ne: true },
    ...NO_OPEN_RENEWAL
  }).select('_id endDate').lean();
  for (const candidate of nearing) {
    try {
      const daysLeft = istDaysLeft(candidate.endDate);
      const window = reminderWindowFor(daysLeft);
      if (!window) continue;
      const key = `${window}d:${istDateString(candidate.endDate)}`;
      const user = await User.findOneAndUpdate(
        { _id: candidate._id, endDate: candidate.endDate, subscriptionStatus: 'active', expiryReminderKey: { $ne: key }, ...NO_OPEN_RENEWAL },
        { $set: { expiryReminderKey: key } },
        { new: true }
      ).select('name email phone endDate').lean();
      if (!user) continue; // already reminded, or renewed meanwhile
      if (await notifyExpiring(user, daysLeft)) {
        result.reminded += 1;
      } else {
        // Nothing went out: give the key back so the next run retries this reminder
        await User.updateOne({ _id: candidate._id, expiryReminderKey: key }, { $set: { expiryReminderKey: null } });
        result.failed += 1;
        console.error(`Reminder for member ${candidate._id} was not delivered by any channel`);
      }
    } catch (err) {
      result.failed += 1;
      console.error(`Error sending reminder to member ${candidate._id}:`, err.message);
    }
  }
  return result;
};

/**
 * Whole job in one call (the /cron endpoint and tests): mark expired, then send notices.
 * Days left are whole India calendar days (an evening end time no longer shifts it).
 * Returns { expired, reminded, failed }; a failure of the whole run is thrown to the caller.
 */
const checkExpiredSubscriptions = async () => {
  const marked = await markExpiredSubscriptions();
  const sent = await sendExpiryNotices();
  return { expired: marked.expired, reminded: sent.reminded, failed: marked.failed + sent.failed };
};

const calculateMonthlyRevenue = async (year, month) => {
  try {
    // Create start and end dates for the specified month
    // IST month (month is 1-based here)
    const { start: startDate, end: endDate } = istMonthRange(year, month - 1);

    const result = await User.aggregate([
      // All users incl. deleted (revenue is preserved for accounting)
      ...revenueStages(startDate, endDate),
      {
        $group: {
          _id: null,
          totalRevenue: { $sum: '$membershipHistory.amount' },
          cashRevenue: {
            $sum: {
              $cond: [
                { $eq: ['$membershipHistory.paymentMode', 'cash'] },
                '$membershipHistory.amount',
                0
              ]
            }
          },
          onlineRevenue: {
            $sum: {
              $cond: [
                { $eq: ['$membershipHistory.paymentMode', 'online'] },
                '$membershipHistory.amount',
                0
              ]
            }
          },
          newSubscriptions: {
            $sum: {
              $cond: [
                { $eq: ['$membershipHistory.type', 'join'] },
                1,
                0
              ]
            }
          },
          renewals: {
            $sum: {
              $cond: [
                { $eq: ['$membershipHistory.type', 'renewal'] },
                1,
                0
              ]
            }
          }
        }
      }
    ]);

    return {
      month,
      year,
      totalRevenue: result[0]?.totalRevenue || 0,
      cashRevenue: result[0]?.cashRevenue || 0,
      onlineRevenue: result[0]?.onlineRevenue || 0,
      newSubscriptionsCount: result[0]?.newSubscriptions || 0,
      renewalsCount: result[0]?.renewals || 0,
      startDate,
      endDate
    };
  } catch (error) {
    console.error('Error calculating monthly revenue:', error);
    throw error;
  }
};

const calculateYearlyRevenue = async (year) => {
  try {
    const { start: startDate, end: endDate } = istYearRange(year);

    const result = await User.aggregate([
      // All users incl. deleted (revenue is preserved for accounting)
      ...revenueStages(startDate, endDate),
      {
        $group: {
          _id: null,
          totalRevenue: { $sum: '$membershipHistory.amount' },
          cashRevenue: {
            $sum: {
              $cond: [
                { $eq: ['$membershipHistory.paymentMode', 'cash'] },
                '$membershipHistory.amount',
                0
              ]
            }
          },
          onlineRevenue: {
            $sum: {
              $cond: [
                { $eq: ['$membershipHistory.paymentMode', 'online'] },
                '$membershipHistory.amount',
                0
              ]
            }
          },
          newSubscriptions: {
            $sum: {
              $cond: [
                { $eq: ['$membershipHistory.type', 'join'] },
                1,
                0
              ]
            }
          },
          renewals: {
            $sum: {
              $cond: [
                { $eq: ['$membershipHistory.type', 'renewal'] },
                1,
                0
              ]
            }
          }
        }
      }
    ]);

    return {
      year,
      totalRevenue: result[0]?.totalRevenue || 0,
      cashRevenue: result[0]?.cashRevenue || 0,
      onlineRevenue: result[0]?.onlineRevenue || 0,
      newSubscriptionsCount: result[0]?.newSubscriptions || 0,
      renewalsCount: result[0]?.renewals || 0,
      startDate,
      endDate
    };
  } catch (error) {
    console.error('Error calculating yearly revenue:', error);
    throw error;
  }
};

const calculateRevenueByPlan = async () => {
  try {
    const result = await User.aggregate([
      {
        $unwind: '$membershipHistory'
      },
      {
        $match: {
          // Include all users (including deleted ones) for revenue calculations
          // Revenue data must be preserved even after member deletion for accounting purposes
          'membershipHistory.paymentStatus': 'confirmed'
        }
      },
      {
        $group: {
          _id: '$membershipHistory.plan',
          totalRevenue: { $sum: '$membershipHistory.amount' },
          count: { $sum: 1 },
          cashRevenue: {
            $sum: {
              $cond: [
                { $eq: ['$membershipHistory.paymentMode', 'cash'] },
                '$membershipHistory.amount',
                0
              ]
            }
          },
          onlineRevenue: {
            $sum: {
              $cond: [
                { $eq: ['$membershipHistory.paymentMode', 'online'] },
                '$membershipHistory.amount',
                0
              ]
            }
          }
        }
      }
    ]);

    const planRevenue = {};
    result.forEach(item => {
      planRevenue[item._id] = {
        totalRevenue: item.totalRevenue,
        count: item.count,
        cashRevenue: item.cashRevenue,
        onlineRevenue: item.onlineRevenue
      };
    });

    return planRevenue;
  } catch (error) {
    console.error('Error calculating revenue by plan:', error);
    throw error;
  }
};

const getRevenueForDateRange = async (startDate, endDate) => {
  try {
    // Ensure dates are in UTC
    // Walk IST calendar months from start to end
    const IST = 5.5 * 60 * 60 * 1000;
    const s0 = new Date(new Date(startDate).getTime() + IST);
    const e0 = new Date(new Date(endDate).getTime() + IST);
    let y = s0.getUTCFullYear(), m = s0.getUTCMonth();
    const endY = e0.getUTCFullYear(), endM = e0.getUTCMonth();
    const start = istMonthRange(y, m).start;
    const end = istMonthRange(endY, endM).end;

    const monthlyRevenues = [];
    while (y < endY || (y === endY && m <= endM)) {
      monthlyRevenues.push(await calculateMonthlyRevenue(y, m + 1));
      m += 1;
      if (m > 11) { m = 0; y += 1; }
    }

    // Calculate totals for the date range
    const totals = monthlyRevenues.reduce((acc, curr) => ({
      totalRevenue: acc.totalRevenue + curr.totalRevenue,
      cashRevenue: acc.cashRevenue + curr.cashRevenue,
      onlineRevenue: acc.onlineRevenue + curr.onlineRevenue,
      newSubscriptionsCount: acc.newSubscriptionsCount + curr.newSubscriptionsCount,
      renewalsCount: acc.renewalsCount + curr.renewalsCount
    }), {
      totalRevenue: 0,
      cashRevenue: 0,
      onlineRevenue: 0,
      newSubscriptionsCount: 0,
      renewalsCount: 0
    });

    return {
      monthlyRevenues,
      totals,
      startDate: start,
      endDate: end
    };
  } catch (error) {
    console.error('Error getting revenue for date range:', error);
    throw error;
  }
};

module.exports = {
  checkExpiredSubscriptions,
  markExpiredSubscriptions,
  sendExpiryNotices,
  reminderWindowFor,
  calculateMonthlyRevenue,
  getRevenueForDateRange
}; 