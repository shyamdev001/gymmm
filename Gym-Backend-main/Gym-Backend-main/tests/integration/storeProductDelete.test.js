// A deleted product must stay gone. Delete is soft (sales keep their history), and the
// admin list includes hidden products, so deleted ones must be told apart from hidden ones.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startDb, stopDb, clearDb, callController } = require('./setup');

let Product, ProductCategory, storeController;

before(async () => {
  await startDb();
  Product = require('../../models/Product');
  ProductCategory = require('../../models/ProductCategory');
  storeController = require('../../controllers/storeController');
});
after(stopDb);
beforeEach(clearDb);

const make = async (overrides = {}) => {
  const cat = await ProductCategory.create({ name: `Cat ${Date.now()}${Math.random()}` });
  return Product.create({ name: 'Whey', category: cat._id, price: 2000, stockQuantity: 5, ...overrides });
};
const listAll = async () => {
  // The staff route (/products/all) marks the request; the public one never lists hidden items
  const res = await callController(storeController.getProducts, { query: {}, staffList: true });
  return res.body.data.map((p) => String(p._id));
};

test('a deleted product is not listed again, even with hidden products included', async () => {
  const p = await make();
  const del = await callController(storeController.deleteProduct, { params: { id: String(p._id) } });
  assert.equal(del.statusCode, 200);
  assert.ok(!(await listAll()).includes(String(p._id)));
});

test('a hidden (switched off) product is still listed for staff', async () => {
  const p = await make({ status: 'inactive' });
  assert.ok((await listAll()).includes(String(p._id)));
});

test('LOOPHOLE: the public list never shows hidden products, even when asked to', async () => {
  const p = await make({ status: 'inactive' });
  const res = await callController(storeController.getProducts, { query: { includeInactive: 'true' } });
  assert.ok(!res.body.data.map((x) => String(x._id)).includes(String(p._id)));
});

test('products deleted before this change (placeholder image) stay hidden too', async () => {
  const p = await make({ status: 'inactive', image: 'https://placehold.co/600x400?text=Deleted' });
  assert.ok(!(await listAll()).includes(String(p._id)));
});

test('a deleted product cannot be edited back to life', async () => {
  const p = await make();
  await callController(storeController.deleteProduct, { params: { id: String(p._id) } });
  const res = await callController(storeController.updateProduct, { params: { id: String(p._id) }, body: { status: 'active' } });
  assert.equal(res.statusCode, 404);
  assert.equal((await Product.findById(p._id)).status, 'inactive');
});
