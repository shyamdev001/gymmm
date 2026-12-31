// Bulk import of existing members from a spreadsheet (CSV parsed in the browser, sent as JSON rows).
// Meant for onboarding a gym that already has members: no emails/WhatsApp are sent and the
// dates/amounts in the sheet are kept as-is. `dryRun: true` validates without saving.
const User = require('../models/User');
const logger = require('../utils/logger');
const {
  computeSubscriptionStatus, addPlanDurationToDate, planDurationLabel,
  getSettings, getPlanAmountAsync, istDateFromParts, istStartOfToday,
} = require('../utils/formatters');
const { invalidateUserCaches } = require('./userController');

const MAX_ROWS = 2000;
const { DEFAULT_MEMBER_PHOTO: DEFAULT_PHOTO } = require('../config/urls');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Cells are text or numbers; an object/array cell counts as empty (not "[object Object]")
const str = (v) => (v == null || typeof v === 'object' ? '' : String(v).trim());

// Accepts 2026-03-15, 15/03/2026, 15-03-2026, 15.03.2026 (day first, Indian style).
const parseDate = (v) => {
  const s = str(v);
  if (!s) return null;
  let y, m, d;
  let mt = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (mt) [, y, m, d] = mt;
  else if ((mt = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/))) {
    [, d, m, y] = mt;
    if (y.length === 2) y = `20${y}`;
  } else return undefined;
  if (Number(y) < 1950 || Number(y) > 2100) return undefined;
  return istDateFromParts(Number(y), Number(m), Number(d)) ?? undefined; // India midnight on any server
};

const normGender = (v) => {
  const s = str(v).toLowerCase();
  if (!s) return 'Male';
  if (['m', 'male', 'man'].includes(s)) return 'Male';
  if (['f', 'female', 'woman'].includes(s)) return 'Female';
  if (['o', 'other'].includes(s)) return 'Other';
  return undefined;
};

