const User = require('../models/User');
const logger = require('../utils/logger');
const { planDurationLabel } = require('../utils/formatters');

/**
 * The price THIS gym charged for a plan on a given day. Each deployment is a different gym, so
 * prices come from its own Settings: the price history first (a change after the day tells us
 * the price before it), else today's price. Never another gym's numbers.
 */
const istDay = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(d));
const priceOn = (settings, plan, day) => {
  const valueOf = (prices) => {
    if (!prices) return undefined;
    const v = typeof prices.get === 'function' ? prices.get(plan) : prices[plan];
    return Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : undefined;
  };
  const joinDay = istDay(day);
  const changes = [...(settings?.priceHistory || [])]
    .filter((c) => c && c.changedAt)
    .sort((a, b) => new Date(a.changedAt) - new Date(b.changedAt));
  for (const c of changes) {
    if (istDay(c.changedAt) > joinDay) {
      const before = valueOf(c.previousPrices);
      if (before !== undefined) return before;
    }
  }
  return valueOf(settings?.planPricing);
};


// Members to backfill: marked paid, with no confirmed payment of any kind in their history.
// A member with a confirmed renewal but no join is NOT backfilled: their join date and price are
// unknown, and a guessed join could double-count money. They are counted for the owner instead.
const NO_CONFIRMED = { membershipHistory: { $not: { $elemMatch: { paymentStatus: 'confirmed' } } } };
const LEGACY_FILTER = { paymentStatus: 'confirmed', isDeleted: { $ne: true }, ...NO_CONFIRMED };
const RENEWED_NO_JOIN = {
  paymentStatus: 'confirmed',
  isDeleted: { $ne: true },
  membershipHistory: { $elemMatch: { paymentStatus: 'confirmed' }, $not: { $elemMatch: { type: 'join', paymentStatus: 'confirmed' } } }
};

const renewedNoJoin = async () => {
  const list = await User.find(RENEWED_NO_JOIN).select('name').limit(50).lean();
  const count = list.length < 50 ? list.length : await User.countDocuments(RENEWED_NO_JOIN);
  return { count, members: list.map((u) => ({ userId: u._id, name: u.name })) };
};

// What would be written: one row per member, priced from this gym's own settings
const planBackfill = (users, settings) => {
  const rows = [];
  const noPrice = [];
  const noLength = [];
  for (const u of users) {
    const joinedOn = u.originalJoinDate || u.startDate || u.createdAt;
    const duration = planDurationLabel(u.plan);
    if (!duration) { noLength.push({ userId: u._id, name: u.name, plan: u.plan }); continue; }
    const amount = joinedOn ? priceOn(settings, u.plan, joinedOn) : undefined;
    if (!amount) { noPrice.push({ userId: u._id, name: u.name, plan: u.plan }); continue; }
    rows.push({ userId: u._id, name: u.name, plan: u.plan, joinedOn, amount, duration, paymentMode: u.paymentMethod || 'cash' });
  }
  return { rows, noPrice, noLength };
};

/**
 * POST /api/migrate/backfill-membership-history[?preview=true]
 *
 * For members marked paid with no confirmed payment in their history (data from before history
 * was kept): adds a confirmed "join" entry, first in their history, dated their join day and
 * priced at this gym's price for the plan on that day (see priceOn). With ?preview=true it only
 * returns what it would write, so the owner can check the amounts first.
 * Each write is guarded on "still no confirmed payment", so re-running or a concurrent run
 * never adds a second entry, and a renewal approved meanwhile is left alone.
 */
