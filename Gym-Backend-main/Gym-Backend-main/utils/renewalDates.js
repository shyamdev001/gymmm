// When a renewal request is approved (cash) or paid (online) late, its dates may already be
// in the past: requested 1 Jan while lapsed, approved 20 Jan, it used to end 1 Feb, so the
// member lost the days they waited. If the member has lapsed by the time it is approved, the
// renewal starts now and its end date is worked out again from the plan.
const { addPlanDurationToDate } = require('./formatters');

/**
 * Moves user.pendingRenewal (and its pending history entry) to start now when the member's
 * current membership has already ended and the requested start is in the past.
 * Mutates the (hydrated or plain) user. Returns true when the dates were moved.
 */
const restartLapsedRenewal = (user, now = new Date()) => {
  const pr = user && user.pendingRenewal;
  if (!pr || !pr.requestedPlan) return false;
  const currentEnd = new Date(user.endDate);
  const requestedStart = new Date(pr.requestedStartDate);
  const lapsed = Number.isNaN(currentEnd.getTime()) || currentEnd < now;
  if (!lapsed || Number.isNaN(requestedStart.getTime()) || requestedStart >= now) return false;

  const start = new Date(now);
  const end = addPlanDurationToDate(start, pr.requestedPlan);
  if (!end || Number.isNaN(new Date(end).getTime())) return false;

  // The pending renewal entry for this request (dated at the old start) moves with it
  const oldStart = requestedStart.getTime();
  const entry = [...(user.membershipHistory || [])].reverse().find((h) =>
    h && h.type === 'renewal' && h.paymentStatus === 'pending' && h.plan === pr.requestedPlan &&
    new Date(h.date).getTime() === oldStart);
  if (entry) entry.date = start;

  pr.requestedStartDate = start;
  pr.calculatedEndDate = end;
  if (typeof user.markModified === 'function') user.markModified('pendingRenewal');
  return true;
};

module.exports = { restartLapsedRenewal };
