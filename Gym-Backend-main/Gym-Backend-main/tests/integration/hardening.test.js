// Phase 1 / batch 1 regression tests: trusted origins, startup config, payment webhook,
// wall-QR secret. Run with: npm run test:integration
const { describe, test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawnSync } = require('child_process');
const jwt = require('jsonwebtoken');
const { startDb, stopDb, clearDb, makeUser, callController, dbUri } = require('./setup');

let User, Payment, paymentRouter, userController, memberAuth;

const routeHandler = (router, method, routePath) => {
  const layer = router.stack.find(l => l.route && l.route.path === routePath && l.route.methods[method]);
  return layer.route.stack[layer.route.stack.length - 1].handle;
};

before(async () => {
  await startDb();
  User = require('../../models/User');
  Payment = require('../../models/Payment');
  paymentRouter = require('../../routes/paymentRoutes');
  userController = require('../../controllers/userController');
  memberAuth = require('../../controllers/memberAuthController');
});
after(stopDb);
beforeEach(clearDb);

// Run a snippet in a fresh Node process with exactly the env given (config is read at load time)
const runNode = (code, env) => spawnSync(process.execPath, ['-e', code], {
  cwd: path.join(__dirname, '../..'),
  env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env },
  encoding: 'utf8',
});

describe('trusted origins come only from this gym\'s env', () => {
  const listFor = (env) => JSON.parse(runNode(
    "process.stdout.write(JSON.stringify(require('./config/origins').allowedOrigins()))", env).stdout);

  test('production: only FRONTEND_URL / ALLOWED_ORIGINS, no localhost, no other gym, not the API itself', () => {
    const list = listFor({
      NODE_ENV: 'production',
      FRONTEND_URL: 'powerhouse.example.com/',
      ALLOWED_ORIGINS: 'https://www.powerhouse.example.com, junk url',
      BASE_URL: 'https://api.powerhouse.example.com',
    });
    assert.deepEqual(list.sort(), [
      'https://powerhouse.example.com',
      'https://www.powerhouse.example.com',
    ]);
  });

  test('development adds localhost', () => {
    const list = listFor({ NODE_ENV: 'development' });
    assert.ok(list.includes('http://localhost:5173'));
  });

  test('a lookalike site is not trusted', () => {
    const { isAllowedOrigin } = require('../../config/origins');
    assert.equal(isAllowedOrigin('https://testgym.example.com'), true);
    assert.equal(isAllowedOrigin('https://stargympetlad.netlify.app'), false);
    assert.equal(isAllowedOrigin('https://evil.netlify.app'), false);
    assert.equal(isAllowedOrigin(undefined), false);
  });
});

describe('startup config is safe by default', () => {
  const boot = "require('./config/env').validateEnv(); process.stdout.write('MODE=' + process.env.NODE_ENV)";
  const good = {
    MONGODB_URI: 'mongodb://x/y', JWT_SECRET: 'x'.repeat(40),
    FRONTEND_URL: 'https://gym.example.com', BASE_URL: 'https://api.gym.example.com',
  };

  test('NODE_ENV unset means production', () => {
    const r = runNode(boot, good);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /MODE=production/);
  });

  test('production refuses a short JWT secret', () => {
    const r = runNode(boot, { ...good, JWT_SECRET: 'short' });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /JWT_SECRET must be at least 32/);
  });

  test('production refuses to start without the gym website / server address', () => {
    const r = runNode(boot, { MONGODB_URI: good.MONGODB_URI, JWT_SECRET: good.JWT_SECRET });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /FRONTEND_URL/);
    assert.match(r.stderr, /BASE_URL/);
  });

  test('development also refuses to start without the login key or the database', () => {
    // Otherwise it runs, and every sign-in fails later with a confusing error
    const r = runNode(boot, { NODE_ENV: 'development', MONGODB_URI: good.MONGODB_URI });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /JWT_SECRET/);
    const r2 = runNode(boot, { NODE_ENV: 'development', JWT_SECRET: 'local-key' });
    assert.equal(r2.status, 1);
    assert.match(r2.stderr, /MONGODB_URI/);
  });

  test('development runs with a short local key, and only the two essentials', () => {
    const r = runNode(boot, { NODE_ENV: 'development', MONGODB_URI: good.MONGODB_URI, JWT_SECRET: 'local-key' });
    assert.equal(r.status, 0, r.stderr);
  });

  test('Render\'s automatic address counts as BASE_URL', () => {
    const rest = { ...good };
    delete rest.BASE_URL;
    const r = runNode(boot, { ...rest, RENDER_EXTERNAL_URL: 'https://gym-api.onrender.com' });
    assert.equal(r.status, 0, r.stderr);
  });
});

