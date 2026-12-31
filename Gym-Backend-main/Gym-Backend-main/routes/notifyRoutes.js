const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const { issueStreamTicket, ticketFromQuery } = require('../middleware/streamTicket');
const staffNotify = require('../services/staffNotify');

// Every signed-in staff member may listen: each event is filtered by the pages they can open
router.post('/stream-ticket', protect, issueStreamTicket);
router.get('/stream', ticketFromQuery, protect, (req, res) => staffNotify.openStream(req, res));
// Catch-up and backup: what this staff member missed while the live stream was down
router.get('/recent', protect, (req, res) => {
  const since = Math.max(0, parseInt(req.query.since, 10) || 0);
  res.set('Cache-Control', 'no-store');
  res.json({ status: 'success', data: staffNotify.recentFor(req.user, since) });
});

module.exports = router;
