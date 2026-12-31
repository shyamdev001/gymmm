const mongoose = require('mongoose');
const PTPackage = require('../models/PTPackage');
const Admin = require('../models/Admin');
const User = require('../models/User');

exports.listPackages = async (req, res) => {
  try {
    const query = {};
    if (req.user && req.user.staffRole === 'trainer') {
      query.trainer = req.user.id;
    } else if (req.query.trainerId && mongoose.Types.ObjectId.isValid(req.query.trainerId)) {
      query.trainer = req.query.trainerId;
    }
    if (req.query.userId && mongoose.Types.ObjectId.isValid(req.query.userId)) {
      query.user = req.query.userId;
    }
    if (req.query.status && ['active', 'completed', 'cancelled'].includes(req.query.status)) {
      query.status = req.query.status;
    } else {
      query.status = { $ne: 'cancelled' }; // deleted (cancelled) packages are hidden unless asked for
    }

    const items = await PTPackage.find(query)
      .populate('user', 'name phone plan')
      .populate('trainer', 'name email')
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();

    res.json({ status: 'success', data: items });
  } catch (err) {
    console.error('listPackages error:', err);
    res.status(500).json({ status: 'error', message: 'Failed to load PT packages' });
  }
};

exports.createPackage = async (req, res) => {
  try {
    const { userId, trainerId, packageName, totalSessions, price, paymentMode } = req.body || {};
    let { commissionPct } = req.body || {};
    // A trainer selling themselves a package (any price, 100 % commission) was paid out with
    // nothing collected. The desk sells packages; only money staff pick the commission.
    if (req.user?.staffRole === 'trainer') {
      return res.status(403).json({ status: 'error', message: 'Ask the front desk to add the PT package.' });
    }
    if (!require('../middleware/auth').canHandleMoney(req.user)) commissionPct = undefined;
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ status: 'error', message: 'Valid member is required' });
    }
    if (!mongoose.Types.ObjectId.isValid(trainerId)) {
      return res.status(400).json({ status: 'error', message: 'Valid trainer is required' });
    }
    const sessions = Number(totalSessions);
    const amount = Number(price);
    const comm = commissionPct === undefined || commissionPct === '' ? 40 : Number(commissionPct);
    if (!Number.isInteger(sessions) || sessions < 1 || sessions > 500) {
      return res.status(400).json({ status: 'error', message: 'Total sessions must be a whole number from 1 to 500' });
    }
    if (!Number.isFinite(amount) || amount < 0 || amount > 1000000) {
      return res.status(400).json({ status: 'error', field: 'price', message: 'Price must be between 0 and 1000000' });
    }
    if (packageName !== undefined && packageName !== null && typeof packageName !== 'string') {
      return res.status(400).json({ status: 'error', field: 'packageName', message: 'Package name must be text' });
    }
    if (paymentMode !== undefined && paymentMode !== '' && !['cash', 'online'].includes(paymentMode)) {
      return res.status(400).json({ status: 'error', field: 'paymentMode', message: 'Payment mode must be cash or online' });
    }
    if (!Number.isFinite(comm) || comm < 0 || comm > 100) {
      return res.status(400).json({ status: 'error', message: 'Commission % must be between 0 and 100' });
    }

    const [member, trainer] = await Promise.all([
      User.exists({ _id: userId, isDeleted: { $ne: true } }),
      Admin.exists({ _id: trainerId, role: 'trainer', isActive: { $ne: false } }),
    ]);
    if (!member) return res.status(404).json({ status: 'error', message: 'Member not found' });
    if (!trainer) return res.status(404).json({ status: 'error', message: 'Active trainer not found' });

    const doc = await PTPackage.create({
      user: userId,
      trainer: trainerId,
      packageName: String(packageName || `${sessions} Sessions PT`).trim().slice(0, 100),
      totalSessions: sessions,
      price: amount,
      commissionPct: comm,
      paymentMode: paymentMode === 'online' ? 'online' : 'cash',
    });

    const populated = await PTPackage.findById(doc._id)
      .populate('user', 'name phone plan')
      .populate('trainer', 'name email')
      .lean();

    res.status(201).json({ status: 'success', data: populated });
  } catch (err) {
    console.error('createPackage error:', err);
    res.status(500).json({ status: 'error', message: 'Failed to create PT package' });
  }
};

const PUNCH_GUARD_MS = 2 * 60 * 1000;

exports.punchSession = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ status: 'error', message: 'Invalid package ID' });
    }

    // A double tap (or a retry on a slow network) must not burn a second session
    const now = new Date();
    const filter = {
      _id: id,
      status: 'active',
      $expr: { $lt: ['$usedSessions', '$totalSessions'] },
      $or: [{ lastPunchAt: null }, { lastPunchAt: { $lte: new Date(now.getTime() - PUNCH_GUARD_MS) } }],
    };
    if (req.user && req.user.staffRole === 'trainer') {
      filter.trainer = req.user.id;
    }

    const updated = await PTPackage.findOneAndUpdate(
      filter,
      {
        $inc: { usedSessions: 1 },
        $set: { lastPunchAt: now },
        $push: {
          sessionsLog: {
            punchedAt: now,
            punchedBy: req.user.id,
            note: typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 200) : '',
          },
        },
      },
      { new: true }
    );

    if (!updated) {
      const { $or: _guard, ...base } = filter;
      const recent = await PTPackage.exists({ ...base, lastPunchAt: { $gt: new Date(now.getTime() - PUNCH_GUARD_MS) } });
      if (recent) {
        return res.status(409).json({ status: 'error', message: 'A session was punched just now for this package. Wait 2 minutes to punch another.' });
      }
      return res.status(400).json({ status: 'error', message: 'Package not found, already completed, or not assigned to you.' });
    }

    if (updated.usedSessions >= updated.totalSessions && updated.status !== 'completed') {
      updated.status = 'completed';
      await updated.save();
    }

    const populated = await PTPackage.findById(updated._id)
      .populate('user', 'name phone plan')
      .populate('trainer', 'name email')
      .lean();

    res.json({ status: 'success', data: populated });
  } catch (err) {
    console.error('punchSession error:', err);
    res.status(500).json({ status: 'error', message: 'Failed to punch PT session' });
  }
};

