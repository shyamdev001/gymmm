const jwt = require('jsonwebtoken');
const { maskEmail } = require('../utils/contact');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const Admin = require('../models/Admin');
const { clientKey } = require('../utils/clientIp');
const { istDateString } = require('../utils/formatters');

// Password reset codes: per account per India day
const OTP_CODES_PER_DAY = 5;
const OTP_FAILURES_PER_DAY = 10;
const OTP_INVALID_MSG = 'That code is not valid or has expired. Check it, or request a new one.';
const { invalidateAdminCache } = require('../middleware/auth');
// Loaded on first use: pdfkit + fonts add ~0.8s to every serverless cold start
const { sendEmail, createPasswordResetOTPEmail } = require('../services/emailService');
const { getSettings } = require('../utils/formatters');
const { resolveEffectivePermissions } = require('../utils/permissions');

// Cache for storing failed login attempts
const loginAttempts = new Map();
const MAX_LOGIN_ATTEMPTS = 5;
const LOGIN_TIMEOUT = 15 * 60 * 1000; // 15 minutes

// Across ALL addresses: after many failures on one account within an hour, every further
// attempt is answered more slowly (up to 10 s). Never a hard lock, so an attacker can't
// lock the owner out, but rotating addresses no longer gives unlimited fast guesses.
const emailFailures = new Map();
const EMAIL_WINDOW = 60 * 60 * 1000;
const EMAIL_FREE_FAILURES = 20;
const noteEmailFailure = (email) => {
  const now = Date.now();
  const cur = emailFailures.get(email);
  if (!cur || now - cur.first > EMAIL_WINDOW) emailFailures.set(email, { count: 1, first: now });
  else cur.count += 1;
};
const slowDownIfTargeted = async (email) => {
  const cur = emailFailures.get(email);
  if (!cur || Date.now() - cur.first > EMAIL_WINDOW || cur.count < EMAIL_FREE_FAILURES) return;
  const ms = Math.min(500 * 2 ** (cur.count - EMAIL_FREE_FAILURES), 10000);
  await new Promise((r) => setTimeout(r, ms));
};
// Forget stale entries so the maps can't grow without bound
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of loginAttempts) if (now - v.timestamp > LOGIN_TIMEOUT) loginAttempts.delete(k);
  for (const [k, v] of emailFailures) if (now - v.first > EMAIL_WINDOW) emailFailures.delete(k);
}, 10 * 60 * 1000).unref();

