const mongoose = require('mongoose');

const ExpenseSchema = new mongoose.Schema({
    title: {
        type: String,
        required: [true, 'Please provide an expense title'],
        trim: true
    },
    amount: {
        type: Number,
        required: [true, 'Please provide an amount'],
        min: [0.01, 'Enter an amount above ₹0']
    },
    category: {
        type: String,
        enum: ['Rent', 'Utilities', 'Salaries', 'Maintenance', 'Equipment', 'Marketing', 'Other'],
        default: 'Other',
        required: true
    },
    date: {
        type: Date,
        default: Date.now,
        required: true
    },
    paymentMethod: {
        type: String,
        enum: ['Cash', 'Online'],
        default: 'Cash'
    },
    description: {
        type: String,
        trim: true
    },
    // '<staff>|<month>' for salaries synced from staff attendance (unique, see index)
    payrollKey: {
        type: String,
        default: undefined
    }
}, { timestamps: true });

// Add Indexes for performance and scalability
ExpenseSchema.index({ date: -1 });
// Set only for salaries synced from staff attendance: one per staff member per month
ExpenseSchema.index({ payrollKey: 1 }, { unique: true, partialFilterExpression: { payrollKey: { $type: 'string' } } });
ExpenseSchema.index({ category: 1 });

module.exports = mongoose.model('Expense', ExpenseSchema);
