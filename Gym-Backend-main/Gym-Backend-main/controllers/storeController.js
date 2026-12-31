const mongoose = require('mongoose');
const { actorOf } = require('../utils/actor');
const Product = require('../models/Product');
const ProductCategory = require('../models/ProductCategory');
const StoreSale = require('../models/StoreSale');
const SalePayment = require('../models/SalePayment');
const User = require('../models/User');
const { uploadToCloudinary, deleteFromCloudinary } = require('../services/cloudinaryService');
const { sendEmail, createStoreBalanceEmail, createStorePurchaseSuccessEmail } = require('../services/emailService');
const logger = require('../utils/logger');
const { runInBackground } = require('../utils/background');
const { clearCache } = require('../middleware/cache');
const { istYearRange } = require('../utils/formatters');
const v = require('../utils/validate');

const MAX_STOCK = 100000;

/**
 * Product form fields, checked one by one (the whole body used to be saved as is, so
 * isDeleted, createdAt or a 2-page description could be set from the form).
 * partial: an edit, where only the fields sent are checked.
 */
const cleanProductFields = (body = {}, { partial = false } = {}) => {
    const out = {};
    const has = (k) => !partial || body[k] !== undefined;
    if (has('name')) out.name = v.text(body.name, 'name', { label: 'Product name', max: 100, required: true, oneLine: true });
    if (has('category')) {
        if (typeof body.category !== 'string' || !mongoose.Types.ObjectId.isValid(body.category)) {
            v.fail('category', 'Please choose a category.');
        }
        out.category = body.category;
    }
    if (has('description')) out.description = body.description === '' ? '' : v.text(body.description, 'description', { label: 'Description', max: 1000 });
    if (has('price')) out.price = v.num(body.price, 'price', { label: 'Price', min: 0, max: 1000000, required: true });
    if (has('discount')) out.discount = v.num(body.discount, 'discount', { label: 'Discount %', min: 0, max: 100 });
    if (!partial) out.stockQuantity = v.num(body.stockQuantity, 'stockQuantity', { label: 'Stock', min: 0, max: MAX_STOCK, integer: true }) ?? 0;
    if (has('minStockAlert')) out.minStockAlert = v.num(body.minStockAlert, 'minStockAlert', { label: 'Low-stock alert', min: 0, max: MAX_STOCK, integer: true });
    if (has('status')) out.status = v.oneOf(body.status, 'status', ['active', 'inactive'], { label: 'Status' });
    Object.keys(out).forEach((k) => out[k] === undefined && delete out[k]);
    return out;
};

// Members list caches each member's store balance; clear it (and dashboard caches)
// after any sale/payment change. Lazy require avoids a load-order cycle.
const clearBalanceCaches = () => {
    try { require('./userController').invalidateUserCaches(); }
    catch (e) { logger.warn('Could not clear user caches: %s', e.message); }
};

// --- PRODUCT CATEGORIES ---

exports.createCategory = async (req, res) => {
    try {
        // Only the category's own fields (isActive/createdAt are not set from the form)
        const body = req.body || {};
        const category = await ProductCategory.create({
            name: v.text(body.name, 'name', { label: 'Category name', max: 60, required: true, oneLine: true }),
            description: v.text(body.description, 'description', { label: 'Description', max: 300 })
        });
        clearStoreCache();
        res.status(201).json({ success: true, data: category });
    } catch (error) {
        if (v.sendInputError(res, error)) return;
        if (error.code === 11000) return res.status(409).json({ success: false, field: 'name', error: 'A category with this name already exists.' });
        res.status(400).json({ success: false, error: error.message });
    }
};

exports.getCategories = async (req, res) => {
    try {
        const categories = await ProductCategory.find({ isActive: true }).lean();
        res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
        res.status(200).json({ success: true, data: categories });
    } catch (error) {
        res.status(400).json({ success: false, error: error.message });
    }
};

// --- PRODUCTS ---

exports.createProduct = async (req, res) => {
    try {
        const productData = cleanProductFields(req.body);

        // Handle Image Upload
        if (req.file) {
            // Get category name for folder
            const category = await ProductCategory.findById(productData.category);
            const folderName = category ? `products/${category.name.toLowerCase().replace(/\s+/g, '-')}` : 'products/uncategorized';

            const imageUrl = await uploadToCloudinary(
                req.file.buffer,
                req.file.mimetype,
                folderName
            );
            productData.image = imageUrl;
        }

        const product = await Product.create(productData);
        clearStoreCache();
        res.status(201).json({ success: true, data: product });
    } catch (error) {
        if (v.sendInputError(res, error)) return;
        res.status(400).json({ success: false, error: error.message });
    }
};