exports.backfillMembershipHistory = async (req, res) => {
  try {
    const preview = req.query && req.query.preview === 'true';
    const Settings = require('../models/Settings');
    const [users, settings, renewed] = await Promise.all([
      User.find(LEGACY_FILTER).select('name plan startDate originalJoinDate createdAt paymentMethod').lean(),
      Settings.findOne().lean(),
      renewedNoJoin()
    ]);
    const { rows, noPrice, noLength } = planBackfill(users, settings);
    const total = rows.reduce((sum, r) => sum + r.amount, 0);

    if (preview) {
      return res.status(200).json({ status: 'success', data: { preview: true, rows, total, noPrice, noLength, renewedNoJoin: renewed } });
    }

    let backfilled = 0;
    for (const r of rows) {
      const result = await User.updateOne(
        { _id: r.userId, ...LEGACY_FILTER },
        { $push: { membershipHistory: { $each: [{
          type: 'join', date: r.joinedOn, duration: r.duration, amount: r.amount,
          paymentMode: r.paymentMode, plan: r.plan, paymentStatus: 'confirmed'
        }], $position: 0 } } }
      );
      backfilled += result.modifiedCount;
    }

    if (backfilled > 0) {
      const { clearMembershipHistoryCache } = require('../utils/cacheManager');
      clearMembershipHistoryCache();
    }
    logger.info('Join backfill: added %d, no price %d, no plan length %d, renewed without join %d',
      backfilled, noPrice.length, noLength.length, renewed.count);

    res.status(200).json({
      status: 'success',
      message: 'Join records added',
      data: { backfilled, skipped: rows.length - backfilled + noPrice.length + noLength.length, total: users.length, noPrice, noLength, renewedNoJoin: renewed }
    });
  } catch (error) {
    logger.error('Join backfill failed: %s', error.message);
    res.status(500).json({ status: 'error', message: 'Adding join records failed. Please try again.' });
  }
};

/** GET /api/migrate/status — how many paid members have no confirmed payment on record */
exports.getMigrationStatus = async (req, res) => {
  try {
    const [needsBackfill, totalConfirmedMembers, renewed] = await Promise.all([
      User.countDocuments(LEGACY_FILTER),
      User.countDocuments({ paymentStatus: 'confirmed', isDeleted: { $ne: true } }),
      renewedNoJoin()
    ]);
    res.status(200).json({
      status: 'success',
      data: {
        totalConfirmedMembers,
        alreadyMigrated: totalConfirmedMembers - needsBackfill,
        needsBackfill,
        migrationRequired: needsBackfill > 0,
        renewedNoJoin: renewed
      }
    });
  } catch (error) {
    console.error('migrationController failed:', error);
    res.status(500).json({ status: 'error', message: 'Something went wrong. Please try again.' });
  }
};

// ---------------------------------------------------------------------------
// paidAt backfill
// ---------------------------------------------------------------------------
const DAY_MS = 24 * 60 * 60 * 1000;
const istMonthKey = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 7);

/**
 * Best-effort reconstruction of WHEN a confirmed history entry was paid.
 * Returns { paidAt, source } or null when there's no trustworthy evidence
 * (the revenue charts then keep falling back to entry.date).
 *
 * @param user        lean user doc (createdAt, renewals, membershipHistory)
 * @param entry       one membershipHistory subdoc
 * @param paymentsByRef Map transactionRef/orderId -> paidAt (online payments)
 * @param usedRenewals Set of renewal indexes already matched for this user
 */
const inferPaidAt = (user, entry, paymentsByRef, usedRenewals, now = new Date()) => {
  const valid = (d) => d && !isNaN(new Date(d).getTime()) && new Date(d) <= now;

  // 1. Online payment: exact gateway confirmation time
  if (entry.transactionId && paymentsByRef.has(entry.transactionId)) {
    const paidAt = paymentsByRef.get(entry.transactionId);
    if (valid(paidAt)) return { paidAt: new Date(paidAt), source: 'payment' };
  }

  // 2. Renewal: the renewals[] record for the same plan + start date
  if (entry.type === 'renewal' && Array.isArray(user.renewals)) {
    const entryStart = new Date(entry.date).getTime();
    let best = -1;
    let bestDiff = Infinity;
    user.renewals.forEach((r, i) => {
      if (usedRenewals.has(i) || r.plan !== entry.plan || !r.startDate || !valid(r.renewedAt)) return;
      const diff = Math.abs(new Date(r.startDate).getTime() - entryStart);
      if (diff <= 1.5 * DAY_MS && diff < bestDiff) { best = i; bestDiff = diff; }
    });
    if (best >= 0) {
      usedRenewals.add(best);
      return { paidAt: new Date(user.renewals[best].renewedAt), source: 'renewal' };
    }
  }

  // 3. Join whose plan started noticeably after registration: paid at registration
  if (entry.type === 'join' && valid(user.createdAt) &&
      new Date(entry.date).getTime() - new Date(user.createdAt).getTime() > DAY_MS) {
    return { paidAt: new Date(user.createdAt), source: 'registration' };
  }

  return null;
};
exports.inferPaidAt = inferPaidAt;

