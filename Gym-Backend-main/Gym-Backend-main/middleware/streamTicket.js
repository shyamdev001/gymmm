const jwt = require('jsonwebtoken');

// EventSource can't send an Authorization header. Instead of putting the long-lived admin
// JWT in the URL (where it lands in access logs / proxies / history), the client first asks
// for a 60-second ticket that is only valid for opening a live stream.
const SSE_TICKET_TTL = '60s';

const issueStreamTicket = (req, res) => {
  const ticket = jwt.sign(
    { id: req.user.id, role: req.user.role, tokenVersion: req.user.tokenVersion, purpose: 'sse' },
    process.env.JWT_SECRET,
    { expiresIn: SSE_TICKET_TTL }
  );
  res.set('Cache-Control', 'no-store');
  res.json({ status: 'success', ticket });
};

const ticketFromQuery = (req, res, next) => {
  if (req.headers.authorization) return next();
  const ticket = req.query.ticket;
  if (typeof ticket !== 'string' || !ticket) {
    return res.status(401).json({ status: 'error', message: 'Stream ticket required' });
  }
  try {
    const decoded = jwt.verify(ticket, process.env.JWT_SECRET);
    if (decoded.purpose !== 'sse') throw new Error('wrong purpose');
  } catch (e) {
    return res.status(401).json({ status: 'error', message: 'Invalid or expired stream ticket' });
  }
  req.sseTicket = true; // lets protect() accept an 'sse' purpose token on this route only
  req.headers.authorization = `Bearer ${ticket}`;
  next();
};

module.exports = { issueStreamTicket, ticketFromQuery };
