const mongoose = require('mongoose');

// A malformed id in the URL is the caller's mistake: answer 400 instead of letting the
// database throw (most handlers turn that into a 500 "server error").
const validIdParam = (req, res, next, value) => {
  if (mongoose.Types.ObjectId.isValid(value) && String(new mongoose.Types.ObjectId(value)) === String(value).toLowerCase()) {
    return next();
  }
  return res.status(400).json({ status: 'error', success: false, message: 'That link or id is not valid.' });
};

// Attach the check to every ObjectId route parameter a router uses
const guardIds = (router, names = ['id', 'userId', 'planId']) => {
  names.forEach((name) => router.param(name, validIdParam));
  return router;
};

module.exports = { validIdParam, guardIds };