const NOT_DELETED = { isDeleted: { $ne: true }, image: { $not: /text=Deleted/ } };

// "Units sold" per product (all-time, confirmed/completed orders). It only ranks popularity, so
// it is kept in memory for 10 minutes instead of unwinding every sale on each product list.
// Dropped with the store cache whenever this instance changes stock or orders.
const SALES_STATS_TTL_MS = 10 * 60 * 1000;
let salesStatsCache = null; // { at, map, pending }
const loadSalesStats = async () => {
    const now = Date.now();
    if (salesStatsCache?.map && now - salesStatsCache.at < SALES_STATS_TTL_MS) return salesStatsCache.map;
    if (salesStatsCache?.pending) return salesStatsCache.pending;
    const pending = StoreSale.aggregate([
        { $match: { orderStatus: { $in: ['confirmed', 'completed'] } } },
        { $unwind: '$items' },
        { $group: { _id: '$items.product', totalSold: { $sum: '$items.quantity' } } }
    ]).then((rows) => {
        const map = new Map(rows.filter((r) => r._id).map((r) => [String(r._id), r.totalSold]));
        salesStatsCache = { at: Date.now(), map };
        return map;
    }).catch((err) => {
        salesStatsCache = null; // retry on the next request
        throw err;
    });
    salesStatsCache = { ...(salesStatsCache || {}), pending };
    return pending;
};
function clearStoreCache() {
    clearCache('/api/store');
    salesStatsCache = null;
}
exports._resetSalesStatsCache = () => { salesStatsCache = null; };

exports.getProducts = async (req, res) => {
    try {
        // Releasing stale reserved orders is housekeeping (also run by the cron): never make the
        // product list wait for it
        Promise.resolve()
            .then(() => require('../services/paymentService').releaseExpiredStoreOrders())
            .catch((err) => logger.warn('releaseExpiredStoreOrders failed: %s', err?.message));
        // Deleted products never come back, including ones deleted before isDeleted existed
        // (those were marked only by the placeholder image)
        // Hidden products only on the staff route (req.staffList); the public list is active only
        const query = { ...NOT_DELETED, ...(req.staffList ? {} : { status: 'active' }) };
        const products = await Product.find(query).populate('category').lean();

        const soldById = await loadSalesStats();

        // Attach stats to products (purely sales / popularity without fabricated star reviews)
        const productsWithStats = products.map(product => {
            const totalSold = soldById.get(String(product._id)) || 0;

            return {
                ...product,
                totalSold: totalSold,
                rating: null,
                ratingCount: 0
            };
        });

        // Stock changes with every sale/cancellation: browsers/CDNs must revalidate, never
        // serve a stale copy (the short server-side cache is cleared on stock changes).
        res.set('Cache-Control', 'no-cache');
        res.status(200).json({ success: true, data: productsWithStats });
    } catch (error) {
        res.status(400).json({ success: false, error: error.message });
    }
};

