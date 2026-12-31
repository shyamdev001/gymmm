// Store performance guards: the populated sales list is always paged (a year of orders is not
// sent in one answer), the lean revenue view still returns every row for Reports, and the
// product list's "units sold" comes from a short in-memory cache. Run: npm run test:integration
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startDb, stopDb, clearDb, callController } = require('./setup');

let Product, ProductCategory, StoreSale, storeController, product;

before(async () => {
  await startDb();
  Product = require('../../models/Product');
  ProductCategory = require('../../models/ProductCategory');
  StoreSale = require('../../models/StoreSale');
  storeController = require('../../controllers/storeController');
});
after(stopDb);
beforeEach(async () => {
  await clearDb();
  storeController._resetSalesStatsCache();
  const cat = await ProductCategory.create({ name: `Cat ${Date.now()}${Math.random()}` });
  product = await Product.create({ name: 'Whey', category: cat._id, price: 100, stockQuantity: 50 });
});

const sale = (over = {}) => ({
  items: [{ product: product._id, productName: 'Whey', quantity: 2, priceAtSale: 100 }],
  totalAmount: 200, paidAmount: 200, paymentStatus: 'paid', orderStatus: 'completed',
  guestDetails: { name: 'Walk-in' }, ...over,
});

test('the full (populated) list is capped at 500 per answer and reports the pages', async () => {
  await StoreSale.insertMany(Array.from({ length: 520 }, () => sale()));
  const res = await callController(storeController.getSales, { query: {} });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.length, 500);
  assert.deepEqual(res.body.pagination, { total: 520, page: 1, limit: 500, pages: 2 });
  const p2 = await callController(storeController.getSales, { query: { page: '2' } });
  assert.equal(p2.body.data.length, 20);
  // Asking for more than the cap still gets the cap
  const big = await callController(storeController.getSales, { query: { limit: '5000' } });
  assert.equal(big.body.data.length, 500);
});

test('the lean revenue and lightweight views still return every row (Reports totals)', async () => {
  await StoreSale.insertMany(Array.from({ length: 520 }, () => sale()));
  const year = new Date().getFullYear();
  const rev = await callController(storeController.getSales, { query: { view: 'revenue', year: String(year) } });
  assert.equal(rev.body.data.length, 520);
  assert.ok(Array.isArray(rev.body.data[0].payments));
  const light = await callController(storeController.getSales, { query: { lightweight: 'true' } });
  assert.equal(light.body.data.length, 520);
});

test('units sold are cached, and dropped when this server changes the store', async () => {
  await StoreSale.create(sale());
  const list = async () => (await callController(storeController.getProducts, { query: {} })).body.data[0].totalSold;
  assert.equal(await list(), 2);
  await StoreSale.create(sale()); // written behind the cache's back
  assert.equal(await list(), 2, 'served from the 10-minute cache');
  storeController._resetSalesStatsCache();
  assert.equal(await list(), 4);
});
