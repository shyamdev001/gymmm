const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const { issueStreamTicket, ticketFromQuery } = require('../middleware/streamTicket');
const staffNotify = require('../services/staffNotify');

// Every signed-in staff member may listen: each event is filtered by the pages they can open
router.post('/stream-ticket', protect, issueStreamTicket);
router.get('/stream', ticketFromQuery, protect, (req, res) => staffNotify.openStream(req, res));

module.exports = router;