/**
 * POST /api/migrate/backfill-paid-at            -> dry run (preview only)
 * POST /api/migrate/backfill-paid-at?apply=true -> write changes
 *
 * Fills membershipHistory[].paidAt for confirmed entries that lack it, so
 * revenue charts place old payments in the month the money was collected.
 * Never changes amounts/dates; only sets paidAt where it is still missing,
 * so it is idempotent and safe to re-run.
 */
exports.backfillPaidAt = async (req, res) => {
  const apply = req.query.apply === 'true';
  try {
    const Payment = require('../models/Payment');
    const payments = await Payment.find({ status: 'paid', paidAt: { $ne: null } })
      .select('transactionRef orderId paidAt').lean();
    const paymentsByRef = new Map();
    for (const p of payments) {
      if (p.transactionRef) paymentsByRef.set(p.transactionRef, p.paidAt);
      if (p.orderId) paymentsByRef.set(p.orderId, p.paidAt);
    }

    // Include deleted members: their past payments still count as revenue
    const users = await User.find({ 'membershipHistory.0': { $exists: true } })
      .select('name createdAt renewals membershipHistory').lean();

    const ops = [];
    const stats = { scanned: 0, alreadySet: 0, inferred: 0, monthChanged: 0, unresolved: 0, bySource: {} };
    const samples = [];

    for (const user of users) {
      const usedRenewals = new Set();
      for (const entry of user.membershipHistory || []) {
        if (entry.paymentStatus !== 'confirmed') continue;
        stats.scanned++;
        if (entry.paidAt) { stats.alreadySet++; continue; }

        const result = inferPaidAt(user, entry, paymentsByRef, usedRenewals);
        if (!result) { stats.unresolved++; continue; }

        stats.inferred++;
        stats.bySource[result.source] = (stats.bySource[result.source] || 0) + 1;
        const moved = istMonthKey(result.paidAt) !== istMonthKey(entry.date);
        if (moved) {
          stats.monthChanged++;
          if (samples.length < 25) {
            samples.push({
              member: user.name, type: entry.type, amount: entry.amount,
              fromMonth: istMonthKey(entry.date), toMonth: istMonthKey(result.paidAt), source: result.source
            });
          }
        }

        ops.push({
          updateOne: {
            filter: { _id: user._id },
            // arrayFilters re-check paidAt is still missing -> never overwrites live data
            update: { $set: { 'membershipHistory.$[e].paidAt': result.paidAt } },
            arrayFilters: [{ 'e._id': entry._id, 'e.paidAt': { $exists: false } }]
          }
        });
      }
    }

    let modified = 0;
    if (apply && ops.length) {
      for (let i = 0; i < ops.length; i += 500) {
        const r = await User.bulkWrite(ops.slice(i, i + 500), { ordered: false });
        modified += r.modifiedCount;
      }
      const { clearMembershipHistoryCache } = require('../utils/cacheManager');
      clearMembershipHistoryCache();
      logger.info('paidAt backfill applied', { modified, ...stats });
    }

    res.status(200).json({
      status: 'success',
      data: {
        mode: apply ? 'applied' : 'dry-run (add ?apply=true to write)',
        ...stats,
        modified,
        samplesOfMovedRevenue: samples,
        note: 'Unresolved entries keep using their original date in revenue charts.'
      }
    });
  } catch (error) {
    logger.error('paidAt backfill failed', { message: error.message, stack: error.stack });
    res.status(500).json({ status: 'error', message: 'Backfill failed. Please try again.' });
  }
};

// ---------------------------------------------------------------------------
// Data health: bad durations + member summary fields that disagree with history
// ---------------------------------------------------------------------------
const { checkMembership, badDurations } = require('../utils/membershipState');

const HEALTH_FIELDS = 'name phone plan endDate paymentStatus isFrozen freezeHistory pendingRenewal isDeleted membershipHistory';

