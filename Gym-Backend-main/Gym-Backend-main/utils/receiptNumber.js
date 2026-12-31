// Per-payment receipt numbers. Each confirmed membership payment gets its own number
// (RCP- + 8 digits, starting at RCP-10000001) from one atomic counter, saved on that
// membershipHistory entry. Eight digits keep the RCP-XXXXXXXX shape the staff verify box
// accepts; old receipts (RCP- + last 8 of the member id, hex) still resolve by member.
const mongoose = require('mongoose');

const BASE = 10000000;
const NEW_FORMAT = /^RCP-\d{8}$/;

const nextReceiptNo = async () => {
  const Counter = require('../models/Counter');
  const c = await Counter.findOneAndUpdate(
    { _id: 'receipt' },
    { $inc: { seq: 1 } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).lean();
  return `RCP-${BASE + c.seq}`;
};

/**
 * The receipt number of one confirmed history entry, giving it one now if it has none.
 * Safe under races: only the first writer's number is kept (a lost number is just skipped).
 * Returns null when the entry can't be numbered (unpaid, or no _id).
 */
const ensureReceiptNo = async (userId, entry) => {
  if (!entry || entry.paymentStatus !== 'confirmed') return null;
  if (entry.receiptNo) return entry.receiptNo;
  if (!entry._id || !mongoose.Types.ObjectId.isValid(String(userId))) return null;
  const User = require('../models/User');
  const no = await nextReceiptNo();
  const res = await User.updateOne(
    { _id: userId, membershipHistory: { $elemMatch: { _id: entry._id, receiptNo: { $in: [null, ''] } } } },
    { $set: { 'membershipHistory.$.receiptNo': no } }
  );
  if (res.modifiedCount === 1) {
    entry.receiptNo = no;
    return no;
  }
  // Someone numbered it first: use theirs
  const fresh = await User.findOne({ _id: userId, 'membershipHistory._id': entry._id }, { 'membershipHistory.$': 1 }).lean();
  const got = fresh?.membershipHistory?.[0]?.receiptNo || null;
  if (got) entry.receiptNo = got;
  return got;
};

/** Find the member + entry for a per-payment receipt number (RCP-1xxxxxxx). */
const findByReceiptNo = async (receiptNo, { lean = true } = {}) => {
  const no = String(receiptNo || '').toUpperCase();
  if (!NEW_FORMAT.test(no)) return null;
  const User = require('../models/User');
  const q = User.findOne({ isDeleted: { $ne: true }, 'membershipHistory.receiptNo': no });
  const user = lean ? await q.lean() : await q;
  if (!user) return null;
  const entry = (user.membershipHistory || []).find((h) => h.receiptNo === no) || null;
  return entry ? { user, entry } : null;
};

module.exports = { nextReceiptNo, ensureReceiptNo, findByReceiptNo, isNewReceiptNo: (n) => NEW_FORMAT.test(String(n || '').toUpperCase()) };
