// Field-by-field input checks: mass assignment, wrong types, $-operator injection, length
// caps, number ranges and upload types. Calls the real Express app over HTTP (so the global
// sanitizer, multer and route guards all run). Run: npm run test:integration
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { startDb, stopDb, makeUser, dbUri, callController } = require('./setup');

let server, base, ownerToken, receptionToken, Admin, User, Product, ProductCategory, Expense, Settings, Contact;

const api = async (method, path, body, { token = ownerToken, headers = {} } = {}) => {
  const isForm = body instanceof FormData;
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(isForm || body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* not JSON */ }
  return { status: res.status, body: json };
};

const fileForm = (field, content, type, name, extra = {}) => {
  const fd = new FormData();
  Object.entries(extra).forEach(([k, val]) => fd.append(k, val));
  fd.append(field, new Blob([content], { type }), name);
  return fd;
};

before(async () => {
  await startDb();
  process.env.VERCEL = '1';
  process.env.MONGODB_URI = dbUri();
  const app = require('../../server');
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;

  Admin = require('../../models/Admin');
  User = require('../../models/User');
  Product = require('../../models/Product');
  ProductCategory = require('../../models/ProductCategory');
  Expense = require('../../models/Expense');
  Settings = require('../../models/Settings');
  Contact = require('../../models/Contact');
  await Settings.getSettings();

  const sign = (a) => jwt.sign({ id: a._id, role: 'admin', tokenVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const hash = await bcrypt.hash('Passw0rd!x', 4);
  ownerToken = sign(await Admin.create({ email: 'owner@iv.test', password: hash, name: 'Owner', role: 'owner' }));
  receptionToken = sign(await Admin.create({ email: 'desk@iv.test', password: hash, name: 'Desk', role: 'receptionist' }));
});

after(async () => {
  await new Promise((r) => server.close(r));
  delete process.env.VERCEL;
  await stopDb();
});

describe('mass assignment: only form fields are saved', () => {
  test('a new product cannot be created already deleted', async () => {
    const cat = await ProductCategory.create({ name: 'Protein' });
    const r = await api('POST', '/api/store/products', {
      name: 'Whey', category: String(cat._id), price: 2000, stockQuantity: 5, isDeleted: true, createdAt: '2001-01-01',
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const saved = await Product.findById(r.body.data._id).lean();
    assert.equal(saved.isDeleted, false);
    assert.notEqual(new Date(saved.createdAt).getFullYear(), 2001);
  });

  test('a new category cannot be created hidden', async () => {
    const r = await api('POST', '/api/store/categories', { name: 'Shakers', isActive: false });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await ProductCategory.findById(r.body.data._id).lean()).isActive, true);
  });

  test('editing a member ignores isDeleted, pinHash and memberTokenVersion', async () => {
    const m = await makeUser();
    const r = await api('PATCH', `/api/users/${m._id}`, { name: 'Renamed', isDeleted: true, pinHash: 'x', memberTokenVersion: 99, role: 'owner' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const saved = await User.findById(m._id).select('+pinHash').lean();
    assert.equal(saved.name, 'Renamed');
    assert.equal(saved.isDeleted, false);
    assert.equal(saved.pinHash ?? null, null);
    assert.notEqual(saved.memberTokenVersion, 99);
  });

  test('unknown gym info keys are dropped', async () => {
    const r = await api('PUT', '/api/settings', { gymInfo: { name: 'Iron Den', madeUpField: 'x' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const g = (await Settings.findOne().lean()).gymInfo;
    assert.equal(g.name, 'Iron Den');
    assert.equal(g.madeUpField, undefined);
  });
});

describe('wrong types answer 400, never 500', () => {
  test('staff login with an object password', async () => {
    const r = await api('POST', '/api/auth/login', { email: 'owner@iv.test', password: { a: 1 } }, { token: null });
    assert.equal(r.status, 400, JSON.stringify(r.body));
  });

  test('join form with an email array', async () => {
    const r = await api('POST', '/api/users/register', {
      name: 'Asha', email: ['asha@example.com'], phone: '9876500001', gender: 'Female', address: 'MG Road',
      plan: '1month', startDate: new Date().toISOString(), paymentMethod: 'cash',
    }, { token: null });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal(r.body.field, 'email');
  });

  test('admin-created member: an object address is refused, a +91 phone is stored as 10 digits', async () => {
    const bad = await api('POST', '/api/users/admin-create', { name: 'Ravi', email: 'ravi1@example.com', plan: '1month', address: { x: 1 } });
    assert.equal(bad.status, 400, JSON.stringify(bad.body));
    assert.equal(bad.body.field, 'address');
    const ok = await api('POST', '/api/users/admin-create', { name: 'Ravi', email: 'ravi2@example.com', plan: '1month', phone: '+91 98765 11111' });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body.data.user.phone, '9876511111');
  });

  test('staff isActive as the text "false" is refused (it used to switch the account on)', async () => {
    const t = await Admin.create({ email: 'trainer@iv.test', password: 'x'.repeat(20), name: 'T', role: 'trainer', isActive: false });
    const r = await api('PATCH', `/api/staff/${t._id}`, { isActive: 'false' });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal((await Admin.findById(t._id).lean()).isActive, false);
  });

  test('receipt check with an array receipt number', async () => {
    const r = await api('GET', '/api/receipt/verify?receiptNumber=a&receiptNumber=b');
    assert.equal(r.status, 400, JSON.stringify(r.body));
  });
});

describe('$-operators and arrays in body and query', () => {
  test('member login with phone {"$gt": ""}', async () => {
    const r = await api('POST', '/api/member/login', { phone: { $gt: '' }, pin: '123456' }, { token: null });
    assert.equal(r.status, 400, JSON.stringify(r.body));
  });

  // Express 5's simple query parser makes no objects, but a repeated key gives an array
  test('gallery list with a repeated folder key (array) is refused', async () => {
    const r = await api('GET', '/api/gallery?folder=home&folder=about', undefined, { token: null });
    assert.equal(r.status, 400, JSON.stringify(r.body));
  });

  test('inbox search with an array q is ignored, not run', async () => {
    await Contact.create({ name: 'Lead', email: 'lead@example.com', subject: 's', message: 'm' });
    const r = await api('GET', '/api/contact?q=zzz&q=yyy');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.length, 1);
  });

  test('$-keys inside a JSON body are removed before the handler (lead name {"$gt": ""})', async () => {
    const r = await api('POST', '/api/contact/leads', { name: { $gt: '' }, phone: '9876500009' });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal(r.body.field, 'name');
  });
});

describe('lengths, numbers and dates are checked', () => {
  test('expense: huge amount, far-future date, unknown category, long title', async () => {
    const good = { title: 'Electricity', amount: 2400, category: 'Utilities', date: new Date().toISOString(), paymentMethod: 'Cash' };
    const cases = [
      [{ amount: 1e12 }, 'amount'],
      [{ amount: 'abc' }, 'amount'],
      [{ date: '2099-01-01' }, 'date'],
      [{ category: 'Food' }, 'category'],
      [{ title: 'x'.repeat(121) }, 'title'],
      [{ title: '   ' }, 'title'],
    ];
    for (const [patch, field] of cases) {
      const r = await api('POST', '/api/expenses', { ...good, ...patch });
      assert.equal(r.status, 400, `${JSON.stringify(patch)} → ${JSON.stringify(r.body)}`);
      assert.equal(r.body.field, field);
    }
    assert.equal(await Expense.countDocuments(), 0);
    assert.equal((await api('POST', '/api/expenses', good)).status, 201);
  });

  test('join form: an 81-character name is refused', async () => {
    const r = await api('POST', '/api/users/register', {
      name: 'N'.repeat(81), email: 'long@example.com', phone: '9876500002', gender: 'Male', address: 'MG Road',
      plan: '1month', startDate: new Date().toISOString(), paymentMethod: 'cash',
    }, { token: null });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal(r.body.field, 'name');
  });

  test('member edit: a future date of birth and an end date before the start are refused', async () => {
    const m = await makeUser();
    const dob = await api('PATCH', `/api/users/${m._id}`, { dob: '2099-05-01' });
    assert.equal(dob.status, 400, JSON.stringify(dob.body));
    assert.equal(dob.body.field, 'dob');
    const dates = await api('PATCH', `/api/users/${m._id}`, { startDate: '2026-06-01', endDate: '2026-05-01' });
    assert.equal(dates.status, 400, JSON.stringify(dates.body));
    assert.equal(dates.body.field, 'endDate');
  });

  test('settings: a javascript: link, a huge plan price and a bad plan key are refused', async () => {
    const js = await api('PUT', '/api/settings', { gymInfo: { website: 'javascript:alert(1)' } });
    assert.equal(js.status, 400, JSON.stringify(js.body));
    assert.equal(js.body.field, 'website');
    const price = await api('PUT', '/api/settings', { planPricing: { '1month': 1e9 } });
    assert.equal(price.status, 400, JSON.stringify(price.body));
    const key = await api('PUT', '/api/settings', { planPricing: { 'bad key $': 100 } });
    assert.equal(key.status, 400, JSON.stringify(key.body));
    const story = await api('PUT', '/api/settings', { gymInfo: { aboutStory: 's'.repeat(3001) } });
    assert.equal(story.status, 400, JSON.stringify(story.body));
  });

  test('PT commission report with a nonsense month', async () => {
    const r = await api('GET', '/api/pt/commissions?month=abc&year=2026');
    assert.equal(r.status, 400, JSON.stringify(r.body));
  });

  test('store payment with an unknown payment mode', async () => {
    const r = await api('POST', '/api/store/payments', { saleId: '64b7f0c2a1b2c3d4e5f60718', amount: 100, paymentMode: 'bitcoin' });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.match(r.body.error, /cash or online/);
  });

  test('website contact form: an object name and a short phone are refused', async () => {
    const obj = await api('POST', '/api/contact', { name: { first: 'A' }, email: 'a@example.com', message: 'Hi' }, { token: null });
    assert.equal(obj.status, 400, JSON.stringify(obj.body));
    const phone = await api('POST', '/api/contact', { name: 'A', email: 'a@example.com', message: 'Hi', phone: '12345' }, { token: null });
    assert.equal(phone.status, 400, JSON.stringify(phone.body));
    assert.equal(phone.body.field, 'phone');
  });

  test('lead follow-up dated 2099 is refused', async () => {
    const r = await api('POST', '/api/contact/leads', { name: 'Walk-in', phone: '9876500003', followUpAt: '2099-01-01' });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal(r.body.field, 'followUpAt');
  });

  test('member measurement dated in the future is refused', async () => {
    const memberAuth = require('../../controllers/memberAuthController');
    const m = await makeUser();
    const r = await callController(memberAuth.addMeasurement, { member: m, body: { weightKg: '70', recordedAt: '2099-01-01' } });
    assert.equal(r.statusCode, 400, JSON.stringify(r.body));
    assert.equal(r.body.field, 'recordedAt');
  });
});

describe('uploads: type is checked on every route', () => {
  test('gallery refuses an HTML file and an SVG outside the logo', async () => {
    const html = await api('POST', '/api/gallery/upload', fileForm('file', '<html></html>', 'text/html', 'x.html', { folder: 'home' }));
    assert.equal(html.status, 400, JSON.stringify(html.body));
    const svg = await api('POST', '/api/gallery/upload', fileForm('file', '<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'image/svg+xml', 'x.svg', { folder: 'home' }));
    assert.equal(svg.status, 400, JSON.stringify(svg.body));
  });

  test('gallery refuses an unknown folder', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const r = await api('POST', '/api/gallery/upload', fileForm('file', png, 'image/png', 'x.png', { folder: '../../etc' }));
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal(r.body.field, 'folder');
  });

  test('a renamed file posing as a JPG product image is refused', async () => {
    const r = await api('POST', '/api/store/products', fileForm('image', '<html>not a photo</html>', 'image/jpeg', 'p.jpg', { name: 'Bar', price: '100' }));
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.match(r.body.message, /not a real JPG/);
  });

  test('member photo route refuses a PDF', async () => {
    const r = await api('POST', '/api/users/admin-create', fileForm('photo', '%PDF-1.4', 'application/pdf', 'x.pdf', { name: 'P', email: 'p@example.com', plan: '1month' }), { token: receptionToken });
    assert.equal(r.status, 400, JSON.stringify(r.body));
  });
});
