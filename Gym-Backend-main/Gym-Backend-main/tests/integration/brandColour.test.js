const { describe, test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startDb, stopDb, clearDb } = require('./setup');

const AMBER = /#(f59e0b|fbbf24|eab308|facc15)|rgba\((251, ?191|234, ?179)/i;
let brandColours, contrast, getBranding, fillBrandTokens, email, Settings, clearSettingsCache;
before(async () => {
  await startDb();
  ({ brandColours, contrast } = require('../../utils/brandColour'));
  ({ getBranding, fillBrandTokens } = require('../../utils/branding'));
  email = require('../../services/emailService');
  Settings = require('../../models/Settings');
  ({ clearSettingsCache } = require('../../utils/formatters'));
});
after(stopDb);
beforeEach(async () => { await clearDb(); clearSettingsCache(); });

describe('the gym colour on white paper (emails, receipts, PDFs)', () => {
  test('a deep colour is used as is, with light text on its buttons', () => {
    const c = brandColours('#2f5b50');
    assert.equal(c.fill, '#2f5b50');
    assert.equal(c.ink, '#2f5b50');
    assert.equal(c.onFill, '#ffffff');
  });

  test('a bright colour keeps its buttons, but text in it is darkened until it reads on white', () => {
    const c = brandColours('#f59e0b');
    assert.equal(c.fill, '#f59e0b');
    assert.ok(contrast(c.onFill, c.fill) >= 4.5, 'button text reads');
    assert.ok(contrast(c.ink, '#ffffff') >= 4.5, `ink ${c.ink} reads on white`);
    assert.notEqual(c.ink, '#f59e0b');
  });

  test('every colour gives readable text, and a bad value falls back to the standard green', () => {
    for (const hex of ['#ffffff', '#000000', '#ffff00', '#00ffff', '#808080', '#1f3a5f']) {
      const c = brandColours(hex);
      assert.ok(contrast(c.onFill, c.fill) >= 4.5, hex);
      assert.ok(contrast(c.ink, '#ffffff') >= 4.5, hex);
    }
    assert.equal(brandColours('not a colour').fill, '#265caa');
    assert.equal(brandColours(undefined).fill, '#265caa');
  });

  test('the light wash for panels is pale enough for dark text', () => {
    const c = brandColours('#8b2e2e');
    assert.ok(contrast('#0f172a', c.wash) >= 12, c.wash);
  });
});

describe('emails print the gym’s own colour', () => {
  test('branding carries the saved colour, and the tokens fill it in', async () => {
    await Settings.create({ gymInfo: { name: 'Ironside Strength', theme: { primaryHex: '#1f3a5f' } } });
    const brand = await getBranding();
    assert.equal(brand.colours.fill, '#1f3a5f');
    assert.equal(fillBrandTokens('a {{BRAND_FILL}} b {{BRAND_INK}} c {{BRAND_ON_FILL}} d {{BRAND_WASH}}', brand),
      `a #1f3a5f b #1f3a5f c #ffffff d ${brand.colours.wash}`);
  });

  test('no email template prints amber any more', async () => {
    const brand = await getBranding();
    const user = { name: 'Asha Rao', email: 'asha@example.test', plan: '3months', phone: '9800000000', startDate: new Date(), endDate: new Date(), membershipHistory: [] };
    const sale = { items: [{ name: 'Shaker', quantity: 1, price: 300 }], totalAmount: 300, paidAmount: 100, balanceAmount: 200, receiptNumber: 'S-1', createdAt: new Date() };
    const pieces = [
      email.createRegistrationEmail(user), email.createPaymentConfirmationEmail(user, 'https://example.test/r'),
      email.createPasswordResetOTPEmail('123456'), email.createContactAdminEmail({ name: 'A', email: 'a@example.test', phone: '1', message: 'hi' }),
      email.createContactUserEmail('A'), email.createStoreBalanceEmail(sale, 'A'), email.createStorePurchaseSuccessEmail(sale, 'A'),
      email.createPasswordResetEmail('https://example.test/reset'),
    ];
    for (const p of pieces) {
      const html = fillBrandTokens(typeof p === 'string' ? p : (p.html || p.customEmail || ''), brand);
      assert.ok(!AMBER.test(html), html.match(AMBER)?.[0]);
      assert.ok(!/Fitness & Wellness/.test(html), 'no invented tagline');
    }
  });
});

describe('PDFs print the gym’s own colour', () => {
  test('the receipt and a diet plan build in a saved navy (written out when PDF_OUT is set, to look at)', async () => {
    const { makeUser } = require('./setup');
    const { generateReceiptForDownload } = require('../../services/pdfService');
    const { generatePlanPDF } = require('../../services/planPdfService');
    await Settings.create({ gymInfo: { name: 'Ironside Strength', theme: { primaryHex: '#1f3a5f' } } });
    clearSettingsCache();
    // A receipt needs a confirmed payment (no payment: refused with NO_PAYMENT)
    const user = await makeUser({ membershipHistory: [{ type: 'join', date: new Date(), duration: '1', amount: 1500, paymentMode: 'cash', plan: '1month', paymentStatus: 'confirmed', paidAt: new Date() }] });
    const receipt = await generateReceiptForDownload(user.toObject());
    const plan = await generatePlanPDF({ type: 'diet', name: 'Lean and steady', goal: 'Fat loss', summary: 'High protein',
      sections: [{ title: 'Breakfast', time: '8:00 am', items: ['2 besan chilla', 'Curd'] }] }, user.toObject());
    assert.ok(Buffer.isBuffer(receipt) && receipt.length > 2000);
    assert.ok(Buffer.isBuffer(plan) && plan.length > 1000);
    if (process.env.PDF_OUT) {
      require('fs').writeFileSync(require('path').join(process.env.PDF_OUT, 'receipt.pdf'), receipt);
      require('fs').writeFileSync(require('path').join(process.env.PDF_OUT, 'plan.pdf'), plan);
    }
  });
});

describe('nothing a member sees is left in someone else’s colour', () => {
  test('renewal buttons and the receipt check page use the gym colour, and no invented tagline', () => {
    const fs = require('fs');
    const path = require('path');
    const read = (f) => fs.readFileSync(path.join(__dirname, '../../', f), 'utf8');
    for (const f of ['controllers/userController.js', 'services/subscriptionService.js', 'controllers/receiptController.js']) {
      const src = read(f);
      assert.ok(!/#4f46e5|#7c3aed|#1e1b4b|linear-gradient\(135deg, #ff9800/i.test(src), `${f}: ${src.match(/#4f46e5|#7c3aed|#1e1b4b|linear-gradient\(135deg, #ff9800/i)?.[0]}`);
      assert.ok(!/Fitness (&amp;|&) Wellness/.test(src), `${f}: invented tagline`);
    }
  });

  test('every token in the email templates is filled', async () => {
    const brand = await getBranding();
    const html = fillBrandTokens(email.createPasswordResetEmail('https://example.test/r') + email.createPasswordResetOTPEmail('1'), brand);
    assert.ok(!/\{\{/.test(html));
  });
});
