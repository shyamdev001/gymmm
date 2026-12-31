// Instant staff notifications: each staff member's stream only carries events for pages they can
// open, amounts only reach staff who may see money, and limited trainers get none.
// Run: npm run test:integration
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { startDb, stopDb, dbUri } = require('./setup');

let server, base, Admin, staffNotify;
const tok = {};
const sign = (a) => jwt.sign({ id: a._id, role: 'admin', tokenVersion: a.tokenVersion || 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });
const api = async (method, path, body, token) => {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};

/** Open a staff stream with a ticket, the way the browser does; collects parsed events. */
const listen = async (who) => {
  const t = await api('POST', '/api/notify/stream-ticket', null, tok[who]);
  assert.equal(t.status, 200, `${who} ticket`);
  const events = [];
  let status = 0;
  const req = await new Promise((resolve) => {
    const r = http.get(`${base}/api/notify/stream?ticket=${encodeURIComponent(t.body.ticket)}`, (res) => {
      status = res.statusCode;
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buf += chunk;
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          const data = block.split('\n').find((l) => l.startsWith('data: '));
          if (block.split('\n').includes('event: ready')) continue; // the server's "live now" signal
          if (data) events.push(JSON.parse(data.slice(6)));
        }
      });
      resolve(r);
    });
  });
  return { events, status: () => status, close: () => req.destroy() };
};
const settle = () => new Promise((r) => setTimeout(r, 300));

before(async () => {
  await startDb();
  process.env.VERCEL = '1';
  process.env.MONGODB_URI = dbUri();
  server = require('../../server').listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  Admin = require('../../models/Admin');
  staffNotify = require('../../services/staffNotify');
  await require('../../models/Settings').getSettings();
  const password = await bcrypt.hash('Passw0rd!x', 4);
  const mk = async (key, extra) => { tok[key] = sign(await Admin.create({ email: `${key}@sn.test`, password, name: key, ...extra })); };
  await mk('owner', { role: 'owner' });
  await mk('desk', { role: 'receptionist' }); // default desk: renewals, inbox, store; no money
  await mk('cashier', { role: 'receptionist', permissions: { useCustom: true, sections: ['renewals'], actions: { viewRevenue: true } } });
  await mk('trainer', { role: 'trainer' });
});

after(async () => {
  staffNotify.closeAllStreams();
  await new Promise((r) => server.close(r));
  delete process.env.VERCEL;
  await stopDb();
});

test('a stream needs a ticket', async () => {
  const r = await fetch(`${base}/api/notify/stream`);
  assert.equal(r.status, 401);
});

test('each person only gets events for their pages, and amounts only with money access', async () => {
  const owner = await listen('owner'), desk = await listen('desk'), cashier = await listen('cashier'), trainer = await listen('trainer');
  await settle();
  staffNotify.notifyStaff('renewal_request', { memberId: 'm1', name: 'Asha', plan: '3 Months', method: 'cash', amount: 3500 });
  staffNotify.notifyStaff('store_order', { id: 's1', name: 'Guest', items: 2, amount: 900 });
  await settle();

  assert.deepEqual(owner.events.map((e) => e.type), ['renewal_request', 'store_order']);
  assert.equal(owner.events[0].amount, 3500);

  assert.deepEqual(desk.events.map((e) => e.type), ['renewal_request', 'store_order']);
  assert.equal(desk.events[0].name, 'Asha');
  assert.equal('amount' in desk.events[0], false, 'desk staff without money access never get the amount');

  assert.deepEqual(cashier.events.map((e) => e.type), ['renewal_request'], 'no store page, no store event');
  assert.equal(cashier.events[0].amount, 3500);

  assert.deepEqual(trainer.events, [], 'trainers get none of these');
  for (const s of [owner, desk, cashier, trainer]) s.close();
});