exports.updateProduct = async (req, res) => {
    try {
        const updateData = cleanProductFields(req.body, { partial: true });

        // Stock is changed as a DIFFERENCE from the count the form showed, so units sold
        // while the form was open are not written back. Without previousStockQuantity the
        // value is treated as a recount and set as is.
        let stockDelta = null;
        let stockSet = null;
        if (req.body.stockQuantity !== undefined && req.body.stockQuantity !== '') {
            const next = Number(req.body.stockQuantity);
            if (!Number.isInteger(next) || next < 0) {
                return res.status(400).json({ success: false, error: 'Stock must be a whole number, 0 or more' });
            }
            if (next > MAX_STOCK) {
                return res.status(400).json({ success: false, error: `Stock can be at most ${MAX_STOCK}` });
            }
            const prev = req.body.previousStockQuantity;
            if (prev !== undefined && prev !== '') {
                const before = Number(prev);
                if (!Number.isInteger(before) || before < 0 || before > MAX_STOCK) {
                    return res.status(400).json({ success: false, error: 'Invalid previous stock count. Reload and try again.' });
                }
                stockDelta = next - before;
            } else {
                stockSet = next;
            }
        }

        // Handle Image Upload
        if (req.file) {
            // Get category name for folder (either from updateData or from existing product)
            let categoryId = updateData.category;
            if (!categoryId) {
                const existingProduct = await Product.findById(req.params.id);
                categoryId = existingProduct?.category;
            }

            const category = await ProductCategory.findById(categoryId);
            const folderName = category ? `products/${category.name.toLowerCase().replace(/\s+/g, '-')}` : 'products/uncategorized';

            const imageUrl = await uploadToCloudinary(
                req.file.buffer,
                req.file.mimetype,
                folderName
            );
            updateData.image = imageUrl;
        }

        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(404).json({ success: false, error: 'Product not found' });
        }
        const filter = { _id: req.params.id, ...NOT_DELETED };
        const write = { $set: updateData };
        if (stockSet !== null) write.$set.stockQuantity = stockSet;
        if (stockDelta) {
            write.$inc = { stockQuantity: stockDelta };
            if (stockDelta < 0) filter.stockQuantity = { $gte: -stockDelta }; // never below zero
        }

        const product = await Product.findOneAndUpdate(filter, write, {
            new: true,
            runValidators: true
        });

        if (!product) {
            if (await Product.exists({ _id: req.params.id, ...NOT_DELETED })) {
                return res.status(409).json({ success: false, error: 'Stock changed while you were editing (items were sold). Reload and try again.' });
            }
            return res.status(404).json({ success: false, error: 'Product not found' });
        }
        clearStoreCache();
        res.status(200).json({ success: true, data: product });
    } catch (error) {
        if (v.sendInputError(res, error)) return;
        res.status(400).json({ success: false, error: error.message });
    }
};

exports.deleteProduct = async (req, res) => {
    try {
        const product = await Product.findById(req.params.id);
        if (!product) throw new Error('Product not found');

        // Delete from Cloudinary if image exists and is not a placeholder
        if (product.image && product.image.includes('cloudinary.com')) {
            try {
                // Extract public ID: https://res.cloudinary.com/cloud/image/upload/v123/folder/id.jpg -> folder/id
                const parts = product.image.split('/upload/');
                if (parts.length > 1) {
                    const idWithExtension = parts[1].split('/').slice(1).join('/');
                    const publicId = idWithExtension.split('.')[0];
                    await deleteFromCloudinary(publicId);
                }
            } catch (cloudErr) {
                console.error('Failed to delete image from Cloudinary:', cloudErr);
                // Don't fail the product deletion if image cleanup fails
            }
        }

        // Soft delete: Mark as inactive
        product.status = 'inactive';
        product.isDeleted = true;
        product.image = 'https://placehold.co/600x400?text=Deleted'; // Set to deleted placeholder
        await product.save();
        clearStoreCache();

        res.status(200).json({ success: true, data: {} });
    } catch (error) {
        res.status(400).json({ success: false, error: error.message });
    }
};

// --- SALES & PAYMENTS ---

// Public checkout limits (unpaid orders reserve stock for 30 minutes)
const CHECKOUT_MAX_LINES = 20;
const CHECKOUT_MAX_QTY = 50;
const CHECKOUT_MAX_OPEN = 3;
// Total units in one guest order: an unpaid order holds stock for 30 minutes, so big ones
// (20 lines x 50) let a script keep the shelf "sold out"
const CHECKOUT_MAX_UNITS = 10;
// Errors meant for the buyer; anything else gets a generic message (no internals)
const checkoutError = (message) => Object.assign(new Error(message), { expose: true });

