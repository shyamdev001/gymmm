const mongoose = require('mongoose');

// Named atomic sequences (e.g. 'receipt'): next value via findOneAndUpdate + $inc, upsert.
const CounterSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  seq: { type: Number, default: 0 }
}, { versionKey: false });

module.exports = mongoose.models.Counter || mongoose.model('Counter', CounterSchema);
