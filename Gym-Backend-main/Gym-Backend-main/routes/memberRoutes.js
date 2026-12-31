const express = require('express');
const { requireFeature } = require('../utils/features');
const router = express.Router();
require('../middleware/validId').guardIds(router);
const memberAuthController = require('../controllers/memberAuthController');
const webauthnController = require('../controllers/webauthnController');
const planController = require('../controllers/planController');
const userController = require('../controllers/userController');
const { protectMember } = require('../middleware/auth');
const { checkInLimiter, aiCoachLimiter, memberPinLimiter, memberLoginLimiter, memberPinIpLimiter } = require('../middleware/rateLimiter');
const { upload, handleUploadError } = require('../middleware/upload');

// Public Member Login
router.post('/login', memberLoginLimiter, memberAuthController.memberLogin);
router.post('/logout', memberAuthController.memberLogout);
// After a reload the app has no token in memory: the httpOnly cookie gets it a fresh one
router.get('/session', protectMember, memberAuthController.memberSession);
// Forgot PIN / first PIN: a code to the email on the membership
router.post('/pin/request-code', memberPinIpLimiter, memberPinLimiter, memberAuthController.requestPinCode);
router.post('/pin/reset', memberPinLimiter, memberAuthController.resetPinWithCode);
router.post('/pin/change', protectMember, memberAuthController.changePin);

// Protected Member Routes (Session Token required)
router.get('/profile', protectMember, memberAuthController.getMemberProfile);
router.patch('/profile', protectMember, upload.single('photo'), handleUploadError, memberAuthController.updateMemberProfile);
router.get('/attendance-calendar', protectMember, memberAuthController.getMemberMonthlyAttendance);
router.get('/my-qr', requireFeature('checkinKiosk'), protectMember, memberAuthController.getMemberPersonalQR);
router.post('/scan-checkin', requireFeature('checkinQr'), protectMember, memberAuthController.memberScanCheckIn);

// Mobile Fingerprint (WebAuthn / Passkey) Check-In + Optional GPS Geofence
router.get('/passkey/status', protectMember, webauthnController.getPasskeyStatus);
router.post('/passkey/register/options', requireFeature('checkinFingerprint'), protectMember, webauthnController.getRegisterOptions);
router.post('/passkey/register/verify', requireFeature('checkinFingerprint'), protectMember, webauthnController.verifyRegister);
router.post('/passkey/checkin/options', requireFeature('checkinFingerprint'), protectMember, checkInLimiter, webauthnController.getCheckInOptions);
router.post('/passkey/checkin/verify', requireFeature('checkinFingerprint'), protectMember, checkInLimiter, webauthnController.verifyCheckIn);

// In-app renewal (same approval flow as the emailed renewal link)
router.get('/renewal-options', requireFeature('memberRenewal'), protectMember, userController.memberRenewalOptions);
router.post('/renew', requireFeature('memberRenewal'), protectMember, checkInLimiter, userController.memberRenewMembership);

// Diet / workout plans assigned by the gym (still readable when membership has expired)
router.get('/plans', requireFeature('plans'), protectMember, planController.getMyPlans);
router.get('/plans/:type/pdf', requireFeature('plans'), protectMember, planController.myPlanPdf);

// Body measurements & fitness progress log
router.get('/measurements', protectMember, memberAuthController.getMeasurements);
router.post('/measurements', protectMember, upload.single('photo'), handleUploadError, memberAuthController.addMeasurement);
router.delete('/measurements/:id', protectMember, memberAuthController.deleteMeasurement);

// Member store credit & order history
router.get('/store-orders', requireFeature('store'), protectMember, memberAuthController.getMemberStoreOrders);

// AI Body, Attendance & Habit Coach (Gemini + deterministic offline fallback)
router.post('/ai-coach', requireFeature('aiCoach'), protectMember, aiCoachLimiter, memberAuthController.getMemberAiCoach);

// AI Ghar-Ka-Khana / Hinglish Meal & Protein Scanner
router.post('/meal-scan', requireFeature('aiCoach'), protectMember, aiCoachLimiter, upload.single('photo'), handleUploadError, memberAuthController.analyzeMemberMeal);

module.exports = router;

