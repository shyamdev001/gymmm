const crypto = require('crypto');

/**
 * Receipt numbers are RCP- + the last 8 hex characters of the member's id. They are printed and
 * easy to guess, so the PUBLIC verify page also needs a check code: 8 characters of an HMAC of the
 * member id made with the server's JWT_SECRET. Without it the page cannot be used to walk through
 * receipt numbers and read members' names and plans.
 */
const receiptNumberOf = (id) => `RCP-${String(id).slice(-8).toUpperCase()}`;

const checkCodeOf = (id) => crypto
  .createHmac('sha256', String(process.env.JWT_SECRET || ''))
  .update(`receipt-verify:${String(id)}`)
  .digest('hex')
  .slice(0, 8)
  .toUpperCase();

/** What the public verify link carries: RCP-XXXXXXXX-CCCCCCCC */
const verifyRefOf = (id) => `${receiptNumberOf(id)}-${checkCodeOf(id)}`;

/** Full public address of the verify page (served by this backend, outside /api). */
const verifyUrlOf = (id) => {
  const { baseUrl } = require('../config/urls');
  return `${baseUrl}/verify/${verifyRefOf(id)}`;
};

const codeMatches = (id, code) => {
  const want = Buffer.from(checkCodeOf(id));
  const got = Buffer.from(String(code || '').toUpperCase());
  return got.length === want.length && crypto.timingSafeEqual(got, want);
};

// Per-payment receipt numbers (RCP-1xxxxxxx, utils/receiptNumber.js) get their own check code,
// keyed on the number itself so one payment's link never verifies another.
const checkCodeOfReceiptNo = (no) => checkCodeOf(`no:${String(no).toUpperCase()}`);
const verifyRefOfReceiptNo = (no) => `${String(no).toUpperCase()}-${checkCodeOfReceiptNo(no)}`;
const verifyUrlOfReceiptNo = (no) => {
  const { baseUrl } = require('../config/urls');
  return `${baseUrl}/verify/${verifyRefOfReceiptNo(no)}`;
};
const codeMatchesReceiptNo = (no, code) => codeMatches(`no:${String(no).toUpperCase()}`, code);

module.exports = {
  receiptNumberOf, checkCodeOf, verifyRefOf, verifyUrlOf, codeMatches,
  checkCodeOfReceiptNo, verifyRefOfReceiptNo, verifyUrlOfReceiptNo, codeMatchesReceiptNo
};
