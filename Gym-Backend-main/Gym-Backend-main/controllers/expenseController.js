const Expense = require('../models/Expense');
const logger = require('../utils/logger');
const { istMonthRange, istYearRange } = require('../utils/formatters');
const v = require('../utils/validate');

const CATEGORIES = Expense.schema.path('category').enumValues;

// @desc    Add a new expense
// @route   POST /api/expenses
// @access  Private
exports.addExpense = async (req, res) => {
    try {
        const body = req.body || {};
        const expense = await Expense.create({
            title: v.text(body.title, 'title', { label: 'Title', max: 120, required: true, oneLine: true }),
            amount: v.num(body.amount, 'amount', { label: 'Amount', min: 0.01, max: 10000000, required: true }),
            category: v.oneOf(body.category, 'category', CATEGORIES, { label: 'Category' }),
            // Spends are booked when they happen: not before 2000, at most a month ahead (rent paid early)
            date: v.businessDate(body.date, 'date', { label: 'Expense date', aheadDays: 31 }),
            paymentMethod: v.oneOf(body.paymentMethod, 'paymentMethod', ['Cash', 'Online'], { label: 'Payment method' }),
            description: v.text(body.description, 'description', { label: 'Description', max: 1000 })
        });

        res.status(201).json({
            status: 'success',
            data: {
                expense
            }
        });
    } catch (error) {
        if (v.sendInputError(res, error)) return;
        res.status(400).json({
            status: 'fail',
            message: error.message
        });
    }
};

// @desc    Get all expenses (can filter by month and year)
// @route   GET /api/expenses
// @access  Private
exports.getExpenses = async (req, res) => {
    try {
        const { month, year } = req.query;
        let query = {};

        // IST calendar boundaries (the server runs in UTC; the gym's month starts at
        // 00:00 IST) through the last millisecond (.999) of the period.
        // month is 0-indexed (0 = Jan, 11 = Dec).
        const y = parseInt(year, 10);
        const m = parseInt(month, 10);
        if (month !== undefined && year && Number.isInteger(y) && Number.isInteger(m) && m >= 0 && m <= 11) {
            const { start, end } = istMonthRange(y, m);
            query.date = { $gte: start, $lte: end };
        } else if (year && Number.isInteger(y)) {
            const { start, end } = istYearRange(y);
            query.date = { $gte: start, $lte: end };
        }

        // Read-only list → plain objects (no Mongoose document hydration)
    const expenses = await Expense.find(query).sort({ date: -1 }).lean();

        res.status(200).json({
            status: 'success',
            results: expenses.length,
            data: {
                expenses
            }
        });
    } catch (error) {
        res.status(400).json({
            status: 'fail',
            message: error.message
        });
    }
};

// @desc    Delete an expense
// @route   DELETE /api/expenses/:id
// @access  Private
exports.deleteExpense = async (req, res) => {
    try {
        const removed = await Expense.findByIdAndDelete(req.params.id);
        if (!removed) {
            return res.status(404).json({ status: 'fail', message: 'That expense was already deleted.' });
        }

        res.status(200).json({
            status: 'success',
            data: null
        });
    } catch (error) {
        res.status(400).json({
            status: 'fail',
            message: error.message
        });
    }
};
