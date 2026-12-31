const express = require('express');
const { requireFeature } = require('../utils/features');
const { joinFormLimiter } = require('../middleware/rateLimiter');
const router = express.Router();
require('../middleware/validId').guardIds(router);
const userController = require('../controllers/userController');
const { protect, ownerOnly, requireAccess, hideRevenueForStaff, guardMembershipEdits } = require('../middleware/auth');
const { upload, handleUploadError } = require('../middleware/upload');
const { uploadToCloudinary } = require('../services/cloudinaryService');
const { cacheResponse } = require('../middleware/cache');
const User = require('../models/User');

// Public routes
router.post('/register', joinFormLimiter, requireFeature('onlineJoin'), upload.single('photo'), handleUploadError, userController.register);

// Renewal routes (public)
router.get('/verify-renewal-token/:token', requireFeature('memberRenewal'), userController.verifyRenewalToken);
router.post('/renew-membership/:token', requireFeature('memberRenewal'), userController.renewMembership);

// Protected routes - require authentication (all routes below require admin authentication)
router.use(protect);

// Admin only routes - Cache dashboard read metrics for 30s to reduce DB load
router.get('/dashboard-summary', requireAccess({ section: 'dashboard' }), hideRevenueForStaff, cacheResponse(30), userController.getDashboardSummary);
router.get('/stats', requireAccess({ section: 'dashboard' }), cacheResponse(30), userController.getDashboardStats);
router.get('/', requireAccess({ sections: ['members', 'dashboard', 'attendance', 'renewals', 'follow-ups', 'pt', 'plans'] }), userController.getAllUsers);
router.patch('/approve/:userId', requireAccess({ sections: ['members', 'renewals'] }), userController.approvePayment);
// Reception gives a member a one-time app PIN (shown once; the member then picks their own)
router.post('/:id/member-pin', requireAccess({ section: 'members' }), require('../controllers/memberAuthController').issueMemberPin);
router.patch('/:id/trainer', requireAccess({ sections: ['members', 'pt'] }), userController.assignTrainer);
router.patch('/:id', requireAccess({ section: 'members' }), guardMembershipEdits, userController.updateUser);
router.delete('/:id', requireAccess({ action: 'deleteMembers' }), userController.deleteUser);
router.get('/:id/passkey', requireAccess({ section: 'members' }), require('../controllers/webauthnController').getMemberPasskey);
router.delete('/:id/passkey', ownerOnly, require('../controllers/webauthnController').resetMemberPasskey);
router.post('/notify-expired/:userId', requireAccess({ sections: ['members', 'renewals', 'follow-ups'] }), userController.notifyExpiredMember);
router.post('/notify-expiring/:userId', requireAccess({ sections: ['members', 'renewals', 'follow-ups'] }), userController.notifyExpiringMember);
router.patch('/reject-renewal/:userId', requireAccess({ section: 'renewals' }), userController.rejectRenewal);
router.post('/admin-renew/:userId', requireAccess({ sections: ['renewals', 'members'] }), userController.adminRenewMembership);
router.post('/bulk-import', requireAccess({ action: 'importMembers' }), require('../controllers/importController').bulkImportMembers);
router.post('/admin-create', requireAccess({ section: 'members' }), upload.single('photo'), handleUploadError, userController.adminCreateMember);

// Add membership history
// Writes a payment and can move plan and end date: owner only ("view revenue" is for looking)
router.post('/:userId/membership-history', ownerOnly, userController.addMembershipHistory);

// Cache management for membership history
const { clearMembershipHistoryCache, getMembershipHistoryCache, setMembershipHistoryCache } = require('../utils/cacheManager');
const CACHE_DURATION = 5 * 60 * 1000; // 5 minutes

// Expose on userController for convenience
userController.clearMembershipHistoryCache = clearMembershipHistoryCache;

// Get all membership history entries (including deleted users) for revenue calculations
// IMPORTANT: This route must come before /:userId/membership-history to avoid route conflicts
router.get('/membership-history/all', requireAccess({ sections: ['revenue', 'reports', 'expenses'], action: 'viewRevenue' }), async (req, res) => {
  try {
    const now = Date.now();
    const cache = getMembershipHistoryCache();
    if (req.query.forceRefresh !== 'true' && cache.data && (now - cache.timestamp < CACHE_DURATION)) {
      return res.status(200).json({
        status: 'success',
        data: {
          membershipHistory: cache.data
        },
        cached: true
      });
    }

    // Use aggregation to flatten membershipHistory in the DB itself — much faster than
    // loading all user documents into Node.js memory and iterating in JS.
    const entries = await User.aggregate([
      { $match: { excludeFromRevenue: { $ne: true }, membershipHistory: { $exists: true, $ne: [] } } },
      { $unwind: '$membershipHistory' },
      { $match: { 'membershipHistory.paymentStatus': 'confirmed' } },
      {
        $project: {
          _id: 0,
          userId: { $toString: '$_id' },
          type: '$membershipHistory.type',
          date: '$membershipHistory.date',
          duration: '$membershipHistory.duration',
          amount: '$membershipHistory.amount',
          paymentMode: '$membershipHistory.paymentMode',
          plan: '$membershipHistory.plan',
          paymentStatus: '$membershipHistory.paymentStatus',
          paidAt: '$membershipHistory.paidAt',
          transactionId: '$membershipHistory.transactionId',
          notes: '$membershipHistory.notes',
        }
      }
    ]);

    setMembershipHistoryCache(entries, now);

    res.status(200).json({
      status: 'success',
      data: {
        membershipHistory: entries
      }
    });
  } catch (error) {
    console.error('Error fetching all membership history:', error);
    res.status(500).json({
      status: 'error',
      message: 'Error fetching all membership history'
    });
  }
});

// Get membership history for a specific user
router.get('/:userId/membership-history', requireAccess({ sections: ['members', 'renewals', 'follow-ups'] }), async (req, res) => {
  try {
    const { userId } = req.params;
    const { startDate, endDate, type } = req.query;

    const user = await User.findById(userId)
      .select('membershipHistory')
      .lean();
    if (!user) {
      return res.status(404).json({
        status: 'error',
        message: 'User not found'
      });
    }

    let membershipHistory = user.membershipHistory || [];

    // Filter by date range if provided
    if (startDate && endDate) {
      const start = new Date(startDate);
      const end = new Date(endDate);
      membershipHistory = membershipHistory.filter(entry => {
        const entryDate = new Date(entry.date);
        return entryDate >= start && entryDate <= end;
      });
    }

    // Filter by type if provided
    if (type) {
      membershipHistory = membershipHistory.filter(entry => entry.type === type);
    }

    res.status(200).json({
      status: 'success',
      data: {
        membershipHistory
      }
    });
  } catch (error) {
    console.error('Error fetching membership history:', error);
    res.status(500).json({
      status: 'error',
      message: 'Error fetching membership history'
    });
  }
});



// Membership Freeze / Pause Routes
// (protect already applied via router.use(protect) above)
router.post('/:userId/freeze', requireAccess({ section: 'members' }), userController.freezeMembership);
router.post('/:userId/unfreeze', requireAccess({ section: 'members' }), userController.unfreezeMembership);


module.exports = router;