const normPhone = (v) => {
  let s = str(v).replace(/[\s\-()]/g, '');
  if (!s) return '';
  s = s.replace(/^(\+?91)(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');
  return /^\d{10}$/.test(s) ? s : undefined;
};

// Match "3months", "3 Months", "3" or "Quarterly"-free text to a plan key in Settings by duration.
const buildPlanMatcher = (pricing) => {
  const keys = Object.keys(pricing || {});
  const byLabel = new Map();
  keys.forEach((k) => { const l = planDurationLabel(k); if (l && !byLabel.has(l)) byLabel.set(l, k); });
  return (v) => {
    const s = str(v);
    if (!s) return null;
    const exact = keys.find((k) => k.toLowerCase() === s.toLowerCase());
    if (exact) return exact;
    const label = planDurationLabel(/^\d+$/.test(s) ? `${s}months` : s);
    return (label && byLabel.get(label)) || null;
  };
};

exports.bulkImportMembers = async (req, res) => {
  try {
    const { rows, dryRun = false } = req.body || {};
    // Large files are sent in parts; the offset keeps row numbers matching the whole file
    const rowOffset = Math.min(1000000, Math.max(0, Number.parseInt(req.body && req.body.rowOffset, 10) || 0));
    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ status: 'error', message: 'No rows to import.' });
    }
    if (rows.length > MAX_ROWS) {
      return res.status(400).json({ status: 'error', message: `At most ${MAX_ROWS} rows per import.` });
    }

    const settings = await getSettings();
    const pricingRaw = settings && settings.planPricing;
    // Map first: a Mongoose Map's toObject() is still a Map, and Object.keys() of a Map is empty,
    // which made every row fail as "Unknown plan"
    const pricing = pricingRaw instanceof Map ? Object.fromEntries(pricingRaw)
      : pricingRaw && typeof pricingRaw.toObject === 'function' ? pricingRaw.toObject()
      : (pricingRaw || {});
    const matchPlan = buildPlanMatcher(pricing);

    // Existing emails/phones, to skip duplicates instead of failing on the unique index.
    // Includes the placeholder email a phone-only member is saved with, so the check catches
    // what the save would reject
    const phones = rows.map((r) => normPhone(r.phone)).filter(Boolean);
    const emails = [
      ...rows.map((r) => str(r.email).toLowerCase()).filter(Boolean),
      ...phones.map((p) => `walkin.${p}@noemail.local`),
    ];
    const existing = await User.find({ $or: [{ email: { $in: emails } }, { phone: { $in: phones } }] })
      .select('email phone').lean();
    const takenEmails = new Set(existing.map((u) => u.email));
    const takenPhones = new Set(existing.map((u) => u.phone).filter(Boolean));

    const results = [];
    const docs = [];
    const today = istStartOfToday();

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i] || {};
      const rowNo = rowOffset + i + 1;
      const errors = [];
      const name = str(r.name);
      const email = str(r.email).toLowerCase();
      const phone = normPhone(r.phone);
      const gender = normGender(r.gender);
      const plan = matchPlan(r.plan);
      // Today only when the column is empty: an unreadable date is an error, never a silent "today"
      const startDate = str(r.startDate) ? parseDate(r.startDate) : today;
      const joinDate = parseDate(r.joinDate);
      const endDateIn = parseDate(r.endDate);
      const payMethod = str(r.paymentMethod).toLowerCase() || 'cash';
      const payStatus = str(r.paymentStatus).toLowerCase() || 'confirmed';
      const amountIn = str(r.amount).replace(/[₹,\s]/g, '');

      if (!name) errors.push('Name is missing');
      else if (name.length > 80) errors.push('Name is longer than 80 characters');
      if (str(r.address).length > 300) errors.push('Address is longer than 300 characters');
      if (email.length > 254) errors.push('Email is not valid');
      if (!email && !phone) errors.push('Email or phone is missing');
      else if (email && !EMAIL_RE.test(email)) errors.push('Email is not valid');
      const resolvedEmail = email || (phone ? `walkin.${phone}@noemail.local` : '');
      if (phone === undefined) errors.push('Phone must be 10 digits');
      if (gender === undefined) errors.push('Gender must be Male, Female or Other');
      if (!plan) errors.push(str(r.plan) ? `Unknown plan "${str(r.plan)}"` : 'Plan is missing');
      if (startDate === undefined) errors.push('Start date is not valid (use DD/MM/YYYY)');
      if (joinDate === undefined) errors.push('Join date is not valid');
      if (endDateIn === undefined) errors.push('End date is not valid');
      if (!['cash', 'online', 'upi'].includes(payMethod)) errors.push('Payment method must be cash or online');
      if (!['confirmed', 'pending', 'paid'].includes(payStatus)) errors.push('Payment status must be confirmed or pending');
      if (amountIn && !(Number(amountIn) >= 0)) errors.push('Amount is not a number');
      else if (amountIn && Number(amountIn) > 1000000) errors.push('Amount is more than 1000000');

      if (resolvedEmail && takenEmails.has(resolvedEmail)) errors.push('Email already exists');
      if (phone && takenPhones.has(phone)) errors.push('Phone already exists');

      if (errors.length) { results.push({ row: rowNo, name, status: 'error', errors }); continue; }

      const endDate = endDateIn || addPlanDurationToDate(startDate, plan);
      if (endDate <= startDate) {
        results.push({ row: rowNo, name, status: 'error', errors: ['End date must be after start date'] });
        continue;
      }
      if (resolvedEmail) takenEmails.add(resolvedEmail);
      if (phone) takenPhones.add(phone);

      const paymentMethod = payMethod === 'upi' ? 'online' : payMethod;
      const paymentStatus = payStatus === 'paid' ? 'confirmed' : payStatus;
      const amount = amountIn ? Number(amountIn) : await getPlanAmountAsync(plan);

      docs.push({
        row: rowNo,
        data: {
          name, email: resolvedEmail, gender,
          ...(phone ? { phone } : {}),
          address: str(r.address) || 'Gym Member',
          plan,
          originalJoinDate: joinDate || startDate,
          startDate, endDate,
          paymentMethod, paymentStatus,
          subscriptionStatus: computeSubscriptionStatus(endDate),
          photo: DEFAULT_PHOTO,
          membershipHistory: [{
            type: 'join', date: startDate, duration: planDurationLabel(plan) || '1',
            amount: Number(amount) || 0, paymentMode: paymentMethod, plan, paymentStatus,
            paidAt: paymentStatus === 'confirmed' ? startDate : undefined,
            notes: 'Imported from CSV',
          }],
        },
      });
      // The check shows each amount, so the owner sees what will count as money received
      results.push({ row: rowNo, name, status: 'ok', plan, startDate, endDate, amount: Number(amount) || 0, amountFromPlan: !amountIn, paymentStatus });
    }

    let created = 0;
    if (!dryRun && docs.length) {
      // Save one by one so model validation/hooks run and one bad row can't sink the rest.
      for (const d of docs) {
        try {
          await new User(d.data).save();
          created++;
        } catch (e) {
          const r = results.find((x) => x.row === d.row);
          r.status = 'error';
          r.errors = [e.code === 11000 ? 'Duplicate email or phone' : e.message];
        }
      }
      if (created) invalidateUserCaches();
      logger.info('CSV import by %s: %d created, %d rows', req.user && req.user.id, created, rows.length);
    }

    const failed = results.filter((r) => r.status === 'error').length;
    res.json({
      status: 'success',
      dryRun: !!dryRun,
      summary: { total: rows.length, valid: rows.length - failed, failed, created },
      results,
    });
  } catch (err) {
    logger.error('bulkImportMembers failed: %s', err.message);
    res.status(500).json({ status: 'error', message: 'Import failed. Please try again.' });
  }
};

// For tests only
module.exports._test = { parseDate };