describe('payment webhook', () => {
  const SECRET = process.env.PAYMENT_WEBHOOK_SECRET;
  const call = (body, secret = SECRET) =>
    callController(routeHandler(paymentRouter, 'post', '/webhook'), { headers: { 'x-webhook-secret': secret }, body });

  // A real pending online renewal with its order, as the member renewal page creates it
  const pendingRenewal = async () => {
    const user = await makeUser({ renewalTokenNonce: 'w-1' });
    const token = jwt.sign({ userId: String(user._id), nonce: 'w-1', typ: 'member_renewal' }, process.env.RENEWAL_JWT_SECRET, { expiresIn: '1h' });
    const res = await callController(userController.renewMembership, { params: { token }, body: { plan: '1month', paymentMethod: 'online' } });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const order = await Payment.findOne({ user: user._id });
    return { user, order };
  };

  test('wrong secret is rejected', async () => {
    const res = await call({ orderId: 'X', status: 'paid' }, 'nope');
    assert.equal(res.statusCode, 401);
  });

  test('orderId must be a string (no query objects)', async () => {
    const res = await call({ orderId: { $ne: null }, status: 'paid', amount: 1 });
    assert.equal(res.statusCode, 400);
  });

  test('money for an order that was already cancelled is flagged for review, not dropped', async () => {
    const { order } = await pendingRenewal();
    await Payment.updateOne({ _id: order._id }, { $set: { status: 'cancelled' } });
    const res = await call({ orderId: order.orderId, status: 'paid', amount: order.amount, transactionRef: 'UTR-late' });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.needsReview, true);
    const after = await Payment.findById(order._id);
    assert.equal(after.status, 'cancelled');
    assert.equal(after.needsReview, true);
  });

  test('unknown order is 404 (not 500, so the gateway stops retrying)', async () => {
    const res = await call({ orderId: 'ORD-missing', status: 'paid', amount: 1 });
    assert.equal(res.statusCode, 404);
  });

  for (const status of [undefined, 'pending', 'refunded', 'PROCESSING']) {
    test(`status ${status} changes nothing`, async () => {
      const { order } = await pendingRenewal();
      const res = await call({ orderId: order.orderId, status, amount: order.amount });
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.data.ignored, true);
      assert.equal((await Payment.findById(order._id)).status, 'created');
    });
  }

  test('paid with the wrong amount is refused and nothing is applied', async () => {
    const { user, order } = await pendingRenewal();
    const res = await call({ orderId: order.orderId, status: 'paid', amount: order.amount - 1 });
    assert.equal(res.statusCode, 409);
    assert.equal((await Payment.findById(order._id)).status, 'created');
    assert.equal(String((await User.findById(user._id)).endDate), String(user.endDate));
  });

  test('paid with no amount is refused', async () => {
    const { order } = await pendingRenewal();
    const res = await call({ orderId: order.orderId, status: 'success' });
    assert.equal(res.statusCode, 409);
  });

  test('paid with the exact amount confirms the renewal', async () => {
    const { user, order } = await pendingRenewal();
    const res = await call({ orderId: order.orderId, status: 'SUCCESS', amount: String(order.amount), transactionRef: 'UTR9' });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal((await Payment.findById(order._id)).status, 'paid');
    assert.ok((await User.findById(user._id)).endDate > user.endDate);
  });

  test('failed marks an open order failed, but never a paid one', async () => {
    const { order } = await pendingRenewal();
    await call({ orderId: order.orderId, status: 'failed' });
    const failed = await Payment.findById(order._id);
    assert.equal(failed.status, 'failed');
    assert.equal(failed.meta.reason, 'webhook_failed');

    await clearDb();
    const second = await pendingRenewal();
    await call({ orderId: second.order.orderId, status: 'paid', amount: second.order.amount });
    await call({ orderId: second.order.orderId, status: 'failed' });
    assert.equal((await Payment.findById(second.order._id)).status, 'paid');
  });
});