exports.createSale = async (req, res) => {
    // 0. Payload Pre-Validation
    const { items, customerEmail, customerName, customerPhone, paymentMode } = req.body;
    let rawPaidAmount = req.body.paidAmount;

    // POST /api/store/sales is public (no protect), so req.user is never set here: every
    // order is a guest order and can't be marked paid by the caller. (Kept defensive in case
    // an authenticated admin route is ever added in front of this handler.)
    const isAdmin = Boolean(req.user && req.user.role === 'admin');
    const safePaidAmount = isAdmin ? (Number(rawPaidAmount) || 0) : 0;

    if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ success: false, error: 'Items must be a non-empty array' });
    }

    for (const item of items) {
        if (!item || !item.productId || !mongoose.Types.ObjectId.isValid(item.productId)) {
            return res.status(400).json({ success: false, error: 'Each item must have a valid productId' });
        }
        const qty = Number(item.quantity);
        if (!Number.isInteger(qty) || qty <= 0) {
            return res.status(400).json({ success: false, error: `Invalid quantity for product ${item.productId}. Must be a positive whole integer.` });
        }
    }

    // Public route: keep orders small and contact fields plain short strings
    if (items.length > CHECKOUT_MAX_LINES) {
        return res.status(400).json({ success: false, error: `At most ${CHECKOUT_MAX_LINES} different items per order` });
    }
    if (items.some((it) => Number(it.quantity) > CHECKOUT_MAX_QTY)) {
        return res.status(400).json({ success: false, error: `At most ${CHECKOUT_MAX_QTY} of one item per order` });
    }
    if (!isAdmin && items.reduce((n, it) => n + Number(it.quantity), 0) > CHECKOUT_MAX_UNITS) {
        return res.status(400).json({ success: false, error: `At most ${CHECKOUT_MAX_UNITS} items per online order. For more, please order at the front desk.` });
    }
    const fields = { customerName: [customerName, 80], customerEmail: [customerEmail, 120], customerPhone: [customerPhone, 20] };
    for (const [key, [value, max]] of Object.entries(fields)) {
        if (value !== undefined && value !== null && (typeof value !== 'string' || value.length > max)) {
            return res.status(400).json({ success: false, error: `Invalid ${key}` });
        }
    }
    if (paymentMode !== undefined && paymentMode !== null && paymentMode !== '' && !['cash', 'online'].includes(paymentMode)) {
        return res.status(400).json({ success: false, field: 'paymentMode', error: 'Payment mode must be cash or online' });
    }
    // One form for the phone/email the buyer typed, so the open-orders limit and the
    // members list match them ("+91 98765 43210" == "9876543210")
    let phoneKey = (customerPhone || '').trim();
    let emailKey = (customerEmail || '').trim().toLowerCase();
    if (phoneKey) {
        phoneKey = normalizePhone(phoneKey);
        if (!phoneKey) return res.status(400).json({ success: false, field: 'customerPhone', error: 'Phone number must be a valid 10-digit mobile number.' });
    }
    if (emailKey) {
        emailKey = normalizeEmail(emailKey);
        if (!emailKey) return res.status(400).json({ success: false, field: 'customerEmail', error: 'Please enter a valid email address.' });
    }
    if (!isAdmin) {
        if (!phoneKey && !emailKey) {
            return res.status(400).json({ success: false, error: 'Please give a phone number or email' });
        }
        // Unpaid orders hold stock: one buyer may not keep more than a few open at once
        const contact = [phoneKey && { 'guestDetails.phone': phoneKey }, emailKey && { 'guestDetails.email': emailKey }].filter(Boolean);
        const open = await StoreSale.countDocuments({ orderStatus: 'pending', paymentStatus: 'unpaid', $or: contact });
        if (open >= CHECKOUT_MAX_OPEN) {
            return res.status(429).json({ success: false, error: 'You already have unpaid orders waiting. Pay or wait for them to expire before ordering again.' });
        }
    }

    const session = await mongoose.startSession();
    session.startTransaction();

    try {
        // 1. Calculate Totals & Verify Stock strictly on the server
        let totalAmount = 0;
        const saleItems = [];

        for (const item of items) {
            const qty = Number(item.quantity);
            const product = await Product.findById(item.productId).session(session);

            if (!product) {
                throw checkoutError(`Product not found: ${item.productId}`);
            }
            // Deleted/hidden products are 'inactive' and must not be purchasable
            if (product.status !== 'active') {
                throw checkoutError(`${product.name} is no longer available`);
            }
            if (product.stockQuantity < qty) {
                throw checkoutError(`Insufficient stock for ${product.name}. Available: ${product.stockQuantity}`);
            }

            // Deduct stock only if it is still there (one conditional update, never below 0)
            const taken = await Product.updateOne(
                { _id: product._id, status: 'active', stockQuantity: { $gte: qty } },
                { $inc: { stockQuantity: -qty } },
                { session }
            );
            if (taken.modifiedCount !== 1) {
                throw checkoutError(`Insufficient stock for ${product.name}`);
            }

            const itemDiscount = product.discount || 0;
            // Rounded to whole rupees (client StorePage uses the same rule)
            const finalPrice = Math.round(product.price - (product.price * itemDiscount / 100));

            // Fetch category for name
            const category = await ProductCategory.findById(product.category).session(session);

            saleItems.push({
                product: product._id,
                productName: product.name,
                categoryId: product.category,
                categoryName: category?.name || 'Uncategorized',
                quantity: qty,
                originalPrice: product.price,
                discount: itemDiscount,
                priceAtSale: finalPrice
            });

            totalAmount += (finalPrice * qty);
        }

        // Clamp paid amount on the server: Cannot exceed calculated totalAmount
        const finalSafePaidAmount = Math.min(safePaidAmount, totalAmount);

        // 2. Identify Member (Smart Match only for authenticated calls or guest otherwise)
        let memberId = null;
        let guestDetails = null;

        if (customerEmail && isAdmin) {
            const member = await User.findOne({ email: customerEmail.trim().toLowerCase() }).session(session);
            if (member) {
                memberId = member._id;
                if (!member.isProteinUser) {
                    member.isProteinUser = true;
                    await member.save({ session });
                }
            } else {
                guestDetails = {
                    name: customerName || 'Guest',
                    email: customerEmail.trim().toLowerCase(),
                    phone: customerPhone
                };
            }
        } else {
            // For public checkout, always record as guest details
            guestDetails = {
                name: (customerName || '').trim() || 'Store Customer',
                email: emailKey || undefined,
                phone: phoneKey || undefined
            };
        }

        // 3. Create Sale Record
        const sale = await StoreSale.create([{
            member: memberId,
            guestDetails: guestDetails,
            items: saleItems,
            totalAmount: totalAmount,
            paidAmount: finalSafePaidAmount,
            paymentMode: paymentMode || 'cash'
        }], { session });

        const newSale = sale[0]; // create returns array with session

        // 4. Record Payment (if any)
        if (finalSafePaidAmount > 0) {
            await SalePayment.create([{
                sale: newSale._id,
                amount: finalSafePaidAmount,
                paymentMode: paymentMode || 'cash',
                // Paid at the counter when the sale was made: the staff member who made it
                receivedBy: (req.user && req.user.name) || 'System',
                receivedById: actorOf(req)?.id
            }], { session });
        }

        await session.commitTransaction();
        clearBalanceCaches(); // store balances shown in the members list changed
        clearStoreCache(); // stock changed: drop the cached product list
        require('../services/staffNotify').notifyStaff('store_order', {
            id: String(newSale._id), name: guestDetails?.name || 'A member',
            items: saleItems.reduce((n, i) => n + (Number(i.quantity) || 1), 0), amount: totalAmount
        });
        res.status(201).json({ success: true, data: newSale });

    } catch (error) {
        if (session.inTransaction()) await session.abortTransaction();
        // Another order took the same stock at the same moment
        const lostRace = error?.code === 112 || (typeof error?.hasErrorLabel === 'function' && error.hasErrorLabel('TransientTransactionError'));
        if (lostRace) {
            return res.status(409).json({ success: false, error: 'Someone just bought this item. Please check the available stock and try again.' });
        }
        if (error?.expose) {
            return res.status(400).json({ success: false, error: error.message });
        }
        console.error('createSale failed:', error);
        res.status(400).json({ success: false, error: 'Could not place the order. Please check the details and try again.' });
    } finally {
        session.endSession();
    }
};

