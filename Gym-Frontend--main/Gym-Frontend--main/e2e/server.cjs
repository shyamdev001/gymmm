/* eslint-disable */
// End-to-end test backend: the real server.js on a throwaway in-memory MongoDB, seeded with a few
// fictional people, each set up for one journey. Started by playwright.config.ts; nothing persists.
// Sign-ins are random per run and written to e2e/.cache/accounts.json (gitignored), never printed.
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');

const BACK = path.resolve(process.env.E2E_BACKEND_DIR || path.join(__dirname, '../../../Gym-Backend-main/Gym-Backend-main'));
const PORT = process.env.E2E_API_PORT || '3100';
// Answers only once the seed below is written: the API itself is up earlier, mid-seed
const READY_PORT = process.env.E2E_READY_PORT || '3199';
const WEB = process.env.E2E_WEB_ORIGIN || 'http://localhost:5180';
const req = (m) => require(require.resolve(m, { paths: [BACK] }));
const DAY = 864e5;
// A tiny local picture, so nothing is fetched from outside during tests
const PHOTO = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#888"/></svg>').toString('base64');

(async () => {
  const { MongoMemoryReplSet } = req('mongodb-memory-server');
  const rs = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  Object.assign(process.env, {
    NODE_ENV: 'development', PORT, MONGODB_URI: rs.getUri('e2e'),
    JWT_SECRET: crypto.randomBytes(32).toString('hex'), FRONTEND_URL: WEB, BASE_URL: `http://localhost:${PORT}`,
    GYM_NAME: 'Ironside Fitness', UPI_VPA: 'demo@upi', UPI_PAYEE_NAME: 'Ironside Fitness (test)',
    // No outside services in tests: no email, no WhatsApp, no AI
    // Email goes to a closed local port, so a send fails at once instead of reaching a real mail server
    EMAIL_HOST: '127.0.0.1', EMAIL_PORT: '1', EMAIL_USER: '', EMAIL_PASSWORD: '',
    WHATSAPP_TOKEN: '', WHATSAPP_PHONE_NUMBER_ID: '', GEMINI_API_KEY: '',
    CLOUDINARY_CLOUD_NAME: '', CLOUDINARY_API_KEY: '', CLOUDINARY_API_SECRET: '', SENTRY_DSN: '',
  });
  process.chdir(BACK);
  // Test outbox: emails are kept in e2e/.cache/outbox.json instead of being sent, so a journey can
  // read a code it was "emailed". Fictional addresses only; nothing leaves this machine.
  const OUTBOX = path.join(__dirname, '.cache', 'outbox.json');
  fs.mkdirSync(path.dirname(OUTBOX), { recursive: true });
  fs.writeFileSync(OUTBOX, '[]');
  const emailService = require(path.join(BACK, 'services/emailService'));
  emailService.sendEmail = async (o = {}) => {
    const box = JSON.parse(fs.readFileSync(OUTBOX, 'utf8'));
    box.push({ to: o.email, subject: o.subject || '', text: o.text || '', html: o.html || o.message || '', at: Date.now() });
    fs.writeFileSync(OUTBOX, JSON.stringify(box, null, 2));
    return { messageId: `e2e-${box.length}` };
  };
  const mongoose = req('mongoose');
  const bcrypt = req('bcryptjs');
  require(path.join(BACK, 'server.js'));
  await new Promise((r) => (mongoose.connection.readyState === 1 ? r() : mongoose.connection.once('open', r)));

  const Admin = require(path.join(BACK, 'models/Admin'));
  const User = require(path.join(BACK, 'models/User'));
  const Settings = require(path.join(BACK, 'models/Settings'));
  const now = Date.now();
  const word = () => crypto.randomBytes(9).toString('base64url');
  // A member PIN the app accepts: 6 digits, no runs or repeats, not from the phone number
  const goodPin = () => {
    for (;;) {
      const p = String(crypto.randomInt(100000, 1000000));
      if (!/(\d)\1/.test(p) && !'0123456789'.includes(p.slice(0, 3)) && !'9876543210'.includes(p.slice(0, 3))) return p;
    }
  };

  // The server makes its default settings at startup, and that can race this seed into two records.
  // Make sure one exists, give the startup a moment, then write the gym's details to every record.
  const GYM = { 'gymInfo.name': 'Ironside Fitness', 'gymInfo.city': 'Pune', 'gymInfo.phone': '9800000000', 'gymInfo.email': 'hello@ironside.test' };
  await Settings.getSettings();
  await new Promise((r) => setTimeout(r, 500));
  await Settings.updateMany({}, { $set: GYM });
  require(path.join(BACK, 'utils/formatters')).clearSettingsCache();

  const accounts = {
    owner: { email: 'owner@ironside.test', password: word() },
    receptionist: { email: 'desk@ironside.test', password: word() },
  };
  await Admin.create({ email: accounts.owner.email, password: await bcrypt.hash(accounts.owner.password, 10), name: 'Test Owner', role: 'owner' });
  await Admin.create({ email: accounts.receptionist.email, password: await bcrypt.hash(accounts.receptionist.password, 10), name: 'Test Desk', role: 'receptionist' });

  const member = async (name, phone, plan, months, endInDays, extra = {}) => {
    const end = new Date(now + endInDays * DAY);
    const start = new Date(end.getTime() - months * 30 * DAY);
    const amount = { 1: 1800, 3: 4500, 6: 8000, 12: 14000 }[months];
    return User.create({
      name, phone, email: `${name.toLowerCase().replace(/ /g, '.')}@member.test`, gender: 'Female', address: 'Baner, Pune',
      plan, originalJoinDate: start, startDate: start, endDate: end, paymentMethod: 'cash', paymentStatus: 'confirmed',
      subscriptionStatus: endInDays < 0 ? 'expired' : 'active',
      membershipHistory: [{ type: 'join', date: start, paidAt: start, duration: String(months), amount, paymentMode: 'cash', plan, paymentStatus: 'confirmed' }],
      ...extra,
    });
  };

  // Signs in to the member app
  const appPin = goodPin();
  const asha = await member('Asha Verma', '9820011111', '3months', 3, 40);
  await User.updateOne({ _id: asha._id }, { $set: { pinHash: await bcrypt.hash(appPin, 10), hasCustomPin: true, pinMustChange: false } });
  // Checks in at the kiosk (last 4 digits: 2222)
  // Has a face photo on file, so the kiosk checks them straight in
  const kiosk = await member('Kiran Patil', '9820022222', '1month', 1, 12, { photo: PHOTO });
  // No photo yet: the kiosk asks for one first (last 4 digits: 6666)
  await member('Sana Shaikh', '9820066666', '1month', 1, 20);
  // Asked to renew from the app; staff approves it
  const meera = await member('Meera Iyer', '9820033333', '3months', 3, 2);
  await User.updateOne({ _id: meera._id }, { $set: { pendingRenewal: {
    requestedPlan: '6months', requestedStartDate: meera.endDate, calculatedEndDate: new Date(meera.endDate.getTime() + 180 * DAY),
    previousPlan: meera.plan, previousEndDate: meera.endDate, amount: 8000, paymentMethod: 'cash', orderId: null, requestedAt: new Date(now - DAY),
  } } });
  // Membership has ended
  await member('Rohan Das', '9820044444', '1month', 1, -5);
  // Forgot their PIN: resets it with a code from the email (no PIN set yet). Phone used nowhere else
  const farah = await member('Farah Khan', '9820012345', '3months', 3, 60);
  // Asked to renew from the app; staff rejects it
  const vikram = await member('Vikram Joshi', '9820077777', '1month', 1, 3);
  await User.updateOne({ _id: vikram._id }, { $set: { pendingRenewal: {
    requestedPlan: '3months', requestedStartDate: vikram.endDate, calculatedEndDate: new Date(vikram.endDate.getTime() + 90 * DAY),
    previousPlan: vikram.plan, previousEndDate: vikram.endDate, amount: 4500, paymentMethod: 'cash', orderId: null, requestedAt: new Date(now - DAY),
  } } });

  const out = {
    api: `http://localhost:${PORT}`,
    accounts,
    members: {
      app: { name: asha.name, phone: asha.phone, pin: appPin },
      kiosk: { name: kiosk.name, phone: kiosk.phone },
      renewal: { name: meera.name, phone: meera.phone },
      lapsed: { name: 'Rohan Das', phone: '9820044444' },
      noPhoto: { name: 'Sana Shaikh', phone: '9820066666' },
      forgot: { name: farah.name, phone: farah.phone, email: farah.email },
      reject: { name: vikram.name, phone: vikram.phone },
    },
  };
  fs.mkdirSync(path.join(__dirname, '.cache'), { recursive: true });
  fs.writeFileSync(path.join(__dirname, '.cache', 'accounts.json'), JSON.stringify(out, null, 2));
  const ready = require('http').createServer((_, res) => res.end('ready')).listen(Number(READY_PORT), '127.0.0.1');
  console.log(`E2E backend ready on ${PORT}`);

  const stop = async () => { try { ready.close(); await mongoose.disconnect(); await rs.stop(); } finally { process.exit(0); } };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
})().catch((e) => { console.error('E2E backend failed:', e && e.message); process.exit(1); });
