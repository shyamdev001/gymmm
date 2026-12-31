const express = require('express');
const { requireFeature } = require('../utils/features');
const router = express.Router();
require('../middleware/validId').guardIds(router);
const attendanceController = require('../controllers/attendanceController');
const { protect, requireAccess, ownerOnly } = require('../middleware/auth');
const { upload, handleUploadError } = require('../middleware/upload');
const { checkInLimiter, kioskPairLimiter } = require('../middleware/rateLimiter');
const { requireKiosk } = require('../services/checkinGuard');

// Kiosk endpoints: only a tablet staff paired (X-Kiosk-Token) can check people in. Before,
// anyone anywhere could post a phone's last 4 digits and punch that member in.
router.post('/public-check-in', requireFeature('checkinKiosk'), checkInLimiter, requireKiosk, attendanceController.publicCheckIn);
router.post('/upload-photo', requireFeature('checkinKiosk'), checkInLimiter, requireKiosk, upload.single('photo'), handleUploadError, attendanceController.uploadCheckInPhoto);
router.post('/kiosk/pair', requireFeature('checkinKiosk'), kioskPairLimiter, attendanceController.pairKiosk);
router.get('/kiosk/session', requireFeature('checkinKiosk'), checkInLimiter, requireKiosk, attendanceController.kioskSession);
router.get('/kiosk/door-code', requireFeature('checkinQr'), checkInLimiter, requireKiosk, attendanceController.kioskDoorCode);

const { issueStreamTicket, ticketFromQuery } = require('../middleware/streamTicket');

// Protected routes for Receptionist / Admin
// Owner only: a kiosk key checks people in for 400 days and outlives a staff account
router.post('/kiosk/pair-code', protect, ownerOnly, attendanceController.createKioskPairCode);
router.get('/kiosk/status', protect, requireAccess({ section: 'attendance' }), attendanceController.getKioskStatus);
router.post('/kiosk/unpair-all', protect, ownerOnly, attendanceController.unpairAllKiosks);
router.post('/check-in', protect, requireAccess({ section: 'attendance' }), attendanceController.checkInMember);
router.delete('/:id', protect, requireAccess({ section: 'attendance' }), attendanceController.deletePunch);
router.get('/today', protect, requireAccess({ section: 'attendance' }), attendanceController.getDateAttendance);
router.get('/absent', protect, requireAccess({ sections: ['attendance', 'follow-ups', 'dashboard'] }), attendanceController.getAbsentMembers);
// Counts only (no names), so dashboard access is enough
router.get('/usual-day', protect, requireAccess({ sections: ['attendance', 'dashboard'] }), attendanceController.getUsualDay);
// Counts only (no names), for the dashboard charts
router.get('/trend', protect, requireAccess({ sections: ['attendance', 'dashboard'] }), attendanceController.getTrend);
router.get('/milestones', protect, requireAccess({ sections: ['attendance', 'dashboard'] }), attendanceController.getTodayMilestones);
router.get('/member/:userId', protect, requireAccess({ sections: ['attendance', 'members'] }), attendanceController.getMemberAttendanceStats);
// Live feed carries member names, photos, plans and expiry — staff only
router.post('/stream-ticket', protect, requireAccess({ section: 'attendance' }), issueStreamTicket);
router.get('/live-stream', ticketFromQuery, protect, requireAccess({ section: 'attendance' }), attendanceController.streamLiveAttendance);
router.get('/pending-photos', protect, requireAccess({ sections: ['attendance', 'members'] }), attendanceController.listPendingPhotos);
router.post('/approve-photo/:userId', protect, requireAccess({ sections: ['attendance', 'members'] }), attendanceController.approveCheckInPhoto);
router.post('/reject-photo/:userId', protect, requireAccess({ sections: ['attendance', 'members'] }), attendanceController.rejectCheckInPhoto);

module.exports = router;