describe('wall QR check-in', () => {
  const scan = async (qrSecret) => {
    const member = await makeUser();
    return callController(memberAuth.memberScanCheckIn, { member, body: { qrSecret } });
  };

  for (const fake of ['STARGYM_PETLAD_ENTRANCE_VERIFIED', 'STARGYM_ENTRANCE_PETLAD', 'https://evil.example.com/check-in',
    'https://testgym.example.com.evil.com/check-in', 'https://testgym.example.com/check-in-now', { url: 1 }, '', undefined]) {
    test(`rejects ${JSON.stringify(fake)}`, async () => {
      const res = await scan(fake);
      assert.equal(res.statusCode, 400);
    });
  }

  test('LOOPHOLE: the plain /check-in link (public, anyone can type it) no longer checks anyone in', async () => {
    const res = await scan('https://testgym.example.com/check-in');
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.code, 'LIVE_CODE_NEEDED');
  });

  test('the printed poster or gym secret works only with the gym location on and the phone inside it', async () => {
    const Settings = require('../../models/Settings');
    await Settings.create({ gymInfo: { geofence: { enabled: true, latitude: 18.5204, longitude: 73.8567, radiusMeters: 100 } } });
    process.env.GYM_ATTENDANCE_SECRET = 'gym-secret-123456';
    try {
      const member = await makeUser();
      const call = (body) => callController(memberAuth.memberScanCheckIn, { member, body });
      assert.equal((await call({ qrSecret: 'gym-secret-12345', latitude: 18.5204, longitude: 73.8567 })).statusCode, 400);
      assert.equal((await call({ qrSecret: 'https://testgym.example.com/check-in' })).body.code, 'LOCATION_NEEDED');
      assert.equal((await call({ qrSecret: 'https://testgym.example.com/check-in', latitude: 18.5404, longitude: 73.8567 })).statusCode, 403);
      assert.equal((await call({ qrSecret: 'gym-secret-123456', latitude: 18.5204, longitude: 73.8567, accuracy: 10 })).statusCode, 201);
    } finally {
      delete process.env.GYM_ATTENDANCE_SECRET;
    }
  });

  test('a live door code from the paired kiosk checks the member in', async () => {
    const guard = require('../../services/checkinGuard');
    const { code } = guard.issueDoorCode({ v: 1, kid: 'k1' });
    const res = await scan(code);
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  });
});

describe('client address key', () => {
  const { clientKey } = require('../../utils/clientIp');
  test('IPv4 and IPv4-mapped addresses are kept as is', () => {
    assert.equal(clientKey({ ip: '203.0.113.9' }), '203.0.113.9');
    assert.equal(clientKey({ ip: '::ffff:203.0.113.9' }), '203.0.113.9');
  });
  test('every address in one IPv6 /64 gets the same key', () => {
    const a = clientKey({ ip: '2001:db8:abcd:12:1::1' });
    assert.equal(a, '2001:db8:abcd:12::/64');
    assert.equal(clientKey({ ip: '2001:0db8:abcd:0012:ffff:ffff:ffff:ffff' }), a);
    assert.notEqual(clientKey({ ip: '2001:db8:abcd:13::1' }), a);
    assert.equal(clientKey({ ip: '2001:db8::1' }), '2001:db8:0:0::/64');
  });
});

describe('a real server in production mode', () => {
  test('health hides internals, foreign and localhost origins are refused, errors are generic', () => {
    const code = `
      process.env.VERCEL = '1';
      const app = require('./server');
      const s = app.listen(0, async () => {
        const b = 'http://127.0.0.1:' + s.address().port;
        const out = {};
        // A normal request first: it waits for the database, so health is read once connected
        out.own = (await fetch(b + '/api/settings/gym-info', { headers: { Origin: 'https://gym.example.com' } })).status;
        out.health = await (await fetch(b + '/api/health')).json();
        out.local = (await fetch(b + '/api/settings/gym-info', { headers: { Origin: 'http://localhost:5173' } })).status;
        out.other = (await fetch(b + '/api/settings/gym-info', { headers: { Origin: 'https://stargympetlad.netlify.app' } })).status;
        process.stdout.write('RESULT' + JSON.stringify(out) + 'END');
        process.exit(0);
      });`;
    const r = runNode(code, {
      NODE_ENV: 'production', MONGODB_URI: dbUri(), JWT_SECRET: 'p'.repeat(48),
      FRONTEND_URL: 'https://gym.example.com', BASE_URL: 'https://api.gym.example.com',
    });
    const m = /RESULT(.*)END/.exec(r.stdout);
    assert.ok(m, r.stdout + r.stderr);
    const out = JSON.parse(m[1]);
    assert.equal(out.health.status, 'success');
    assert.equal(out.health.checks.uptimeSeconds, undefined);
    assert.equal(out.health.checks.memory, undefined);
    assert.equal(out.own, 200);
    assert.equal(out.local, 403);
    assert.equal(out.other, 403);
  });
});
