const express = require('express');
const router = express.Router();
const { protect, ownerOnly } = require('../middleware/auth');
const whatsapp = require('../services/whatsappService');

/** Owner: is WhatsApp set up, which mode, what went wrong, and the templates to create */
router.get('/status', protect, ownerOnly, async function whatsappStatus(req, res) {
  res.json({ status: 'success', data: await whatsapp.getStatus() });
});

/** Owner: send one test message to a number they choose */
router.post('/test', protect, ownerOnly, async function whatsappTest(req, res) {
  const phone = String((req.body && req.body.phone) || '').trim();
  if (!phone) return res.status(400).json({ status: 'error', message: 'Enter the phone number to send the test to.' });

  const result = await whatsapp.sendTestMessage(phone);
  if (result.skipped) {
    const message = result.reason === 'missing_config'
      ? 'WhatsApp isn’t set up on this server yet. Add the access token and phone number ID first.'
      : 'That doesn’t look like a phone number. Use 10 digits, or the full number starting with +.';
    return res.status(400).json({ status: 'error', reason: result.reason, message });
  }
  if (!result.ok) return res.status(502).json({ status: 'error', reason: result.reason, message: result.message });
  res.json({ status: 'success', message: 'Meta accepted the test. It should arrive on that phone within a minute.' });
});

/** Meta: webhook setup check */
router.get('/webhook', function whatsappWebhookVerify(req, res) {
  const challenge = whatsapp.verifyWebhook(req.query);
  if (challenge === null) return res.status(403).json({ status: 'error' });
  res.set('Content-Type', 'text/plain');
  res.status(200).send(challenge);
});

/** Meta: delivery reports. Signed with the app secret; anything else is refused. */
router.post('/webhook', function whatsappWebhook(req, res) {
  if (!whatsapp.signatureValid(req.rawBody, req.headers['x-hub-signature-256'])) {
    return res.status(401).json({ status: 'error' });
  }
  whatsapp.handleWebhook(req.body);
  res.status(200).json({ status: 'success' });
});

module.exports = router;