exports.login = async (req, res) => {
  try {
    const { password } = req.body;
    // Normalize so case variants share one lockout counter
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';

    // Check if email and password exist
    // Text only: an object/array password used to crash bcrypt (500)
    if (!email || typeof password !== 'string' || !password) {
      return res.status(400).json({
        status: 'error',
        message: 'Please provide email and password'
      });
    }
    if (email.length > 254 || password.length > 128) {
      return res.status(401).json({ status: 'error', message: 'Incorrect email or password' });
    }

    // Lockout is per email AND network address, so someone else failing on purpose
    // cannot lock the real owner out (the IP-wide login limiter still applies).
    const attemptKey = `${email}|${clientKey(req)}`;
    await slowDownIfTargeted(email);

    // Check for too many failed attempts
    const attempts = loginAttempts.get(attemptKey) || { count: 0, timestamp: Date.now() };
    if (attempts.count >= MAX_LOGIN_ATTEMPTS) {
      const timeElapsed = Date.now() - attempts.timestamp;
      if (timeElapsed < LOGIN_TIMEOUT) {
        return res.status(429).json({
          status: 'error',
          message: 'Too many failed attempts. Please try again later.'
        });
      } else {
        loginAttempts.delete(attemptKey);
      }
    }

    // Find admin and explicitly select the password field
    const admin = await Admin.findOne({ email }).select('+password');

    if (!admin) {
      // Increment failed attempts
      noteEmailFailure(email);
      loginAttempts.set(attemptKey, {
        count: (attempts.count || 0) + 1,
        timestamp: Date.now()
      });

      return res.status(401).json({
        status: 'error',
        message: 'Incorrect email or password'
      });
    }

    // Compare passwords using the instance method
    const isPasswordCorrect = await admin.correctPassword(password, admin.password);

    if (!isPasswordCorrect) {
      // Increment failed attempts
      noteEmailFailure(email);
      loginAttempts.set(attemptKey, {
        count: (attempts.count || 0) + 1,
        timestamp: Date.now()
      });

      return res.status(401).json({
        status: 'error',
        message: 'Incorrect email or password'
      });
    }

    // Disabled staff accounts can't sign in (checked after the password so it doesn't reveal accounts)
    if (admin.isActive === false) {
      return res.status(403).json({
        status: 'error',
        message: 'This staff account has been disabled. Contact the gym owner.'
      });
    }

    // Clear failed attempts on successful login
    loginAttempts.delete(attemptKey);
    emailFailures.delete(email);
    Admin.updateOne({ _id: admin._id }, { $set: { lastLoginAt: new Date() } }).catch(() => {});

    // If everything ok, send token to client (and the httpOnly cookie)
    const token = startStaffSession(res, admin);

    // Also send token in response body for client-side storage
    const staffRole = ['receptionist', 'trainer'].includes(admin.role) ? admin.role : 'owner';
    const settingsDoc = await getSettings();
    const permissions = resolveEffectivePermissions({ ...admin.toObject(), role: staffRole }, settingsDoc);

    res.status(200).json({
      status: 'success',
      token,
      staff: {
        id: admin._id,
        name: admin.name || '',
        email: admin.email,
        role: staffRole,
        permissions
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({
      status: 'error',
      message: 'An error occurred during login'
    });
  }
};

/**
 * Sign a staff session token for the admin's current tokenVersion and set it as the httpOnly
 * cookie. Used by sign-in and when the signed-in person changes their own password (their
 * other sessions end; this one carries on with the new token).
 */
const startStaffSession = (res, admin) => {
  const token = jwt.sign(
    { id: admin._id, role: 'admin', tokenVersion: admin.tokenVersion || 0 },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '24h' }
  );
  const isProduction = process.env.NODE_ENV === 'production';
  res.cookie('token', token, {
    httpOnly: true,
    secure: isProduction, // Only send over HTTPS in production
    sameSite: isProduction ? 'none' : 'lax', // 'none' for cross-site requests in production
    maxAge: 24 * 60 * 60 * 1000, // 24 hours
    path: '/'
  });
  return token;
};
exports.startStaffSession = startStaffSession;

exports.logout = async (req, res) => {
  try {
    if (req.user && req.user.id) {
      await Admin.findByIdAndUpdate(req.user.id, { $inc: { tokenVersion: 1 } });
      invalidateAdminCache(req.user.id);
    }
    const isProduction = process.env.NODE_ENV === 'production';
    res.clearCookie('token', {
      httpOnly: true,
      secure: isProduction,
      sameSite: isProduction ? 'none' : 'lax',
      path: '/'
    });
    return res.status(200).json({
      status: 'success',
      message: 'Logged out successfully'
    });
  } catch (err) {
    return res.status(500).json({ status: 'error', message: 'Failed to logout' });
  }
};

exports.verifyToken = async (req, res) => {
  // If the middleware passes, the token is valid
  res.status(200).json({
    status: 'success',
    message: 'Token is valid',
    staff: {
      id: req.user.id,
      name: req.user.name || '',
      role: req.user.staffRole || 'owner',
      permissions: req.user.permissions
    }
  });
};

// GET /api/auth/me: who is signed in (the panel uses the role to show / hide sections)
exports.me = async (req, res) => {
  try {
    const admin = await Admin.findById(req.user.id).select('name email role permissions').lean();
    if (!admin) return res.status(404).json({ status: 'error', message: 'Account not found' });
    const staffRole = ['receptionist', 'trainer'].includes(admin.role) ? admin.role : 'owner';
    const settingsDoc = await getSettings();
    const permissions = resolveEffectivePermissions({ ...admin, role: staffRole }, settingsDoc);
    res.status(200).json({
      status: 'success',
      data: { id: admin._id, name: admin.name || '', email: admin.email, role: staffRole, permissions }
    });
  } catch (error) {
    res.status(500).json({ status: 'error', message: 'Failed to load account' });
  }
};

exports.forgotPassword = async (req, res) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';

    if (!email) {
      return res.status(400).json({
        status: 'error',
        message: 'Please provide your email address'
      });
    }

    // Find admin by email
    const admin = await Admin.findOne({ email: email.toLowerCase() });

    // Always return success message for security (don't reveal if email exists)
    if (!admin) {
      return res.status(200).json({
        status: 'success',
        message: 'If an account with that email exists, an OTP has been sent to your email.'
      });
    }

    // Respect an active lockout: requesting a fresh OTP must not reset the guess limit
    if (admin.otpLockUntil && admin.otpLockUntil > Date.now()) {
      const waitMinutes = Math.ceil((admin.otpLockUntil - Date.now()) / (60 * 1000));
      return res.status(429).json({
        status: 'error',
        message: `Too many incorrect OTP attempts. Please try again in ${waitMinutes} minute(s).`
      });
    }

    // At most OTP_CODES_PER_DAY codes per account per India day. Past that nothing is sent, and
    // the answer is the usual one (it must not tell whether the email is a staff account).
    const today = istDateString();
    if (admin.otpDay !== today) {
      admin.otpDay = today;
      admin.otpCodesToday = 0;
      admin.otpFailedToday = 0;
    }
    if ((admin.otpCodesToday || 0) >= OTP_CODES_PER_DAY) {
      console.warn(`Password reset code limit reached for ${maskEmail(admin.email)}`);
      return res.status(200).json({
        status: 'success',
        message: 'If an account with that email exists, an OTP has been sent to your email.'
      });
    }

    // Generate cryptographically secure 6-digit OTP
    const otp = crypto.randomInt(100000, 1000000).toString();
    const hashedOTP = crypto.createHash('sha256').update(otp).digest('hex');

    // Save hashed OTP and expiration (10 minutes). The new code gets its own 5 tries; the
    // day's wrong guesses (otpFailedToday) carry on.
    admin.passwordResetOTP = hashedOTP;
    admin.passwordResetOTPExpires = Date.now() + 10 * 60 * 1000; // 10 minutes
    admin.otpCodesToday = (admin.otpCodesToday || 0) + 1;
    admin.otpFailedAttempts = 0; // safe: only reached when not locked
    admin.otpLockUntil = undefined;
    // Clear old token fields if they exist
    admin.passwordResetToken = undefined;
    admin.passwordResetExpires = undefined;
    await admin.save({ validateBeforeSave: false });

    try {
      // Send email with OTP (never log OTP value in production logs)
      console.log(`📧 Sending OTP email to admin: ${maskEmail(admin.email)}`);

      await sendEmail({
        email: admin.email,
        subject: 'Password Reset OTP - {{GYM_NAME}} Admin',
        html: createPasswordResetOTPEmail(otp)
      });

      console.log(`✅ OTP email sent successfully to ${maskEmail(admin.email)}`);

      // Same words as for an unknown email, so the form can't be used to find staff emails
      res.status(200).json({
        status: 'success',
        message: 'If an account with that email exists, an OTP has been sent to your email.'
      });
    } catch (error) {
      // If email fails, clear the OTP
      admin.passwordResetOTP = undefined;
      admin.passwordResetOTPExpires = undefined;
      await admin.save({ validateBeforeSave: false });

      console.error('Error sending password reset OTP email:', error);
      return res.status(500).json({
        status: 'error',
        message: 'Error sending email. Please try again later.'
      });
    }
  } catch (error) {
    console.error('Forgot password error:', error);
    res.status(500).json({
      status: 'error',
      message: 'An error occurred. Please try again later.'
    });
  }
};

