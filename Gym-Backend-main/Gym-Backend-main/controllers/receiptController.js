const { getBranding } = require('../utils/branding');
// Loaded on first use: pdfkit + fonts add ~0.8s to every serverless cold start
const generateReceiptForDownload = (...args) => require('../services/pdfService').generateReceiptForDownload(...args);
const generateAllMembersPDF = (...args) => require('../services/pdfService').generateAllMembersPDF(...args);
const User = require('../models/User');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const logger = require('../utils/logger');
const { frontendUrl } = require('../config/urls');
const { latestPaidEntry, paidOn } = require('../utils/membershipState');
const { codeMatches, codeMatchesReceiptNo, verifyUrlOf, verifyUrlOfReceiptNo } = require('../utils/receiptCode');
const { ensureReceiptNo, findByReceiptNo, isNewReceiptNo } = require('../utils/receiptNumber');

const NO_PAYMENT_MESSAGE = 'No payment recorded yet. A receipt can be made once a payment is confirmed.';

/** No confirmed payment: 400 with a plain message (an HTML page when opened from a link) */
const sendNoPayment = (req, res) => {
  const wantsHtml = !req.user && /text\/html/.test(String(req.headers?.accept || ''));
  if (wantsHtml) {
    return res.status(400).send(`<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>No receipt yet</title></head><body style="font-family:sans-serif;padding:32px;text-align:center"><h2>No receipt yet</h2><p>${NO_PAYMENT_MESSAGE}</p></body></html>`);
  }
  return res.status(400).json({ status: 'error', code: 'NO_PAYMENT', message: NO_PAYMENT_MESSAGE });
};

/**
 * Receipt numbers are RCP- + the last 8 hex chars of the member's ObjectId.
 * `_id: { $regex }` never matches: _id is a BSON ObjectId, not a string. Compare the
 * stringified id's tail with $expr instead. (This scans the members collection, as any
 * suffix lookup on an ObjectId must; fine at a single gym's member count.)
 */
const findUserByReceiptSuffix = (suffix, { lean = false } = {}) => {
  const tail = String(suffix).toLowerCase();
  if (!/^[0-9a-f]{8}$/.test(tail)) return Promise.resolve(null); // ids are hex: can't match
  const q = User.findOne({
    isDeleted: { $ne: true },
    $expr: { $eq: [{ $substrCP: [{ $toString: '$_id' }, 16, 8] }, tail] }
  });
  return lean ? q.lean() : q;
};

exports.checkHealth = (req, res) => {
  res.json({
    status: 'success',
    message: 'Receipt service is running',
    timestamp: new Date().toISOString()
  });
};

