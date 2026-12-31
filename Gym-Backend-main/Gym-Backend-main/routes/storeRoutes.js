const express = require('express');
const { requireFeature } = require('../utils/features');
const router = express.Router();
require('../middleware/validId').guardIds(router);
const multer = require('multer');
const path = require('path');
const { protect, requireAccess } = require('../middleware/auth');
const { handleUploadError, withImageCheck } = require('../middleware/upload');
const { cacheResponse } = require('../middleware/cache');
const { rateLimit } = require('../middleware/rateLimiter');

// Multer Config
const storage = multer.memoryStorage();
const { sanitizeMultipart } = require('../middleware/sanitize');
const upload = withImageCheck(sanitizeMultipart(multer({
    storage,
    limits: { fileSize: 5 * 1024 * 1024, files: 1 }, // 5MB limit
    // Product images only
    fileFilter: (req, file, cb) => {
        const okMime = /^image\/(jpeg|jpg|png|webp)$/i.test(file.mimetype);
        const okExt = /\.(jpe?g|png|webp)$/i.test(path.extname(file.originalname || ''));
        if (okMime && okExt) return cb(null, true);
        cb(new Error('Only .jpg, .jpeg, .png and .webp images are allowed'));
    }
})));
const {
    createCategory,
    getCategories,
    createProduct,
    getProducts,
    updateProduct,
    deleteProduct,
    createSale,
    getSales,
    addPayment,
    approveSale,
    rejectSale
} = require('../controllers/storeController');

// --- PUBLIC ROUTES ---
// Anyone can view the store and buy products
router.get('/products', requireFeature('store'), cacheResponse(30), getProducts);
router.get('/categories', requireFeature('store'), cacheResponse(30), getCategories);
// Public checkout: own limit (each unpaid order holds stock for 30 minutes)
const checkoutLimiter = rateLimit({ prefix: 'store_checkout', windowMs: 15 * 60 * 1000, max: 10, message: 'Too many orders from this network. Please try again in a few minutes.' });
router.post('/sales', requireFeature('store'), checkoutLimiter, createSale);

// --- ADMIN ROUTES ---
// Protected routes for managing the store
router.use(protect); // Apply auth middleware to all routes below

// Staff list: hidden (inactive) products too, never cached with the public list
router.get('/products/all', requireAccess({ section: 'store' }), (req, res, next) => { req.staffList = true; next(); }, getProducts);

// handleUploadError turns a rejected/oversized file into a 400 instead of a 500
router.post('/products', requireFeature('store'), requireAccess({ action: 'manageStoreProducts' }), upload.single('image'), handleUploadError, createProduct);
router.put('/products/:id', requireFeature('store'), requireAccess({ action: 'manageStoreProducts' }), upload.single('image'), handleUploadError, updateProduct);
router.delete('/products/:id', requireAccess({ action: 'manageStoreProducts' }), deleteProduct);

router.post('/categories', requireFeature('store'), requireAccess({ action: 'manageStoreProducts' }), createCategory);

router.get('/sales', requireAccess({ sections: ['store', 'store-revenue'] }), getSales); // Admin needs to see all sales
router.post('/payments', requireAccess({ section: 'store' }), addPayment); // Admin adding manual payments
router.put('/sales/:id/approve', requireAccess({ section: 'store' }), approveSale);
router.put('/sales/:id/reject', requireAccess({ section: 'store' }), rejectSale);

module.exports = router;
