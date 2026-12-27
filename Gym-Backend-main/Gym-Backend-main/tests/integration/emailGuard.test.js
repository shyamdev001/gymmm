// Members imported with only a phone get a placeholder address (walkin.<phone>@noemail.local).
// Nothing may be mailed there: it bounces and hurts the gym's sender reputation.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sendEmail, hasRealEmail } = require('../../services/emailService');

test('placeholder addresses are not real emails', () => {
  assert.equal(hasRealEmail('walkin.9800000001@noemail.local'), false);
  assert.equal(hasRealEmail(''), false);
  assert.equal(hasRealEmail(undefined), false);
  assert.equal(hasRealEmail('asha@example.com'), true);
});

test('sending to a placeholder fails before any mail server is contacted', async () => {
  await assert.rejects(() => sendEmail({ email: 'walkin.9800000001@noemail.local', subject: 'x', html: 'x' }), /no email address/i);
});