const MAX_SALES_PAGE = 500;
exports.getSales = async (req, res) => {
    try {
        const page = Math.max(1, parseInt(req.query.page) || 1);
        const lightweight = req.query.lightweight === 'true';
        // view=revenue: what Store Revenue aggregates (items + payment mode), no populates
        const revenueView = req.query.view === 'revenue';
        // limit 0 = every row, kept only for the lean views (revenue / lightweight totals need the
        // whole year). The populated full list is always paged: at most MAX_SALES_PAGE per answer.
        let limit = Math.min(MAX_SALES_PAGE, Math.max(0, parseInt(req.query.limit) || 0));
        if (limit === 0 && !revenueView && !lightweight) limit = MAX_SALES_PAGE;
        const skip = (page - 1) * limit;
        const year = parseInt(req.query.year) || 0;
        if (year && (year < 2000 || year > 2100)) {
            return res.status(400).json({ success: false, field: 'year', error: 'Year must be a 4-digit year.' });
        }

        // Build query filter
        const query = {};
        let yearRange = null;
        if (year > 0) {
            // IST year (server runs in UTC)
            yearRange = istYearRange(year);
            query.createdAt = { $gte: yearRange.start, $lte: yearRange.end };
        }

        // Build query chain
        // Revenue belongs to the date money was received (SalePayment.paymentDate), not the
        // order date: also include older sales that received a payment during this year.
        if (revenueView && yearRange) {
            const paidSaleIds = await SalePayment.distinct('sale', {
                paymentDate: { $gte: yearRange.start, $lte: yearRange.end }
            });
            delete query.createdAt;
            query.$or = [
                { createdAt: { $gte: yearRange.start, $lte: yearRange.end } },
                { _id: { $in: paidSaleIds } }
            ];
        }
        let salesQuery = StoreSale.find(query);

        if (revenueView) {
            salesQuery = salesQuery.select(
                'createdAt paidAmount paymentStatus orderStatus totalAmount paymentMode ' +
                'member guestDetails.name ' + // so Recent Sales can show the buyer, not always "GUEST"
                'items.product items.productName items.categoryId items.categoryName items.priceAtSale items.quantity'
            ).populate('member', 'name');
        } else if (!lightweight) {
            salesQuery = salesQuery
                .populate('member', 'name email photo')
                .populate('items.product', 'name');
        } else {
            // PERF: Reports only needs these fields for aggregation — skip all nested items/guest data
            salesQuery = salesQuery.select('createdAt paidAmount paymentStatus orderStatus totalAmount');
        }
        
        salesQuery = salesQuery.sort({ createdAt: -1 });

        if (limit > 0) {
            salesQuery = salesQuery.skip(skip).limit(limit);
        }

        // Count only when paginating (limit 0 = all rows, so total = rows returned),
        // and in parallel with the page query instead of before it
        const [sales, countedTotal] = await Promise.all([
            salesQuery.lean(),
            limit > 0 ? StoreSale.countDocuments(query) : Promise.resolve(null)
        ]);
        const totalSales = countedTotal ?? sales.length;

        if (revenueView && sales.length > 0) {
            // Attach each sale's payments so clients can bucket partial payments by their date
            const payments = await SalePayment.find({ sale: { $in: sales.map(x => x._id) } })
                .select('sale amount paymentMode paymentDate')
                .lean();
            const bySale = new Map();
            for (const p of payments) {
                const k = String(p.sale);
                if (!bySale.has(k)) bySale.set(k, []);
                bySale.get(k).push({ amount: p.amount, paymentMode: p.paymentMode, paymentDate: p.paymentDate });
            }
            for (const sale of sales) sale.payments = bySale.get(String(sale._id)) || [];
        }

        res.status(200).json({
            success: true,
            data: sales,
            pagination: {
                total: totalSales,
                page,
                limit,
                pages: limit > 0 ? Math.ceil(totalSales / limit) : 1
            }
        });
    } catch (error) {
        logger.error('getSales Error: %s', error.message);
        res.status(400).json({ success: false, error: error.message });
    }
};