exports.verifyOTP = async (req, res) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    const rawOtp = req.body?.otp;
    const otp = (typeof rawOtp === 'string' || typeof rawOtp === 'number') ? String(rawOtp).trim() : '';

    if (!email || !otp) {
      return res.status(400).json({
        status: 'error',
        message: 'Please provide email and OTP'
      });
    }

    // Find admin by email
    const admin = await Admin.findOne({ email: email.toLowerCase() });

    // One answer for an unknown email, no code, an expired code and a wrong code, so this form
    // cannot be used to find out which emails are staff accounts
    const invalidCode = () => res.status(400).json({ status: 'error', message: OTP_INVALID_MSG });
    if (!admin) return invalidCode();

    // Check if account is locked due to too many failed OTP attempts
    if (admin.otpLockUntil && admin.otpLockUntil > Date.now()) {
      const waitMinutes = Math.ceil((admin.otpLockUntil - Date.now()) / (60 * 1000));
      return res.status(429).json({
        status: 'error',
        message: `Too many failed attempts. Please try again after ${waitMinutes} minute(s) or request a new OTP.`
      });
    }

    // Check if OTP exists and is not expired
    if (!admin.passwordResetOTP || !admin.passwordResetOTPExpires || admin.passwordResetOTPExpires < Date.now()) {
      return invalidCode();
    }

    // Hash the provided OTP to compare with stored OTP
    const hashedOTP = crypto.createHash('sha256').update(otp.toString().trim()).digest('hex');

    const MAX_ATTEMPTS = 5;
    const tooMany = () => res.status(429).json({
      status: 'error',
      message: 'Too many incorrect OTP attempts. The OTP has been invalidated. Please request a new one after 15 minutes.'
    });

    if (admin.passwordResetOTP !== hashedOTP) {
      // Count the miss atomically, and only while this code is still alive and under the
      // limit: parallel guesses can no longer slip past the 5-try lock
      const counted = await Admin.findOneAndUpdate(
        { _id: admin._id, passwordResetOTP: admin.passwordResetOTP, otpFailedAttempts: { $not: { $gte: MAX_ATTEMPTS } } },
        { $inc: { otpFailedAttempts: 1, otpFailedToday: 1 } },
        { new: true }
      );
      if (!counted) return tooMany();
      if ((counted.otpFailedToday || 0) >= OTP_FAILURES_PER_DAY) {
        // Too many wrong codes today across all codes: no more tries until tomorrow
        await Admin.updateOne(
          { _id: admin._id },
          { $unset: { passwordResetOTP: 1, passwordResetOTPExpires: 1 }, $set: { otpLockUntil: Date.now() + 24 * 60 * 60 * 1000 } }
        );
        return tooMany();
      }
      if (counted.otpFailedAttempts >= MAX_ATTEMPTS) {
        // Invalidate the code and lock for 15 minutes
        await Admin.updateOne(
          { _id: admin._id },
          { $unset: { passwordResetOTP: 1, passwordResetOTPExpires: 1 }, $set: { otpLockUntil: Date.now() + 15 * 60 * 1000 } }
        );
        return tooMany();
      }
      return invalidCode();
    }

    // OTP is valid - generate a temporary token for password reset
    const resetToken = crypto.randomBytes(32).toString('hex');
    const hashedToken = crypto.createHash('sha256').update(resetToken).digest('hex');

    // Use the code exactly once: only the request that still finds it (unexpired, under the
    // limit) gets a reset token
    const claimed = await Admin.findOneAndUpdate(
      {
        _id: admin._id,
        passwordResetOTP: hashedOTP,
        passwordResetOTPExpires: { $gt: new Date() },
        otpFailedAttempts: { $not: { $gte: MAX_ATTEMPTS } }
      },
      {
        $set: { passwordResetToken: hashedToken, passwordResetExpires: Date.now() + 10 * 60 * 1000, otpFailedAttempts: 0 },
        $unset: { passwordResetOTP: 1, passwordResetOTPExpires: 1, otpLockUntil: 1 }
      }
    );
    if (!claimed) {
      return invalidCode();
    }

    res.status(200).json({
      status: 'success',
      message: 'OTP verified successfully',
      resetToken: resetToken // Send token to frontend for password reset
    });
  } catch (error) {
    console.error('Verify OTP error:', error);
    res.status(500).json({
      status: 'error',
      message: 'An error occurred. Please try again later.'
    });
  }
};