const scanDataHealth = async () => {
  // Durations: every member, deleted ones too (their history still feeds revenue)
  const users = await User.find({}).select(HEALTH_FIELDS).lean();

  const durationOps = [];
  const unfixableDurations = [];
  let badDurationCount = 0;
  const memberOps = [];
  const members = [];
  const byCode = {};

  for (const user of users) {
    for (const d of badDurations(user)) {
      badDurationCount++;
      if (d.to) {
        durationOps.push({
          updateOne: {
            filter: { _id: user._id },
            update: { $set: { 'membershipHistory.$[e].duration': d.to } },
            arrayFilters: [{ 'e._id': d.entryId, 'e.duration': d.from }]
          }
        });
      } else if (unfixableDurations.length < 50) {
        const entry = user.membershipHistory.find(h => String(h._id) === String(d.entryId));
        unfixableDurations.push({ userId: user._id, name: user.name, plan: entry?.plan, duration: d.from });
      }
    }

    if (user.isDeleted) continue;
    const issues = checkMembership(user);
    if (!issues.length) continue;
    issues.forEach(i => { byCode[i.code] = (byCode[i.code] || 0) + 1; });

    const fix = Object.assign({}, ...issues.filter(i => i.fix).map(i => i.fix));
    if (Object.keys(fix).length) {
      // Guard on the values we read, so a member edited meanwhile is left alone
      memberOps.push({
        updateOne: {
          filter: { _id: user._id, plan: user.plan, paymentStatus: user.paymentStatus, 'pendingRenewal.requestedPlan': { $in: [null, ''] } },
          update: { $set: fix }
        }
      });
    }
    members.push({
      userId: user._id,
      name: user.name,
      phone: user.phone,
      issues: issues.map(i => ({ code: i.code, message: i.message, autoFix: Boolean(i.fix) }))
    });
  }

  const Payment = require('../models/Payment');
  const needsReview = await Payment.countDocuments({
    $or: [{ needsReview: true }, { 'meta.needsReview': true }],
    reviewedAt: null
  });

  return {
    durationOps,
    memberOps,
    report: {
      durations: {
        bad: badDurationCount,
        autoFixable: durationOps.length,
        needAdmin: badDurationCount - durationOps.length,
        needAdminSamples: unfixableDurations
      },
      membership: {
        membersWithIssues: members.length,
        autoFixable: memberOps.length,
        byCode,
        members: members.slice(0, 200)
      },
      paymentsNeedingReview: needsReview
    }
  };
};

/** GET /api/migrate/data-health — report only, writes nothing */
exports.getDataHealth = async (req, res) => {
  try {
    const { report } = await scanDataHealth();
    res.status(200).json({ status: 'success', data: report });
  } catch (error) {
    logger.error('Data health scan failed', { message: error.message, stack: error.stack });
    res.status(500).json({ status: 'error', message: 'Data health scan failed. Please try again.' });
  }
};

/**
 * POST /api/migrate/data-health/repair
 * Applies only the certain fixes: durations derivable from the plan, and plan/paymentStatus
 * that must match the latest history entry. Everything else is left for the admin.
 * Idempotent: re-running after success changes nothing.
 */
exports.repairDataHealth = async (req, res) => {
  try {
    const { durationOps, memberOps } = await scanDataHealth();
    const run = async (ops) => {
      let modified = 0;
      for (let i = 0; i < ops.length; i += 500) {
        const r = await User.bulkWrite(ops.slice(i, i + 500), { ordered: false });
        modified += r.modifiedCount;
      }
      return modified;
    };
    const durationsFixed = await run(durationOps);
    const membersFixed = await run(memberOps);

    const { clearMembershipHistoryCache } = require('../utils/cacheManager');
    clearMembershipHistoryCache();
    logger.info('Data health repair applied', { durationsFixed, membersFixed });

    const { report } = await scanDataHealth();
    res.status(200).json({ status: 'success', data: { durationsFixed, membersFixed, after: report } });
  } catch (error) {
    logger.error('Data health repair failed', { message: error.message, stack: error.stack });
    res.status(500).json({ status: 'error', message: 'Data health repair failed. Please try again.' });
  }
};
