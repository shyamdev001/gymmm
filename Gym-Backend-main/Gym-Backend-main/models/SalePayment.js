const mongoose = require('mongoose');

const SalePaymentSchema = new mongoose.Schema({
    sale: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'StoreSale',
        required: true
    },
    amount: {
        type: Number,
        required: true,
        min: 0
    },
    paymentMode: {
        type: String,
        enum: ['cash', 'online'], // Matching your Gym Payment modes (GPay/Cash)
        required: true
    },
    transactionId: {
        type: String,
        trim: true
    },
    paymentDate: {
        type: Date,
        default: Date.now
    },
    receivedBy: {
        // Name of the staff member who took the money ("System" for online payments)
        type: String,
        default: 'Admin'
    },
    receivedById: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin' },
    notes: String
}, { timestamps: true });

// Payments are looked up per sale; ledger views sort by date
SalePaymentSchema.index({ sale: 1, paymentDate: -1 });
SalePaymentSchema.index({ paymentDate: -1 });

module.exports = mongoose.model('SalePayment', SalePaymentSchema);
