const express = require('express');
const router = express.Router();
require('../middleware/validId').guardIds(router);
const receiptController = require('../controllers/receiptController');
const { protect, requireAccess, requireAccessIfStaff } = require('../middleware/auth');
const receiptAccess = requireAccessIfStaff({ sections: ['members', 'renewals', 'store', 'revenue', 'reports', 'verify-receipt'] });

// Admin auth when the staff session is present (Bearer header, or the login cookie after a
// page reload); otherwise fall through so the controller can accept a signed receipt token
// (?token=) from emailed links. A signed link always takes the signed-token path.
const optionalAdmin = (req, res, next) => {
  const bearer = (req.headers.authorization || '').startsWith('Bearer ');
  const cookie = Boolean(req.cookies && req.cookies.token) && !req.query.token;
  return bearer || cookie ? protect(req, res, next) : next();
};

router.get('/health', receiptController.checkHealth);
router.get('/download/:userId', optionalAdmin, receiptAccess, receiptController.downloadReceipt);
router.get('/preview/:userId', optionalAdmin, receiptAccess, receiptController.previewReceipt);
router.get('/verify', protect, requireAccess({ section: 'verify-receipt' }), receiptController.verifyReceipt);
// The public verify page lives at /verify/:ref only (server.js: throttled, needs the check code)

// Note: The members/download-pdf endpoint conceptually belongs here or in membersRoutes.
// For now, it stays closely associated with receipts.
router.get('/members/download-pdf', protect, requireAccess({ action: 'exportMembersPdf' }), receiptController.downloadAllMembersPdf);

module.exports = router;