exports.downloadReceipt = async (req, res) => {
  try {
    let { userId } = req.params;
    userId = userId ? userId.trim() : userId;
    logger.info('Receipt download requested for user ID: %s', userId);

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({
        status: 'error',
        message: 'Invalid user ID format',
        userId: userId
      });
    }

    // Validate authentication: Allow if admin (req.user) OR valid signed token provided
    const token = req.query.token;
    let isAuthorized = !!req.user;

    if (!isAuthorized && token) {
      try {
        const secret = process.env.RECEIPT_SIGNING_SECRET || process.env.JWT_SECRET;
        const decoded = jwt.verify(token, secret);
        if (decoded && (decoded.userId === userId || decoded.id === userId) && decoded.typ === 'receipt') {
          isAuthorized = true;
        }
      } catch (tokenErr) {
        logger.warn('Invalid receipt token attempt for userId: %s', userId);
      }
    }

    if (!isAuthorized) {
      return res.status(401).json({
        status: 'error',
        message: 'Unauthorized. An authenticated admin session or signed receipt token is required.'
      });
    }

    const user = await User.findById(userId).lean();
    if (!user) {
      return res.status(404).json({
        status: 'error',
        message: 'User not found',
        userId: userId
      });
    }

    const pdfBuffer = await Promise.race([
      generateReceiptForDownload(user),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('PDF generation timeout')), 30000)
      )
    ]);

    if (!pdfBuffer || pdfBuffer.length === 0) {
      throw new Error('Generated PDF is empty');
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="receipt-${user._id}.pdf"; filename*=UTF-8''receipt-${user._id}.pdf`);
    res.setHeader('Content-Length', pdfBuffer.length);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Transfer-Encoding', 'binary');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');

    res.send(pdfBuffer);
  } catch (error) {
    if (error && error.code === 'NO_PAYMENT') return sendNoPayment(req, res);
    logger.error('Error serving receipt: %s', error.message);
    res.status(500).json({
      status: 'error',
      message: 'Failed to generate receipt',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

exports.previewReceipt = async (req, res) => {
  try {
    const { userId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({
        status: 'error',
        message: 'Invalid user ID format'
      });
    }

    const token = req.query.token;
    let isAuthorized = !!req.user;

    if (!isAuthorized && token) {
      try {
        const secret = process.env.RECEIPT_SIGNING_SECRET || process.env.JWT_SECRET;
        const decoded = jwt.verify(token, secret);
        if (decoded && (decoded.userId === userId || decoded.id === userId) && decoded.typ === 'receipt') {
          isAuthorized = true;
        }
      } catch (tokenErr) {
        logger.warn('Invalid receipt preview token attempt for userId: %s', userId);
      }
    }

    if (!isAuthorized) {
      return res.status(401).json({
        status: 'error',
        message: 'Unauthorized. An authenticated admin session or signed receipt token is required.'
      });
    }

    const user = await User.findById(userId).lean();

    if (!user) {
      return res.status(404).json({
        status: 'error',
        message: 'User not found'
      });
    }

    const pdfBuffer = await Promise.race([
      generateReceiptForDownload(user),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('PDF generation timeout')), 30000)
      )
    ]);

    if (!pdfBuffer || pdfBuffer.length === 0) {
      throw new Error('Generated PDF is empty');
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="receipt-${user._id}.pdf"`);
    res.setHeader('Content-Length', pdfBuffer.length);
    res.setHeader('Cache-Control', 'no-cache');

    res.send(pdfBuffer);
  } catch (error) {
    if (error && error.code === 'NO_PAYMENT') return sendNoPayment(req, res);
    logger.error('Error serving receipt preview: %s', error.message);
    res.status(500).json({
      status: 'error',
      message: 'Failed to generate receipt preview',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

exports.downloadAllMembersPdf = async (req, res) => {
  try {
    // Only the columns generateAllMembersPDF prints/aggregates — not the history arrays
    const users = await User.find({ isDeleted: { $ne: true } })
      .select('_id name email phone plan startDate endDate paymentMethod paymentStatus createdAt')
      .sort({ createdAt: -1 })
      .lean();

    if (!users || users.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: 'No members found'
      });
    }

    const pdfBuffer = await generateAllMembersPDF(users);
    const timestamp = new Date().toISOString().split('T')[0];
    const filename = `all-members-report-${timestamp}.pdf`;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', pdfBuffer.length);

    res.send(pdfBuffer);
  } catch (error) {
    logger.error('Error generating all members PDF: %s', error.message);
    res.status(500).json({
      status: 'error',
      message: 'Failed to generate members report',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};



exports.verifyReceipt = async (req, res) => {
  try {
    const { receiptNumber, userId } = req.query;

    // Plain strings only (?receiptNumber[]=a used to crash .match: 500)
    if ((receiptNumber !== undefined && typeof receiptNumber !== 'string') || (userId !== undefined && typeof userId !== 'string')) {
      return res.status(400).json({ status: 'error', message: 'Please provide either receiptNumber or userId' });
    }
    if (!receiptNumber && !userId) {
      return res.status(400).json({
        status: 'error',
        message: 'Please provide either receiptNumber or userId'
      });
    }

    let user = null;
    let payment = null; // the one payment a per-payment receipt number names
    if (receiptNumber) {
      const receiptMatch = receiptNumber.trim().match(/^RCP-([A-Z0-9]{8})$/i);
      if (!receiptMatch) {
        return res.status(400).json({
          status: 'error',
          message: 'Invalid receipt number format. Must be RCP-XXXXXXXX'
        });
      }
      // Per-payment number (RCP-1xxxxxxx) first; else the old per-member number
      const byNo = isNewReceiptNo(`RCP-${receiptMatch[1]}`) ? await findByReceiptNo(`RCP-${receiptMatch[1]}`, { lean: false }) : null;
      if (byNo) {
        user = byNo.user;
        payment = byNo.entry;
      } else {
        const receiptSuffix = receiptMatch[1].toLowerCase();
        user = await findUserByReceiptSuffix(receiptSuffix);
      }
    } else if (userId) {
      if (!mongoose.Types.ObjectId.isValid(userId)) {
        return res.status(400).json({
          status: 'error',
          message: 'Invalid user ID format'
        });
      }
      user = await User.findOne({ _id: userId, isDeleted: { $ne: true } });
    }

    if (!user) {
      return res.status(404).json({
        status: 'error',
        message: 'Receipt not found or user does not exist'
      });
    }

    // A per-payment number is authentic when THAT payment is confirmed; the old member number
    // shows the latest paid payment and is authentic while the member's status is confirmed
    const latestPayment = payment || latestPaidEntry(user.membershipHistory);
    const isPaid = payment ? payment.paymentStatus === 'confirmed' : user.paymentStatus === 'confirmed';

    let generatedReceiptNumber = `RCP-${user._id.toString().slice(-8).toUpperCase()}`;
    if (latestPayment && latestPayment.paymentStatus === 'confirmed') {
      try { generatedReceiptNumber = (await ensureReceiptNo(user._id, latestPayment)) || generatedReceiptNumber; } catch (_) { /* keep the member number */ }
    }
    const memberId = `MEM-${user._id.toString().slice(-8).toUpperCase()}`;
    let paymentDate = latestPayment ? paidOn(latestPayment) : new Date(user.startDate || Date.now());

    res.json({
      status: 'success',
      data: {
        receipt: {
          receiptNumber: generatedReceiptNumber,
          memberId: memberId,
          paymentDate: paymentDate.toISOString(),
          amount: latestPayment?.amount || 0,
          paymentMode: latestPayment?.paymentMode || user.paymentMethod,
          transactionId: latestPayment?.transactionId || null,
          isAuthentic: isPaid,
          // The public check link (with its check code) staff can share with the member
          verifyUrl: isNewReceiptNo(generatedReceiptNumber) ? verifyUrlOfReceiptNo(generatedReceiptNumber) : verifyUrlOf(user._id),
          plan: latestPayment?.plan || user.plan
        },
        customer: {
          _id: user._id,
          name: user.name,
          email: user.email,
          phone: user.phone,
          gender: user.gender,
          dob: user.dob,
          photo: user.photo
        },
        subscription: {
          plan: user.plan,
          startDate: user.startDate,
          endDate: user.endDate,
          paymentMethod: user.paymentMethod,
          paymentStatus: user.paymentStatus,
          subscriptionStatus: user.subscriptionStatus,
          originalJoinDate: user.originalJoinDate
        },
        verification: {
          isValid: isPaid,
          receiptMatchesCustomer: true,
          receiptMatchesSubscription: true,
          verifiedAt: new Date().toISOString(),
          verdict: isPaid ? 'authentic' : 'unpaid'
        }
      }
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: 'Failed to verify receipt',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

exports.verifyReceiptHtml = async (req, res) => {
  try {
    const brand = await getBranding();
    const esc = (v) => String(v || '').replace(/[<>&"']/g, '');
    const gymName = esc(brand.name);
    const gymUpper = esc(brand.shortName);
    const rawReceiptNumber = String(req.params.receiptNumber || '');
    // RCP-XXXXXXXX-CCCCCCCC: receipt number + check code (utils/receiptCode.js)
    const full = rawReceiptNumber.match(/^(RCP-([0-9A-F]{8}))-([0-9A-F]{8})$/i);
    const legacy = !full && /^RCP-[A-Z0-9]{8}$/i.test(rawReceiptNumber);

    if (legacy) {
      // Old link without a check code: it could be used to look up anyone's receipt
      return res.status(410).send(`
        <!DOCTYPE html>
        <html lang="en">
        <head>
          <meta charset="UTF-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Receipt link out of date - ${gymName}</title>
          <style>
            body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; background: ${brand.colours.ink}; margin: 0; padding: 20px; min-height: 100vh; display: flex; align-items: center; justify-content: center; }
            .card { background: white; border-radius: 16px; padding: 36px; text-align: center; max-width: 440px; box-shadow: 0 20px 40px rgba(0,0,0,0.2); }
            .status { background: #f59e0b; color: white; padding: 12px 24px; border-radius: 50px; font-weight: bold; margin: 16px 0; display: inline-block; }
          </style>
        </head>
        <body>
          <div class="card">
            <h2>${gymUpper}</h2>
            <div class="status">LINK OUT OF DATE</div>
            <p>This receipt link is out of date. Please ask the gym to check the receipt or give you a new one.</p>
          </div>
        </body>
        </html>
      `);
    }

    const match = full;
    if (!match) {
      return res.status(400).send(`
        <!DOCTYPE html>
        <html lang="en">
        <head>
          <meta charset="UTF-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Receipt Verification - Invalid Format</title>
          <style>
            body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; background: ${brand.colours.ink}; margin: 0; padding: 20px; min-height: 100vh; display: flex; align-items: center; justify-content: center; }
            .card { background: white; border-radius: 16px; padding: 36px; text-align: center; max-width: 440px; box-shadow: 0 20px 40px rgba(0,0,0,0.2); }
            .status { background: #ef4444; color: white; padding: 12px 24px; border-radius: 50px; font-weight: bold; margin: 16px 0; display: inline-block; }
          </style>
        </head>
        <body>
          <div class="card">
            <h2>${gymUpper}</h2>
            <div class="status">INVALID RECEIPT FORMAT</div>
            <p>The receipt number format provided is invalid.</p>
          </div>
        </body>
        </html>
      `);
    }

    const cleanReceiptNumber = match[1].toUpperCase();
    const receiptSuffix = match[2].toLowerCase();

    // Per-payment number (RCP-1xxxxxxx) with its own check code first, else the old
    // per-member number. A wrong check code looks exactly like an unknown receipt.
    let user = null;
    let payment = null;
    if (isNewReceiptNo(cleanReceiptNumber) && codeMatchesReceiptNo(cleanReceiptNumber, match[3])) {
      const byNo = await findByReceiptNo(cleanReceiptNumber);
      if (byNo) { user = byNo.user; payment = byNo.entry; }
    }
    if (!user) {
      const found = await findUserByReceiptSuffix(receiptSuffix, { lean: true });
      user = found && codeMatches(found._id, match[3]) ? found : null;
    }

    if (!user) {
      return res.status(404).send(`
        <!DOCTYPE html>
        <html lang="en">
        <head>
          <meta charset="UTF-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Receipt Not Found - ${gymName}</title>
          <style>
            body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; background: ${brand.colours.ink}; margin: 0; padding: 20px; min-height: 100vh; display: flex; align-items: center; justify-content: center; }
            .card { background: white; border-radius: 16px; padding: 36px; text-align: center; max-width: 440px; box-shadow: 0 20px 40px rgba(0,0,0,0.2); }
            .status { background: #f59e0b; color: white; padding: 12px 24px; border-radius: 50px; font-weight: bold; margin: 16px 0; display: inline-block; }
          </style>
        </head>
        <body>
          <div class="card">
            <h2>${gymUpper}</h2>
            <div class="status">RECEIPT NOT FOUND</div>
            <p>No record found matching receipt <strong>${cleanReceiptNumber}</strong>.</p>
          </div>
        </body>
        </html>
      `);
    }

    const isPaid = payment ? payment.paymentStatus === 'confirmed' : user.paymentStatus === 'confirmed';
    const memberName = (user.name || 'Member').replace(/[<>&"']/g, '');
    const shownPlan = (payment && payment.plan) || user.plan;
    const planName = (require('../utils/formatters').getPlanDisplayName(shownPlan) || shownPlan || 'Standard').replace(/[<>&"']/g, '');
    // A per-payment receipt also shows that payment's amount and day
    const paymentRows = payment
      ? `<div class="info-row"><strong>Amount:</strong> Rs. ${Number(payment.amount || 0).toLocaleString('en-IN')}</div>
            <div class="info-row"><strong>Paid on:</strong> ${new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }).format(paidOn(payment))}</div>`
      : '';

    if (!isPaid) {
      return res.status(200).send(`
        <!DOCTYPE html>
        <html lang="en">
        <head>
          <meta charset="UTF-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Receipt Unpaid - ${gymName}</title>
          <style>
            body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; background: ${brand.colours.ink}; margin: 0; padding: 20px; min-height: 100vh; display: flex; align-items: center; justify-content: center; }
            .card { background: white; border-radius: 16px; padding: 36px; text-align: center; max-width: 440px; box-shadow: 0 20px 40px rgba(0,0,0,0.2); }
            .status { background: #ef4444; color: white; padding: 12px 24px; border-radius: 50px; font-weight: bold; margin: 16px 0; display: inline-block; }
          </style>
        </head>
        <body>
          <div class="card">
            <h2>${gymUpper}</h2>
            <div class="status">UNPAID / UNCONFIRMED</div>
            <p>Receipt <strong>${cleanReceiptNumber}</strong> for <strong>${memberName}</strong> is not paid or awaiting confirmation.</p>
          </div>
        </body>
        </html>
      `);
    }

    const html = `
      <!DOCTYPE html>
      <html lang="en">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Receipt Verification - ${gymName}</title>
        <style>
          body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; background: ${brand.colours.ink}; margin: 0; padding: 20px; min-height: 100vh; display: flex; align-items: center; justify-content: center; }
          .verification-card { background: white; border-radius: 16px; padding: 36px; box-shadow: 0 20px 40px rgba(0,0,0,0.15); text-align: center; max-width: 480px; width: 100%; }
          .logo { font-size: 2rem; font-weight: 800; color: #1f2937; margin-bottom: 4px; letter-spacing: 1px; }
          .tagline { color: #6b7280; font-size: 0.9rem; margin-bottom: 24px; }
          .status { background: #10b981; color: white; padding: 12px 28px; border-radius: 50px; font-size: 1.1rem; font-weight: 700; margin: 16px 0; display: inline-block; }
          .receipt-info { background: #f8fafc; border: 1px solid #e2e8f0; padding: 20px; border-radius: 12px; margin: 20px 0; text-align: left; }
          .receipt-number { font-family: 'Courier New', monospace; font-size: 1rem; color: #0f172a; font-weight: 700; margin-bottom: 8px; }
          .info-row { font-size: 0.95rem; color: #334155; margin: 6px 0; }
          .footer { margin-top: 24px; color: #64748b; font-size: 0.85rem; }
          .icon { font-size: 2.5rem; margin-bottom: 12px; }
        </style>
      </head>
      <body>
        <div class="verification-card">
          <div class="logo">${gymUpper}</div>
          <div class="tagline">${esc(brand.tagline)}</div>
          <div class="icon">✅</div>
          <div class="status">AUTHENTIC RECEIPT</div>
          <div class="receipt-info">
            <div class="receipt-number">Receipt #: ${cleanReceiptNumber}</div>
            <div class="info-row"><strong>Member:</strong> ${memberName}</div>
            <div class="info-row"><strong>Plan:</strong> ${planName}</div>
            ${paymentRows}
            <div class="info-row"><strong>Status:</strong> ${user.subscriptionStatus === 'active' ? 'Active' : 'Confirmed'}</div>
          </div>
          <div class="footer">
            <p>Official verified digital receipt issued by ${gymName}.</p>
          </div>
        </div>
      </body>
      </html>
    `;
    res.send(html);
  } catch (error) {
    res.status(500).send('Error verifying receipt');
  }
};