const { settleOpenPaymentsManually } = require('../services/paymentService');
const { normalizePhone, normalizeEmail } = require('../utils/contact');

exports.addPayment = async (req, res) => {
    const session = await mongoose.startSession();
    session.startTransaction();

    try {
        const { saleId, paymentMode, notes } = req.body;
        // Coerce + validate: a string "500" used to concatenate (paidAmount += "500")
        const amount = Number(req.body.amount);
        if (!Number.isFinite(amount) || amount <= 0) {
            throw new Error('Payment amount must be a positive number');
        }
        if (amount > 10000000) throw new Error('Payment amount is too large');
        if (!['cash', 'online'].includes(paymentMode)) throw new Error('Payment mode must be cash or online');
        if (notes !== undefined && notes !== null && (typeof notes !== 'string' || notes.length > 500)) {
            throw new Error('Notes must be text of at most 500 characters');
        }
        if (typeof saleId !== 'string' || !mongoose.Types.ObjectId.isValid(saleId)) throw new Error('Invalid sale id');

        const sale = await StoreSale.findById(saleId).populate('member').session(session);
        if (!sale) throw new Error('Sale not found');
        if (sale.orderStatus === 'cancelled') {
            throw new Error('Cannot add a payment to a cancelled sale');
        }

        const toPaise = (n) => Math.round(Number(n) * 100);
        const remainingBalance = (toPaise(sale.totalAmount) - toPaise(sale.paidAmount)) / 100;
        if (toPaise(amount) > toPaise(remainingBalance)) {
            throw new Error(`Payment exceeds remaining balance of ₹${remainingBalance}`);
        }

        // Add Payment Record
        await SalePayment.create([{
            sale: saleId,
            amount,
            paymentMode,
            notes,
            // Who took the money
            receivedBy: (req.user && req.user.name) || 'Admin',
            receivedById: actorOf(req)?.id
        }], { session });

        // Update Sale Totals
        sale.paidAmount = (toPaise(sale.paidAmount) + toPaise(amount)) / 100;
        await sale.save({ session });

        // Fully paid by hand: close any open online order for this sale (no double credit)
        if (sale.paidAmount >= sale.totalAmount) {
            await settleOpenPaymentsManually({ sale: sale._id }, 'store_paid_manually', session);
        }

        await session.commitTransaction();

        // Email only after the payment is durably committed (never inside the transaction)
        const customerEmail = sale.member ? sale.member.email : sale.guestDetails?.email;
        const customerName = sale.member ? sale.member.name : sale.guestDetails?.name;

        if (customerEmail) runInBackground('store payment email', async () => {
            try {
                if (sale.balanceAmount > 0) {
                    await sendEmail({
                        email: customerEmail,
                        subject: 'Payment Received Update - {{GYM_NAME}} Store',
                        html: createStoreBalanceEmail(sale, customerName)
                    });
                } else {
                    // Fetch full sale with populated items for the success email
                    const fullSale = await StoreSale.findById(sale._id).populate('items.product');
                    await sendEmail({
                        email: customerEmail,
                        subject: 'Purchase Successful - {{GYM_NAME}} Store 🎉',
                        html: createStorePurchaseSuccessEmail(fullSale, customerName)
                    });
                }
            } catch (mailError) {
                logger.error('Failed to send store payment email: %s', mailError.message);
            }
        });

        clearBalanceCaches(); // store balances shown in the members list changed
        res.status(200).json({ success: true, data: sale });

    } catch (error) {
        if (session.inTransaction()) await session.abortTransaction();
        res.status(400).json({ success: false, error: error.message });
    } finally {
        session.endSession();
    }
};

