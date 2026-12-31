const express = require('express');
const router = express.Router();
const settingsController = require('../controllers/settingsController');
const { protect, requireAccess, filterSettingsForStaff, ownerOnlyFields } = require('../middleware/auth');
const settingsWrite = [protect, requireAccess({ section: 'settings' }), ownerOnlyFields(['paymentSettings', 'monthlyTarget']), filterSettingsForStaff];

// Public routes
router.get('/pricing', settingsController.getPlanPricing);
router.get('/gym-info', settingsController.getGymInfo);
router.get('/offers', settingsController.getOffers);
router.get('/manifest/:app', settingsController.getPwaManifest);

// Protected routes
router.get('/', protect, filterSettingsForStaff, settingsController.getSettings);
router.put('/', ...settingsWrite, settingsController.updateSettings);
router.patch('/', ...settingsWrite, settingsController.updateSettings);

module.exports = router;
