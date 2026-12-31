const jwt = require('jsonwebtoken');

// EventSource can't send an Authorization header. Instead of putting the long-lived admin
// JWT in the URL (where it lands in access logs / proxies / history), the client first asks
// for a 60-second ticket that is only valid for opening a live stream.
const SSE_TICKET_TTL = '60s';

/**
 * This backend's own public address, so the browser can open live streams straight to it.
 * A site that forwards /api through its host (Netlify) may hold a stream back or cut it, so the
 * live updates would only show after a refresh. PUBLIC_API_URL wins; Render sets
 * RENDER_EXTERNAL_URL itself. Empty: the browser uses its usual API address.
 */
const streamBase = () => {
  const raw = String(process.env.PUBLIC_API_URL || process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, '');
  return /^https:\/\/[^\s/]+$/i.test(raw) ? raw : '';
};

const issueStreamTicket = (req, res) => {
  const ticket = jwt.sign(
    { id: req.user.id, role: req.user.role, tokenVersion: req.user.tokenVersion, purpose: 'sse' },
    process.env.JWT_SECRET,
    { expiresIn: SSE_TICKET_TTL }
  );
  res.set('Cache-Control', 'no-store');
  res.json({ status: 'success', ticket, streamBase: streamBase() });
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

module.exports = { issueStreamTicket, ticketFromQuery, streamBase };