exports.approveSale = async (req, res) => {
    try {
        const sale = await StoreSale.findById(req.params.id);
        if (!sale) throw new Error('Sale not found');

        // Check if fully paid
        if (sale.paymentStatus !== 'paid') {
            throw new Error(`Cannot approve sale. Payment is not fully completed (Current status: ${sale.paymentStatus})`);
        }

        sale.orderStatus = 'confirmed';
        await sale.save();
        await settleOpenPaymentsManually({ sale: sale._id }, 'store_sale_approved');

        clearBalanceCaches(); // store balances shown in the members list changed
        res.status(200).json({ success: true, data: sale });
    } catch (error) {
        res.status(400).json({ success: false, error: error.message });
    }
};

exports.rejectSale = async (req, res) => {
    const session = await mongoose.startSession();
    session.startTransaction();

    try {
        const sale = await StoreSale.findById(req.params.id).session(session);
        if (!sale) throw new Error('Sale not found');

        if (sale.orderStatus === 'cancelled') throw new Error('Sale is already cancelled');
        if (sale.paymentStatus === 'paid' || (sale.paidAmount || 0) > 0) {
            throw new Error('Cannot reject an order that has already received payment.');
        }

        // Restore Stock
        for (const item of sale.items) {
            await Product.findByIdAndUpdate(item.product, {
                $inc: { stockQuantity: item.quantity }
            }, { session });
        }

        sale.orderStatus = 'cancelled';
        await sale.save({ session });

        // Its open online order must not be able to "pay" (and re-confirm) a cancelled sale
        const Payment = require('../models/Payment');
        await Payment.updateMany(
            { sale: sale._id, status: { $in: ['created', 'expired', 'failed'] } },
            { $set: { status: 'cancelled', 'meta.cancelledReason': 'sale_cancelled', 'meta.cancelledAt': new Date() } },
            { session }
        );

        await session.commitTransaction();
        clearBalanceCaches(); // store balances shown in the members list changed
        clearStoreCache(); // stock restored
        res.status(200).json({ success: true, data: sale });
    } catch (error) {
        if (session.inTransaction()) await session.abortTransaction();
        res.status(400).json({ success: false, error: error.message });
    } finally {
        session.endSession();
    }
};
