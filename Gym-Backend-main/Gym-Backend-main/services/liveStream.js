/**
 * Staff live attendance feed (Server-Sent Events).
 *
 * - Each stream is closed after MAX_STREAM_MS; the client reconnects with a fresh 60 s ticket,
 *   so a session that was revoked meanwhile cannot keep listening.
 * - closeStaffStreams(id) drops one staff member's open streams at once (logout, password reset,
 *   disable, delete, role or permission change: wherever the admin auth cache is invalidated).
 * - A trainer who may only see assigned members gets only events about those members.
 */
const MAX_STREAM_MS = 5 * 60 * 1000;
const HEARTBEAT_MS = 25 * 1000;

const clients = new Set();

// compression() buffers output: push each SSE write to the browser at once
const flush = (res) => { try { res.flush?.(); } catch { /* closed */ } };

const closeClient = (client) => {
  if (!clients.delete(client)) return;
  clearInterval(client.heartbeat);
  clearTimeout(client.expiry);
  try { client.res.end(); } catch { /* already gone */ }
};

/** Open a stream for req.user. trainerId: only events about members assigned to that trainer. */
const openStream = (req, res, { trainerId = null, maxMs = MAX_STREAM_MS } = {}) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive'
  });
  // retry: how long the browser waits before reconnecting after we close the stream
  res.write('retry: 3000\n: connected\n\n');
  flush(res);

  const client = { res, staffId: String(req.user?.id || ''), trainerId: trainerId ? String(trainerId) : null };
  client.heartbeat = setInterval(() => {
    try { res.write(': keepalive\n\n'); flush(res); } catch { closeClient(client); }
  }, HEARTBEAT_MS);
  client.expiry = setTimeout(() => closeClient(client), maxMs);
  client.heartbeat.unref?.();
  client.expiry.unref?.();
  clients.add(client);

  req.on('close', () => closeClient(client));
  return client;
};

const closeStaffStreams = (staffId) => {
  const id = String(staffId || '');
  if (!id) return;
  for (const client of [...clients]) if (client.staffId === id) closeClient(client);
};

const closeAllStreams = () => { for (const client of [...clients]) closeClient(client); };

const memberIdOf = (event) => {
  const id = event?.user?.id ?? event?.user?._id ?? event?.userId;
  return id ? String(id) : null;
};

const write = (client, payload) => {
  try { client.res.write(payload); flush(client.res); } catch (err) {
    console.error('Error writing to SSE client:', err);
    closeClient(client);
  }
};

/** Send an event to every open stream the staff member may see. */
const broadcast = (eventData) => {
  const payload = `data: ${JSON.stringify(eventData)}\n\n`;
  const limited = [];
  for (const client of clients) {
    if (client.trainerId) limited.push(client);
    else write(client, payload);
  }
  if (limited.length === 0) return Promise.resolve();

  const memberId = memberIdOf(eventData);
  if (!memberId || !/^[0-9a-f]{24}$/i.test(memberId)) return Promise.resolve();
  const User = require('../models/User');
  return User.findById(memberId).select('assignedTrainer').lean()
    .then((member) => {
      const owner = member?.assignedTrainer ? String(member.assignedTrainer) : null;
      if (!owner) return;
      for (const client of limited) if (client.trainerId === owner && clients.has(client)) write(client, payload);
    })
    .catch((err) => console.error('Live stream trainer filter failed:', err.message));
};

const openStreamCount = () => clients.size;

module.exports = { openStream, closeStaffStreams, closeAllStreams, broadcast, openStreamCount, MAX_STREAM_MS };
