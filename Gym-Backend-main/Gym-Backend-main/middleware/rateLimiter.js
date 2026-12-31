// Simple in-memory rate limiter
// For production, consider using Redis-based rate limiting

const { clientKey } = require('../utils/clientIp');

// Entries live for the whole window, so a key must stay small whatever the caller sends:
// anything long (a giant "email" in the body) is replaced by its hash
const crypto = require('crypto');
const limiterKey = (prefix, rawKey) => {
  const raw = String(rawKey);
  return raw.length <= 100 ? `${prefix}:${raw}` : `${prefix}:#${crypto.createHash('sha256').update(raw).digest('hex')}`;
};

const rateLimitMap = new Map();

const cleanupInterval = 60 * 1000; // Clean up every minute

// Cleanup old entries periodically
setInterval(() => {
  const now = Date.now();
  for (const [key, value] of rateLimitMap.entries()) {
    if (now > value.resetTime) {
      rateLimitMap.delete(key);
    }
  }
}, cleanupInterval).unref(); // never keeps the process alive (clean shutdown, tests)

/**
 * Rate limiting middleware
 * @param {Object} options - Rate limit options
 * @param {number} options.windowMs - Time window in milliseconds
 * @param {number} options.max - Maximum number of requests per window
 * @param {string} options.message - Error message
 * @param {Function} options.keyGenerator - Function to generate rate limit key
 */
const rateLimit = (options = {}) => {
  const {
    windowMs = 15 * 60 * 1000, // 15 minutes default
    max = 100, // 100 requests per window
    message = 'Too many requests from this IP, please try again later.',
    prefix = 'rl',
    keyGenerator = (req) => clientKey(req),
    skipSuccessfulRequests = false // count only answers >= 400 (e.g. wrong PINs)
  } = options;

  return (req, res, next) => {
    const key = limiterKey(prefix, keyGenerator(req));
    const now = Date.now();

    // Get or create rate limit entry
    let rateLimitInfo = rateLimitMap.get(key);

    if (!rateLimitInfo || now > rateLimitInfo.resetTime) {
      // Create new entry or reset expired one
      rateLimitInfo = {
        count: 0,
        resetTime: now + windowMs
      };
      rateLimitMap.set(key, rateLimitInfo);
    }

    // Increment count
    rateLimitInfo.count++;
    if (skipSuccessfulRequests) {
      const entry = rateLimitInfo;
      res.on('finish', () => { if (res.statusCode < 400) entry.count = Math.max(0, entry.count - 1); });
    }

    // Set rate limit headers
    res.setHeader('X-RateLimit-Limit', max);
    res.setHeader('X-RateLimit-Remaining', Math.max(0, max - rateLimitInfo.count));
    res.setHeader('X-RateLimit-Reset', new Date(rateLimitInfo.resetTime).toISOString());

    // Check if limit exceeded
    if (rateLimitInfo.count > max) {
      return res.status(429).json({
        status: 'error',
        message,
        retryAfter: Math.ceil((rateLimitInfo.resetTime - now) / 1000)
      });
    }

    next();
  };
};

// Login/OTP limits are keyed by IP *and* email. Keying by email alone let anyone lock the
// real admin out just by spamming their address from elsewhere.
const ipOf = (req) => clientKey(req);
const ipEmailKey = (req) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  return `${ipOf(req)}|${email}`;
};

// Specific rate limiters for different routes
exports.apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // 100 requests per 15 minutes
  message: 'Too many API requests, please try again later.'
});

exports.authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5, // 5 wrong passwords per 15 minutes
  prefix: 'auth_login',
  message: 'Too many login attempts, please try again later.',
  keyGenerator: ipEmailKey,
  // Only wrong passwords count: an owner signing in on phone, desk PC and tablet is never locked out
  skipSuccessfulRequests: true
});

exports.strictAuthLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 10, // 10 attempts per hour
  prefix: 'auth_strict',
  message: 'Too many authentication attempts. Please try again after an hour.',
  keyGenerator: ipEmailKey
});

exports.contactFormLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 15,
  prefix: 'contact_form',
  message: 'Too many contact inquiries from this network. Please wait a few minutes.',
  keyGenerator: (req) => clientKey(req)
});

// Online join form: each join sends a welcome on WhatsApp and email in the gym's name, so a
// small allowance per network keeps it from being used to message strangers
exports.joinFormLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  prefix: 'join_form',
  message: 'Too many sign-ups from this network. Please wait a while, or ask at the front desk.',
  keyGenerator: (req) => clientKey(req)
});

// Member app sign-in: failed attempts per address (spraying many numbers). Its own bucket, so
// it never blocks the entrance kiosk.
exports.memberLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  prefix: 'member_login',
  skipSuccessfulRequests: true,
  message: 'Too many wrong sign-ins from this network. Please wait 15 minutes.'
});

// "Forgot PIN" code requests per address, whatever the number
exports.memberPinIpLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 30,
  prefix: 'member_pin_ip',
  message: 'Too many attempts from this network. Please try again later or ask reception.'
});

// Member "forgot PIN" code requests and code checks, per IP + phone number
exports.memberPinLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  prefix: 'member_pin',
  message: 'Too many attempts. Please try again after an hour or ask reception for a new PIN.',
  keyGenerator: (req) => `${ipOf(req)}|${String(req.body?.phone || '').replace(/\D/g, '').slice(-10)}`
});

exports.checkInLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 60, // 60 check-in punches per minute per IP (plenty for high rush hour at entrance)
  prefix: 'checkin',
  message: 'Too many check-in requests. Please wait a moment and try again.'
});

// Pairing a kiosk: a 6-digit code that also locks after 5 wrong tries. This stops a
// script from asking for new tries over and over from one address.
exports.kioskPairLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  prefix: 'kiosk_pair',
  message: 'Too many tries. Wait a few minutes, then ask staff for a new code.'
});

exports.aiCoachLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 30, // per signed-in member so shared gym Wi-Fi never blocks other members or multi-turn chat
  prefix: 'ai_coach',
  message: 'AI Coach cooldown active. Please wait a few minutes before asking again.',
  keyGenerator: (req) => String(req.member?._id || ipOf(req))
});

// Also export the rateLimit function for custom usage
exports.rateLimit = rateLimit;
exports.limiterKey = limiterKey;