test('a visit request from the website reaches the desk at once', async () => {
  const desk = await listen('desk');
  await settle();
  const r = await api('POST', '/api/contact', { name: 'Neha Rao', email: 'neha@visitor.test', phone: '9876501234', subject: 'Visit request', message: 'Evening works best.' });
  assert.ok([200, 201].includes(r.status), `contact ${r.status}`);
  await settle();
  const ev = desk.events.find((e) => e.type === 'inquiry');
  assert.ok(ev, 'inquiry event arrived');
  assert.equal(ev.name, 'Neha Rao');
  assert.equal(ev.visit, true);
  desk.close();
});

test('a shop order from the website reaches store staff at once', async () => {
  const Category = require('../../models/ProductCategory');
  const Product = require('../../models/Product');
  const cat = await Category.create({ name: 'Supplements' });
  const prod = await Product.create({ name: 'Whey', category: cat._id, price: 450, stockQuantity: 5 });
  const desk = await listen('desk'), cashier = await listen('cashier');
  await settle();
  const r = await api('POST', '/api/store/sales', {
    items: [{ productId: String(prod._id), quantity: 2 }], customerName: 'Guest Buyer', customerPhone: '9876509876', customerEmail: 'buyer@shop.test', paymentMode: 'cash'
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  await settle();
  const ev = desk.events.find((e) => e.type === 'store_order');
  assert.ok(ev, 'store order event arrived');
  assert.equal(ev.items, 2);
  assert.equal('amount' in ev, false);
  assert.equal(cashier.events.some((e) => e.type === 'store_order'), false, 'no store page, no event');
  desk.close(); cashier.close();
});

test('a screen whose stream was down catches up: same filters, no amounts without money access', async () => {
  staffNotify._resetRecent();
  const start = await api('GET', '/api/notify/recent?since=0', null, tok.desk);
  assert.equal(start.status, 200);
  const since = start.body.data.lastId;
  staffNotify.notifyStaff('new_join', { memberId: 'm9', name: 'Kiran', plan: '1 Month', method: 'online', amount: 1500 });
  staffNotify.notifyStaff('inquiry', { id: 'c9', name: 'Ravi', subject: 'Hours?' });

  const desk = await api('GET', `/api/notify/recent?since=${since}`, null, tok.desk);
  assert.deepEqual(desk.body.data.events.map((e) => e.type), ['new_join', 'inquiry']);
  assert.equal('amount' in desk.body.data.events[0], false);
  assert.ok(desk.body.data.events.every((e) => typeof e.id === 'number' && e.id > since));

  const cashier = await api('GET', `/api/notify/recent?since=${since}`, null, tok.cashier);
  assert.deepEqual(cashier.body.data.events.map((e) => e.type), ['new_join'], 'no inbox page, no inquiry');
  assert.equal(cashier.body.data.events[0].amount, 1500);

  const trainer = await api('GET', `/api/notify/recent?since=${since}`, null, tok.trainer);
  assert.equal(trainer.status, 200);
  assert.deepEqual(trainer.body.data.events, []);

  const later = await api('GET', `/api/notify/recent?since=${desk.body.data.lastId}`, null, tok.desk);
  assert.deepEqual(later.body.data.events, [], 'nothing twice');
  assert.equal((await api('GET', '/api/notify/recent')).status, 401);
});

test('the stream ticket names the backend address so browsers can skip a forwarding proxy', async () => {
  process.env.RENDER_EXTERNAL_URL = 'https://gym-api.onrender.com';
  const t = await api('POST', '/api/notify/stream-ticket', null, tok.owner);
  assert.equal(t.body.streamBase, 'https://gym-api.onrender.com');
  process.env.RENDER_EXTERNAL_URL = 'javascript:alert(1)';
  assert.equal((await api('POST', '/api/notify/stream-ticket', null, tok.owner)).body.streamBase, '');
  delete process.env.RENDER_EXTERNAL_URL;
});

test('a changed permission closes the stream at once', async () => {
  const desk = await listen('desk');
  await settle();
  const before = staffNotify.openStreamCount();
  const deskId = jwt.decode(tok.desk).id;
  require('../../middleware/auth').invalidateAdminCache(deskId);
  await settle();
  assert.equal(staffNotify.openStreamCount(), before - 1);
  desk.close();
});