exports.resetPassword = async (req, res) => {
  try {
    const { token } = req.params;
    const password = req.body?.password;

    if (typeof password !== 'string' || !password) {
      return res.status(400).json({
        status: 'error',
        message: 'Please provide a new password'
      });
    }

    if (typeof token !== 'string' || !token) {
      return res.status(400).json({
        status: 'error',
        message: 'Invalid or expired reset link'
      });
    }

    // Same rule as every other staff password (letters and numbers, 8+)
    const pwError = require('../utils/passwordRule').passwordError(password);
    if (pwError) {
      return res.status(400).json({ status: 'error', message: pwError });
    }

    // Hash the token to compare with stored token
    const hashedToken = crypto.createHash('sha256').update(token).digest('hex');

    // Find admin with valid reset token
    const admin = await Admin.findOne({
      passwordResetToken: hashedToken,
      passwordResetExpires: { $gt: Date.now() }
    });

    if (!admin) {
      return res.status(400).json({
        status: 'error',
        message: 'Invalid or expired reset token'
      });
    }

    // Hash the new password
    const salt = await bcrypt.genSalt(10);
    admin.password = await bcrypt.hash(password, salt);

    // Clear all reset fields
    admin.passwordResetToken = undefined;
    admin.passwordResetExpires = undefined;
    admin.passwordResetOTP = undefined;
    admin.passwordResetOTPExpires = undefined;
    // Invalidate every existing session for this admin
    admin.tokenVersion = (admin.tokenVersion || 0) + 1;

    await admin.save();
    invalidateAdminCache(admin._id);

    res.status(200).json({
      status: 'success',
      message: 'Password has been reset successfully'
    });
  } catch (error) {
    console.error('Reset password error:', error);
    res.status(500).json({
      status: 'error',
      message: 'An error occurred. Please try again later.'
    });
  }
};