const IST_OFFSET_MS = 5.5 * 3600 * 1000;

/**
 * PT money taken in a year, one row per package sold (cancelled ones excluded), for the
 * Reports / Expenses takings. GET /api/pt/commissions?view=sales&year=YYYY
 * Dated by startedAt (the day it was sold), in IST.
 */
const getPtSales = async (req, res) => {
  const nowIst = new Date(Date.now() + IST_OFFSET_MS);
  const year = req.query.year !== undefined ? Number(req.query.year) : nowIst.getUTCFullYear();
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    return res.status(400).json({ status: 'error', message: 'Year must be a 4-digit year.' });
  }
  const startUtc = new Date(Date.UTC(year, 0, 1) - IST_OFFSET_MS);
  const endUtc = new Date(Date.UTC(year + 1, 0, 1) - IST_OFFSET_MS);
  const rows = await PTPackage.find({ status: { $ne: 'cancelled' }, startedAt: { $gte: startUtc, $lt: endUtc } })
    .select('startedAt price paymentMode')
    .sort({ startedAt: 1 })
    .lean();
  res.json({
    status: 'success',
    year,
    data: rows.map((r) => ({ _id: r._id, date: r.startedAt, amount: r.price || 0, paymentMode: r.paymentMode })),
  });
};

exports.getCommissionSummary = async (req, res) => {
  try {
    if (req.query.view === 'sales') return await getPtSales(req, res);
    const nowIst = new Date(Date.now() + 5.5 * 3600 * 1000);
    const month = req.query.month !== undefined ? Number(req.query.month) : nowIst.getUTCMonth();
    const year = req.query.year !== undefined ? Number(req.query.year) : nowIst.getUTCFullYear();
    // month is 0-11; a bad value used to build an Invalid Date and fail the whole report (500)
    if (!Number.isInteger(month) || month < 0 || month > 11 || !Number.isInteger(year) || year < 2000 || year > 2100) {
      return res.status(400).json({ status: 'error', message: 'Month must be 0-11 and year a 4-digit year.' });
    }

    const startUtc = new Date(Date.UTC(year, month, 1) - 5.5 * 3600 * 1000);
    const endUtc = new Date(Date.UTC(year, month + 1, 1) - 5.5 * 3600 * 1000);

    const rows = await PTPackage.aggregate([
      { $match: { status: { $ne: 'cancelled' }, startedAt: { $gte: startUtc, $lt: endUtc } } },
      {
        $group: {
          _id: '$trainer',
          packagesSold: { $sum: 1 },
          totalRevenue: { $sum: '$price' },
          totalCommission: { $sum: { $divide: [{ $multiply: ['$price', '$commissionPct'] }, 100] } },
          sessionsUsed: { $sum: '$usedSessions' },
        },
      },
    ]);

    const trainerIds = rows.map((r) => r._id);
    const trainers = await Admin.find({ _id: { $in: trainerIds } }).select('name email').lean();
    const tMap = new Map(trainers.map((t) => [String(t._id), t]));

    const data = rows.map((r) => {
      const t = tMap.get(String(r._id));
      return {
        trainerId: r._id,
        trainerName: t?.name || t?.email || 'Trainer',
        packagesSold: r.packagesSold,
        totalRevenue: Math.round(r.totalRevenue),
        totalCommission: Math.round(r.totalCommission),
        sessionsUsed: r.sessionsUsed,
      };
    }).sort((a, b) => b.totalCommission - a.totalCommission);

    res.json({ status: 'success', month, year, data });
  } catch (err) {
    console.error('getCommissionSummary error:', err);
    res.status(500).json({ status: 'error', message: 'Failed to load commission summary' });
  }
};

exports.deletePackage = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ status: 'error', message: 'Invalid package ID' });
    }
    // Soft delete: mark cancelled (kept for audit; lists and revenue leave it out)
    const deleted = await PTPackage.findOneAndUpdate(
      { _id: id, status: { $ne: 'cancelled' } },
      { $set: { status: 'cancelled', cancelledAt: new Date(), cancelledBy: mongoose.Types.ObjectId.isValid(req.user?.id) ? req.user.id : null } },
      { new: true }
    );
    if (!deleted) return res.status(404).json({ status: 'error', message: 'Package not found' });
    res.json({ status: 'success', message: 'PT package deleted' });
  } catch (err) {
    console.error('deletePackage error:', err);
    res.status(500).json({ status: 'error', message: 'Failed to delete PT package' });
  }
};
