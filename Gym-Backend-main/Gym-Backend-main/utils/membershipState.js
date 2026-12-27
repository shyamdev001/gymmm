// One place that knows how a member's summary fields (plan, paymentStatus, endDate) relate to
// their membershipHistory. membershipHistory is the record of truth; the User fields are a
// summary of its latest entry. Used by the data-health check/repair tool and by the User
// model's drift warning on every save.
const { planDurationLabel, addPlanDurationToDate, getPlanDisplayName } = require('./formatters');

// Messages are read by gym owners: plan names and India dates, never internal codes
const planName = (p) => getPlanDisplayName(p);
const day = (d) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(d));

const DAY_MS = 24 * 60 * 60 * 1000;

// Valid membershipHistory.duration: months ("1".."12") or days ("15d")
const isValidDuration = (d) => typeof d === 'string' && /^[1-9]\d*d?$/.test(d);

// The entry describing the current membership: the last one in history order
const latestEntry = (user) => {
  const h = user.membershipHistory || [];
  return h.length ? h[h.length - 1] : null;
};

/** When a payment was made: paidAt if recorded, else its date (for renewals that is the start day) */
const paidOn = (entry) => new Date((entry && (entry.paidAt || entry.date)) || NaN);

/**
 * The payment a receipt shows: the latest PAID entry by when it was paid. Unpaid entries never
 * count. On a tie the later entry in history wins (a renewal recorded right after a join).
 */
const latestPaidEntry = (history) => {
  let best = null;
  let bestTime = -Infinity;
  for (const h of history || []) {
    if (!h || h.paymentStatus !== 'confirmed') continue;
    const t = paidOn(h).getTime();
    if (!Number.isNaN(t) && t >= bestTime) { best = h; bestTime = t; }
  }
  return best;
};

const hasOpenRenewal = (user) => Boolean(user.pendingRenewal && user.pendingRenewal.requestedPlan);

/**
 * Compare a member's summary fields with their history.
 * Returns a list of issues: { code, message, fix? }.
 * `fix` is present only when the right value is certain; it holds User fields to $set.
 * Issues without `fix` need an admin to decide.
 *
 * @param {object} user  lean or hydrated User
 * @param {object} [opts] { includeEndDate = true }
 */
const checkMembership = (user, { includeEndDate = true } = {}) => {
  const issues = [];
  const latest = latestEntry(user);

  if (!latest) {
    issues.push({ code: 'no_history', message: 'Has no payment history at all.' });
    return issues;
  }

  const open = hasOpenRenewal(user);

  if (open) {
    const pendingEntry = (user.membershipHistory || []).some(
      (h) => h.type === 'renewal' && h.paymentStatus === 'pending'
    );
    if (!pendingEntry) {
      issues.push({
        code: 'renewal_request_without_entry',
        message: 'A renewal request is waiting, but there is no renewal payment for it in their history.'
      });
    }
    // While a renewal is waiting, the User fields intentionally describe the old plan.
    return issues;
  }

  if (latest.paymentStatus === 'confirmed') {
    if (user.plan !== latest.plan) {
      issues.push({
        code: 'plan_mismatch',
        message: `Plan shows ${planName(user.plan)}, but their last payment was for ${planName(latest.plan)}.`,
        fix: { plan: latest.plan }
      });
    }
    if (user.paymentStatus !== 'confirmed') {
      issues.push({
        code: 'status_mismatch',
        message: 'Their last payment is confirmed, but the member is still marked unpaid.',
        fix: { paymentStatus: 'confirmed' }
      });
    }
    if (includeEndDate && planDurationLabel(latest.plan) && latest.date && user.endDate &&
        !user.isFrozen && !(user.freezeHistory && user.freezeHistory.length)) {
      const expected = addPlanDurationToDate(latest.date, latest.plan);
      if (Math.abs(new Date(user.endDate).getTime() - expected.getTime()) > 1.5 * DAY_MS) {
        issues.push({
          code: 'end_date_mismatch',
          message: `Membership ends ${day(user.endDate)}, but their last payment (${day(latest.date)}, ${planName(latest.plan)}) runs to ${day(expected)}.`
        });
      }
    }
  } else if (latest.type === 'join') {
    if (user.plan !== latest.plan) {
      issues.push({
        code: 'plan_mismatch',
        message: `Plan shows ${planName(user.plan)}, but their joining payment, still waiting, is for ${planName(latest.plan)}.`,
        fix: { plan: latest.plan }
      });
    }
    if (user.paymentStatus === 'confirmed') {
      issues.push({
        code: 'status_mismatch',
        message: 'Marked as paid, but their joining payment is still waiting. Confirm the payment, or mark the member unpaid.'
      });
    }
  } else {
    issues.push({
      code: 'orphan_pending_renewal',
      message: 'Their last entry is a renewal still waiting, but no renewal request is open. Approve or remove it.'
    });
  }

  return issues;
};

/**
 * History entries whose duration is missing/"null"/garbage.
 * Returns [{ entryId, from, to }] where `to` is null if the plan has no known duration.
 */
const badDurations = (user) =>
  (user.membershipHistory || [])
    .filter((h) => !isValidDuration(h.duration))
    .map((h) => ({ entryId: h._id, from: h.duration ?? null, to: planDurationLabel(h.plan) }));

module.exports = { isValidDuration, latestEntry, latestPaidEntry, paidOn, checkMembership, badDurations };
