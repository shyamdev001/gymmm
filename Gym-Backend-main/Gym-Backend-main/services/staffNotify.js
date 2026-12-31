/**
 * Staff notifications (Server-Sent Events): renewal requests, online joins, inquiries and visit
 * requests, store orders and online payments reach the staff app the moment they happen.
 *
 * Every staff screen keeps one stream open. Each event names the pages it belongs to; a staff
 * member only gets events for pages they may open, and amounts only when they may see money.
 * A trainer limited to their own members gets none of these (they are about the whole gym).
 *
 * Streams close after MAX_STREAM_MS (the client reconnects with a fresh 60 s ticket) and at once
 * when the staff member's access changes (middleware/auth.js invalidateAdminCache).
 */
const MAX_STREAM_MS = 5 * 60 * 1000;
const HEARTBEAT_MS = 25 * 1000;

/** Which pages each event belongs to: a staff member needs at least one of them. */
const AUDIENCE = {
  renewal_request: ['renewals', 'members'],
  new_join: ['members', 'renewals'],
  inquiry: ['inbox'],
  store_order: ['store'],
  payment_paid: ['renewals', 'members'],
  store_payment_paid: ['store', 'store-revenue'],
};

const clients = new Set();

// The last hour of events (at most 200), so a screen whose live stream was down (proxy, sleep,
// network) can catch up: GET /api/notify/recent?since=<id>. In memory: one backend per gym.
const RECENT_MAX = 200;
const RECENT_MS = 60 * 60 * 1000;
const recent = [];
let lastId = 0;

// compression() buffers output: push each SSE write to the browser at once
const flush = (res) => { try { res.flush?.(); } catch { /* closed */ } };

const closeClient = (client) => {
  if (!clients.delete(client)) return;
  clearInterval(client.heartbeat);
  clearTimeout(client.expiry);
  try { client.res.end(); } catch { /* already gone */ }
};

/** Open a stream for req.user (after protect). */
const openStream = (req, res, { maxMs = MAX_STREAM_MS } = {}) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
  });
  // A named event, not just a comment: a proxy that holds the stream back also holds this, so
  // the screen only counts itself live once events really arrive
  res.write('retry: 3000\nevent: ready\ndata: {}\n\n');
  flush(res);

  const user = req.user || {};
  const client = { res, staffId: String(user.id || ''), ...viewerOf(user) };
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

const mayReceive = (client, type) => {
  if (client.limited) return false;
  if (client.owner) return true;
  return (AUDIENCE[type] || []).some((s) => client.sections.has(s));
};

/** What one staff member may see, from req.user (after protect). */
const viewerOf = (user = {}) => {
  const { canHandleMoney } = require('../middleware/auth');
  const { limitedTrainerId } = require('../utils/permissions');
  return {
    owner: user.staffRole === 'owner',
    sections: new Set(Array.isArray(user.permissions?.sections) ? user.permissions.sections : []),
    money: canHandleMoney(user),
    limited: Boolean(limitedTrainerId(user)),
  };
};

const forViewer = (viewer, event) => {
  if (viewer.money) return event;
  const { amount, ...rest } = event; // eslint-disable-line no-unused-vars
  return rest;
};

/** Events after `sinceId` this staff member may see (oldest first), and the newest id. */
const recentFor = (user, sinceId = 0) => {
  const viewer = viewerOf(user);
  const cutoff = Date.now() - RECENT_MS;
  const events = recent
    .filter((e) => e.id > sinceId && Date.parse(e.at) >= cutoff && mayReceive(viewer, e.type))
    .map((e) => forViewer(viewer, e));
  return { events, lastId };
};

/**
 * Send an event to every staff member allowed to see it. `amount` is removed for staff who
 * can't see money. Never throws: a notification must not break the request that caused it.
 */
const notifyStaff = (type, data = {}) => {
  try {
    if (!AUDIENCE[type]) return;
    // Keeps increasing across restarts and deploys, so an open screen never mistakes a new event
    // for one it already showed
    lastId = Math.max(lastId + 1, Date.now());
    const event = { ...data, type, id: lastId, at: new Date().toISOString() };
    recent.push(event);
    while (recent.length > RECENT_MAX || (recent.length && Date.parse(recent[0].at) < Date.now() - RECENT_MS)) recent.shift();
    const withMoney = `event: notify\ndata: ${JSON.stringify(event)}\n\n`;
    const withoutMoney = `event: notify\ndata: ${JSON.stringify(forViewer({ money: false }, event))}\n\n`;
    for (const client of [...clients]) {
      if (!mayReceive(client, type)) continue;
      try { client.res.write(client.money ? withMoney : withoutMoney); flush(client.res); } catch { closeClient(client); }
    }
  } catch (err) {
    console.error('Staff notification failed:', err.message);
  }
};

const openStreamCount = () => clients.size;

const _resetRecent = () => { recent.length = 0; };

module.exports = { openStream, closeStaffStreams, closeAllStreams, notifyStaff, recentFor, openStreamCount, AUDIENCE, MAX_STREAM_MS, _resetRecent };
