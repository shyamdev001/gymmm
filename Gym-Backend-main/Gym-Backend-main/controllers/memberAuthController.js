const { istDaysLeft, istDateString, istTimeString } = require('../utils/formatters');
const crypto = require('crypto');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const pinService = require('../services/memberPinService');
const { escapeHtml } = require('../services/emailService');
const QRCode = require('qrcode');
const User = require('../models/User');
const Attendance = require('../models/Attendance');
const { normalizeEmail, normalizePhone, findContactConflict, conflictMessage } = require('../utils/contact');
const { uploadToCloudinary, deleteFromCloudinary, extractCloudinaryPublicId } = require('../services/cloudinaryService');
const { runInBackground } = require('../utils/background');
const { siteOrigins } = require('../config/origins');

// Visit counts + today's punch, queried in parallel. Shared by login and profile.
const getMemberStats = async (userId) => {
  const today = istDateString(); // IST — toISOString() is UTC and shifts 00:00–05:30 IST
  const currentMonth = today.slice(0, 7);
  const [totalDays, monthDays, todayPunch] = await Promise.all([
    Attendance.countDocuments({ userId }),
    Attendance.countDocuments({ userId, date: { $gte: `${currentMonth}-01`, $lte: `${currentMonth}-31` } }),
    Attendance.findOne({ userId, date: today }).select('checkInTime').lean()
  ]);
  return {
    totalDays,
    monthDays,
    checkedInToday: Boolean(todayPunch),
    todayCheckInTime: todayPunch ? todayPunch.checkInTime : null
  };
};

const PROFILE_FIELDS = 'name phone email gender address photo plan originalJoinDate startDate endDate ' +
  'paymentMethod paymentStatus subscriptionStatus isFrozen frozenAt freezeReason hasCustomPin pinMustChange ' +
  'heightCm age fitnessGoal renewals membershipHistory isDeleted';

const VALID_GENDERS = ['Male', 'Female', 'Other'];


const formatMemberPayload = (user, stats) => {
  const daysLeft = istDaysLeft(new Date(user.endDate));
  const subscriptionState = daysLeft < 0 ? 'expired' : daysLeft <= 7 ? 'expiring' : 'active';

  return {
    id: user._id,
    name: user.name,
    phone: user.phone,
    email: user.email,
    gender: user.gender,
    address: user.address,
    photo: user.photo,
    plan: user.plan,
    originalJoinDate: user.originalJoinDate || user.startDate,
    startDate: user.startDate,
    endDate: user.endDate,
    paymentMethod: user.paymentMethod,
    paymentStatus: user.paymentStatus,
    subscriptionStatus: user.subscriptionStatus,
    subscriptionState,
    daysLeft,
    isFrozen: Boolean(user.isFrozen),
    frozenAt: user.frozenAt,
    freezeReason: user.freezeReason,
    hasCustomPin: Boolean(user.hasCustomPin),
    mustChangePin: Boolean(user.pinMustChange),
    heightCm: user.heightCm ?? null,
    age: user.age ?? null,
    fitnessGoal: user.fitnessGoal || 'maintain',
    renewals: user.renewals || [],
    membershipHistory: user.membershipHistory || [],
    stats
  };
};

/**
 * Member login: mobile number + the member's own 6-digit PIN (stored as a bcrypt hash).
 * Wrong number, wrong PIN and a locked account all get the same answer (no "this number is a
 * member" leak). Each attempt is reserved atomically BEFORE the PIN is compared, so parallel
 * guesses cannot get past 5 per lock window; each further lock lasts longer.
 */
const LOGIN_FAILED = 'Incorrect mobile number or PIN. After several wrong tries sign-in pauses for a while: tap "First time here, or forgot your PIN?" if unsure.';
const PIN_SECRET_FIELDS = ' +pinHash pinMustChange pinFailedAttempts pinLockUntil pinLockLevel pinIssuedAt memberTokenVersion';
// Compared when there is no member, so both answers take about as long
const DUMMY_HASH = bcrypt.hashSync('not-a-pin', pinService.BCRYPT_COST);

const lockedMessage = (until) => {
  const minutes = Math.max(1, Math.ceil((new Date(until).getTime() - Date.now()) / 60000));
  return `Too many wrong PINs. Try again in ${minutes} minute(s).`;
};

const notLocked = () => ({ $or: [{ pinLockUntil: null }, { pinLockUntil: { $lte: new Date() } }] });

/** Reserve one PIN attempt; null means locked (or the PIN changed meanwhile). */
const reservePinAttempt = (user) => User.findOneAndUpdate(
  { _id: user._id, pinHash: user.pinHash, pinFailedAttempts: { $not: { $gte: pinService.MAX_ATTEMPTS } }, ...notLocked() },
  { $inc: { pinFailedAttempts: 1 } },
  { new: true, projection: { pinFailedAttempts: 1, pinLockLevel: 1 } }
);

const lockAccount = (userId, level) => {
  const steps = pinService.LOCK_STEPS_MS;
  const ms = steps[Math.min(level || 0, steps.length - 1)];
  // One update: lock + fresh counter, so in-flight requests see the lock
  return User.updateOne({ _id: userId }, { $set: { pinLockUntil: new Date(Date.now() + ms), pinFailedAttempts: 0 }, $inc: { pinLockLevel: 1 } });
};

/** Check a PIN with the attempt limit. Returns 'ok' | 'wrong' | 'locked'. */
const checkPin = async (user, pin) => {
  const reserved = await reservePinAttempt(user);
  if (!reserved) {
    // A crash between the 5th try and writing the lock leaves "5 tries, no lock": lock now
    const now = await User.findById(user._id).select('pinFailedAttempts pinLockUntil pinLockLevel').lean();
    if (now && now.pinFailedAttempts >= pinService.MAX_ATTEMPTS && !(now.pinLockUntil > new Date())) {
      await lockAccount(user._id, now.pinLockLevel);
    }
    return 'locked';
  }
  const ok = await bcrypt.compare(String(pin), user.pinHash);
  if (ok) {
    await User.updateOne({ _id: user._id }, { $set: { pinFailedAttempts: 0, pinLockUntil: null, pinLockLevel: 0 } });
    return 'ok';
  }
  if (reserved.pinFailedAttempts >= pinService.MAX_ATTEMPTS) await lockAccount(user._id, reserved.pinLockLevel);
  return 'wrong';
};

const startMemberSession = (res, user, authTime) => {
  const token = pinService.signMemberToken(user, authTime);
  pinService.setMemberCookie(res, token);
  return token;
};

exports.memberLogin = async (req, res) => {
  try {
    const { phone, pin } = req.body || {};
    const cleanPhone = normalizePhone(phone);
    const cleanPin = typeof pin === 'string' || typeof pin === 'number' ? String(pin).trim() : '';
    if (!cleanPhone || !/^\d{4,8}$/.test(cleanPin)) {
      return res.status(400).json({ status: 'error', message: 'Enter your 10-digit mobile number and your 6-digit PIN.' });
    }

    const candidates = (await User.find({ phone: cleanPhone, isDeleted: false })
      .select(PROFILE_FIELDS + PIN_SECRET_FIELDS)
      .lean()).filter((u) => u.pinHash);
    if (candidates.length !== 1) {
      // No member, or (legacy data) a number shared by several members: never guess which one
      await bcrypt.compare(cleanPin, DUMMY_HASH);
      return res.status(401).json({ status: 'error', message: LOGIN_FAILED });
    }

    const user = candidates[0];
    const result = await checkPin(user, cleanPin);
    if (result !== 'ok') return res.status(401).json({ status: 'error', message: LOGIN_FAILED });

    if (user.pinMustChange && user.pinIssuedAt && Date.now() - new Date(user.pinIssuedAt).getTime() > pinService.TEMP_PIN_TTL_MS) {
      return res.status(401).json({
        status: 'error',
        message: 'This PIN from reception has expired. Ask reception for a new one, or tap "First time here, or forgot your PIN?".'
      });
    }

    const stats = await getMemberStats(user._id);
    const token = startMemberSession(res, user);
    return res.status(200).json({
      status: 'success',
      token,
      mustChangePin: Boolean(user.pinMustChange),
      member: formatMemberPayload(user, stats)
    });
  } catch (error) {
    console.error('Member login error:', error.message);
    res.status(500).json({ status: 'error', message: 'Could not sign in right now. Please try again.' });
  }
};

/**
 * GET /api/member/session: a fresh token for this tab (and a renewed cookie), from the cookie
 * only: a copied token cannot be refreshed. The 90-day limit from sign-in still applies.
 */
exports.memberSession = (req, res) => {
  if (req.memberAuthVia !== 'cookie') {
    return res.status(401).json({ status: 'error', message: 'Please sign in again.' });
  }
  const token = startMemberSession(res, req.member, req.memberAuthTime);
  res.status(200).json({ status: 'success', token, mustChangePin: Boolean(req.member.pinMustChange) });
};

/**
 * POST /api/member/logout: clears the cookie and ends the member's sessions on the server
 * (memberTokenVersion + 1), so a copied token stops working too. This signs the member out of
 * their other devices as well. Always answers 200: signing out must never fail.
 */
exports.memberLogout = async (req, res) => {
  try {
    const { isTrustedCookieRequest } = require('../middleware/auth');
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ')
      ? auth.slice(7)
      : (req.cookies && req.cookies.memberToken && isTrustedCookieRequest(req) ? req.cookies.memberToken : null);
    if (token) {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      if (decoded && decoded.role === 'member' && typeof decoded.v === 'number' && mongoose.Types.ObjectId.isValid(decoded.id)) {
        // Only a still-valid session can end the sessions (an old token cannot sign anyone out)
        const user = await User.findById(decoded.id).select('memberTokenVersion').lean();
        if (user && (user.memberTokenVersion || 0) === decoded.v) {
          await User.updateOne({ _id: decoded.id }, { $inc: { memberTokenVersion: 1 } });
        }
      }
    }
  } catch (err) {
    if (!(err instanceof jwt.JsonWebTokenError)) console.error('Member logout:', err.message);
  }
  pinService.clearMemberCookie(res);
  res.status(200).json({ status: 'success', message: 'Signed out' });
};

/**
 * POST /api/users/:id/member-pin (staff): a random one-time PIN, shown once and valid for 3
 * days. Signs the member out everywhere and lifts any lock; the member must choose their own
 * PIN after signing in. Who issued it is recorded.
 */
exports.issueMemberPin = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ status: 'error', message: 'Member not found' });
    }
    const user = await User.findOne({ _id: req.params.id, isDeleted: false }).select('phone name').lean();
    if (!user) return res.status(404).json({ status: 'error', message: 'Member not found' });
    if (!user.phone) {
      return res.status(400).json({ status: 'error', message: 'Add a mobile number to this member first: it is their app login.' });
    }

    const pin = pinService.generatePin(user.phone);
    const pinHash = await bcrypt.hash(pin, pinService.BCRYPT_COST);
    const issuedBy = mongoose.Types.ObjectId.isValid(req.user?.id) ? req.user.id : null;
    await User.updateOne(
      { _id: user._id },
      {
        $set: {
          pinHash, pinMustChange: true, pinFailedAttempts: 0, pinLockUntil: null, pinLockLevel: 0, pinResetAttempts: 0,
          pinIssuedAt: new Date(), pinIssuedBy: issuedBy
        },
        $unset: { pinResetCodeHash: 1, pinResetCodeExpires: 1 },
        $inc: { memberTokenVersion: 1 }
      }
    );
    console.log('Member app PIN issued', { member: String(user._id), by: String(issuedBy || 'unknown') });
    res.status(200).json({
      status: 'success',
      message: 'Give this PIN to the member. It is shown only once and works for 3 days.',
      data: { pin, phone: user.phone, name: user.name }
    });
  } catch (error) {
    console.error('Issue member PIN error:', error.message);
    res.status(500).json({ status: 'error', message: 'Could not create a PIN. Please try again.' });
  }
};

/** POST /api/member/pin/change (signed-in member): current PIN + new PIN. */
exports.changePin = async (req, res) => {
  try {
    const currentPin = String(req.body?.currentPin ?? '').trim();
    const newPin = String(req.body?.newPin ?? '').trim();
    const user = await User.findById(req.member._id).select('phone' + PIN_SECRET_FIELDS).lean();
    if (!user || !user.pinHash) return res.status(401).json({ status: 'error', message: 'Please sign in again.' });

    const weak = pinService.weakPinReason(newPin, user.phone);
    if (weak) return res.status(400).json({ status: 'error', field: 'newPin', message: weak });
    if (newPin === currentPin) {
      return res.status(400).json({ status: 'error', field: 'newPin', message: 'Choose a PIN different from the current one.' });
    }

    const result = await checkPin(user, currentPin);
    if (result === 'locked') {
      const fresh = await User.findById(user._id).select('pinLockUntil').lean();
      return res.status(429).json({ status: 'error', message: lockedMessage(fresh?.pinLockUntil || Date.now() + pinService.LOCK_MS) });
    }
    if (result === 'wrong') return res.status(401).json({ status: 'error', field: 'currentPin', message: 'Your current PIN is not right.' });

    const pinHash = await bcrypt.hash(newPin, pinService.BCRYPT_COST);
    const updated = await User.findOneAndUpdate(
      { _id: user._id, pinHash: user.pinHash },
      { $set: { pinHash, pinMustChange: false, pinFailedAttempts: 0, pinLockUntil: null, pinLockLevel: 0 }, $inc: { memberTokenVersion: 1 } },
      { new: true, projection: { memberTokenVersion: 1 } }
    );
    if (!updated) return res.status(409).json({ status: 'error', message: 'Your PIN was just changed. Please sign in again.' });

    // Other devices are signed out; this one gets a fresh session
    const token = startMemberSession(res, updated);
    res.status(200).json({ status: 'success', message: 'Your new PIN is saved.', token });
  } catch (error) {
    console.error('Change PIN error:', error.message);
    res.status(500).json({ status: 'error', message: 'Could not change the PIN. Please try again.' });
  }
};

const CODE_SENT = 'If this number belongs to a member with an email on file, a 6-digit code is on its way. No email? Ask reception for a PIN.';

const pinCodeEmail = (name, code) => `
  <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#0f172a">
    <h2 style="margin:0 0 12px">{{GYM_NAME}}: your PIN code</h2>
    <p>Hi ${escapeHtml(name || 'there')}, use this code in the member app to set your PIN:</p>
    <p style="font-size:32px;font-weight:700;letter-spacing:6px;margin:16px 0">${code}</p>
    <p style="color:#475569">It works once and expires in 10 minutes. If you did not ask for it, you can ignore this email.</p>
  </div>`;

/**
 * POST /api/member/pin/request-code. Same answer, sent just as fast, whether or not the number
 * is a member (the email goes out in the background). Per member: one code a minute, 5 a
 * day, and no new codes after 10 wrong ones that day.
 */
exports.requestPinCode = async (req, res) => {
  try {
    const cleanPhone = normalizePhone(req.body?.phone);
    if (!cleanPhone) return res.status(400).json({ status: 'error', message: 'Please enter a valid 10-digit mobile number.' });

    // Phone-only members carry a placeholder address that can't receive the code
    const user = await User.findOne({ phone: cleanPhone, isDeleted: false, email: { $nin: [null, ''], $not: /@noemail\.local$/i } })
      .select('name email')
      .lean();
    if (user) {
      const today = istDateString();
      await User.updateOne({ _id: user._id, pinCodeDay: { $ne: today } }, { $set: { pinCodeDay: today, pinCodesSentToday: 0, pinCodeFailsToday: 0 } });
      const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
      const claimed = await User.findOneAndUpdate(
        {
          _id: user._id,
          pinCodeDay: today,
          pinCodesSentToday: { $lt: pinService.MAX_CODES_PER_DAY },
          pinCodeFailsToday: { $lt: pinService.MAX_CODE_FAILS_PER_DAY },
          $or: [{ pinCodeLastSentAt: null }, { pinCodeLastSentAt: { $lte: new Date(Date.now() - pinService.CODE_COOLDOWN_MS) } }]
        },
        {
          $set: {
            pinResetCodeHash: pinService.hashCode(code),
            pinResetCodeExpires: new Date(Date.now() + pinService.CODE_TTL_MS),
            pinResetAttempts: 0,
            pinCodeLastSentAt: new Date()
          },
          $inc: { pinCodesSentToday: 1 }
        },
        { projection: { _id: 1 } }
      );
      if (claimed) {
        runInBackground('member PIN code email', () => require('../services/emailService').sendEmail({
          email: user.email,
          subject: '{{GYM_NAME}}: your PIN code',
          text: `Your code to set your member app PIN is ${code}. It expires in 10 minutes.`,
          html: pinCodeEmail(user.name, code)
        }));
      }
    }
    res.status(200).json({ status: 'success', message: CODE_SENT });
  } catch (error) {
    console.error('Request PIN code error:', error.message);
    res.status(500).json({ status: 'error', message: 'Could not send a code right now. Please try again.' });
  }
};

/**
 * POST /api/member/pin/reset: phone + emailed code + new PIN. Attempts are reserved before the
 * code is compared; 5 misses kill the code and misses also count toward the daily cap. The
 * phone-specific PIN rule is only checked once the code is right (no membership oracle).
 */
exports.resetPinWithCode = async (req, res) => {
  const BAD_CODE = 'That code is wrong or has expired. Ask for a new one.';
  try {
    const cleanPhone = normalizePhone(req.body?.phone);
    const code = String(req.body?.code ?? '').trim();
    const newPin = String(req.body?.newPin ?? '').trim();
    const generalWeak = pinService.weakPinReason(newPin);
    if (generalWeak) return res.status(400).json({ status: 'error', field: 'newPin', message: generalWeak });
    if (!cleanPhone || !/^\d{6}$/.test(code)) return res.status(400).json({ status: 'error', message: BAD_CODE });

    const today = istDateString();
    const user = await User.findOne({ phone: cleanPhone, isDeleted: false, pinResetCodeExpires: { $gt: new Date() } })
      .select('phone +pinResetCodeHash pinResetAttempts pinCodeDay pinCodeFailsToday')
      .lean();
    if (!user || !user.pinResetCodeHash) return res.status(400).json({ status: 'error', message: BAD_CODE });
    if (user.pinCodeDay === today && user.pinCodeFailsToday >= pinService.MAX_CODE_FAILS_PER_DAY) {
      return res.status(400).json({ status: 'error', message: BAD_CODE });
    }

    const reserved = await User.findOneAndUpdate(
      {
        _id: user._id,
        pinResetCodeHash: user.pinResetCodeHash,
        pinResetCodeExpires: { $gt: new Date() },
        pinResetAttempts: { $not: { $gte: pinService.MAX_ATTEMPTS } }
      },
      { $inc: { pinResetAttempts: 1, pinCodeFailsToday: 1 } },
      { new: true, projection: { pinResetAttempts: 1 } }
    );
    if (!reserved) return res.status(400).json({ status: 'error', message: BAD_CODE });

    const hashed = pinService.hashCode(code);
    if (hashed !== user.pinResetCodeHash) {
      if (reserved.pinResetAttempts >= pinService.MAX_ATTEMPTS) {
        await User.updateOne({ _id: user._id }, { $unset: { pinResetCodeHash: 1, pinResetCodeExpires: 1 } });
      }
      return res.status(400).json({ status: 'error', message: BAD_CODE });
    }

    // Right code: an attempt that is not a miss is given back
    const refund = { $inc: { pinResetAttempts: -1, pinCodeFailsToday: -1 } };
    const weak = pinService.weakPinReason(newPin, user.phone);
    if (weak) {
      await User.updateOne({ _id: user._id }, refund);
      return res.status(400).json({ status: 'error', field: 'newPin', message: weak });
    }

    const pinHash = await bcrypt.hash(newPin, pinService.BCRYPT_COST);
    const claimed = await User.findOneAndUpdate(
      { _id: user._id, pinResetCodeHash: hashed, pinResetCodeExpires: { $gt: new Date() } },
      {
        $set: { pinHash, pinMustChange: false, pinFailedAttempts: 0, pinLockUntil: null, pinLockLevel: 0, pinResetAttempts: 0 },
        $unset: { pinResetCodeHash: 1, pinResetCodeExpires: 1 },
        $inc: { memberTokenVersion: 1, pinCodeFailsToday: -1 }
      }
    );
    if (!claimed) return res.status(400).json({ status: 'error', message: BAD_CODE });
    res.status(200).json({ status: 'success', message: 'Your PIN is set. Sign in with it now.' });
  } catch (error) {
    console.error('Reset PIN error:', error.message);
    res.status(500).json({ status: 'error', message: 'Could not set the PIN. Please try again.' });
  }
};

/**
 * Get logged-in member profile, streak, and recent attendance
 */
exports.getMemberProfile = async (req, res) => {
  try {
    // protectMember loads a slim record; the profile needs history arrays too
    const [user, stats] = await Promise.all([
      User.findById(req.member._id).select(PROFILE_FIELDS).lean(),
      getMemberStats(req.member._id)
    ]);
    if (!user || user.isDeleted) {
      return res.status(401).json({ status: 'error', message: 'Member profile no longer exists.' });
    }

    res.status(200).json({
      status: 'success',
      member: formatMemberPayload(user, stats)
    });
  } catch (error) {
    console.error('Error fetching member profile:', error);
    res.status(500).json({ status: 'error', message: 'Something went wrong. Please try again.' });
  }
};

/**
 * Update logged-in member personal details (name, email, gender, address, photo).
 * Phone number, plan, dates, payment status, freeze status, and PIN are strictly admin-only.
 */
exports.updateMemberProfile = async (req, res) => {
  let uploadedPhotoUrl = null;
  try {
    const body = req.body || {};
    const updates = {};

    if (body.name !== undefined) {
      const cleanName = typeof body.name === 'string' ? body.name.trim() : '';
      if (!cleanName) {
        return res.status(400).json({ status: 'error', field: 'name', message: 'Name is required.' });
      }
      if (cleanName.length > 80) {
        return res.status(400).json({ status: 'error', field: 'name', message: 'Name can be at most 80 characters.' });
      }
      updates.name = cleanName;
    }

    if (body.email !== undefined) {
      const cleanEmail = normalizeEmail(body.email);
      if (!cleanEmail) {
        return res.status(400).json({ status: 'error', field: 'email', message: 'Please enter a valid email address.' });
      }
      updates.email = cleanEmail;
    }

    if (body.gender !== undefined) {
      const cleanGender = typeof body.gender === 'string' ? body.gender.trim() : '';
      if (!VALID_GENDERS.includes(cleanGender)) {
        return res.status(400).json({ status: 'error', field: 'gender', message: 'Gender must be Male, Female, or Other.' });
      }
      updates.gender = cleanGender;
    }

    if (body.address !== undefined) {
      const cleanAddress = typeof body.address === 'string' ? body.address.trim() : '';
      if (!cleanAddress) {
        return res.status(400).json({ status: 'error', field: 'address', message: 'Address is required.' });
      }
      if (cleanAddress.length > 300) {
        return res.status(400).json({ status: 'error', field: 'address', message: 'Address can be at most 300 characters.' });
      }
      updates.address = cleanAddress;
    }

    if (body.heightCm !== undefined) {
      const h = body.heightCm === '' || body.heightCm === null ? null : Number(body.heightCm);
      if (h !== null && (!Number.isFinite(h) || h < 80 || h > 260)) {
        return res.status(400).json({ status: 'error', field: 'heightCm', message: 'Height must be between 80 and 260 cm.' });
      }
      updates.heightCm = h;
    }

    if (body.age !== undefined) {
      const a = body.age === '' || body.age === null ? null : Number(body.age);
      if (a !== null && (!Number.isFinite(a) || a < 10 || a > 110)) {
        return res.status(400).json({ status: 'error', field: 'age', message: 'Age must be between 10 and 110.' });
      }
      updates.age = a;
    }

    if (body.fitnessGoal !== undefined) {
      const g = String(body.fitnessGoal || '').trim();
      if (!['fat_loss', 'muscle_gain', 'maintain'].includes(g)) {
        return res.status(400).json({ status: 'error', field: 'fitnessGoal', message: 'Invalid fitness goal.' });
      }
      updates.fitnessGoal = g;
    }

    if (Object.keys(updates).length === 0 && !req.file) {
      return res.status(400).json({ status: 'error', message: 'No profile details provided to update.' });
    }

    const currentUser = await User.findOne({ _id: req.member._id, isDeleted: false })
      .select('name email photo')
      .lean();
    if (!currentUser) {
      return res.status(401).json({ status: 'error', message: 'Member profile no longer exists.' });
    }

    if (updates.email && updates.email !== currentUser.email) {
      // A stolen session must not be able to move the account to another email (and then
      // reset the PIN through it): ask for the PIN
      const currentPin = String(body.currentPin ?? '').trim();
      if (!currentPin) {
        return res.status(400).json({ status: 'error', field: 'currentPin', message: 'Enter your PIN to change your email.' });
      }
      const pinUser = await User.findById(req.member._id).select('phone' + PIN_SECRET_FIELDS).lean();
      const check = pinUser && pinUser.pinHash ? await checkPin(pinUser, currentPin) : 'wrong';
      if (check === 'locked') return res.status(429).json({ status: 'error', field: 'currentPin', message: 'Too many wrong PINs. Try again later.' });
      if (check !== 'ok') return res.status(401).json({ status: 'error', field: 'currentPin', message: 'Your PIN is not right.' });
      const conflict = await findContactConflict(User, {
        email: updates.email,
        excludeId: req.member._id
      });
      if (conflict) {
        return res.status(400).json({ status: 'error', field: conflict.field, message: conflictMessage(conflict) });
      }
    }

    // The photo is how the front desk knows the person at the door is this member. A new one
    // waits for staff approval (like a kiosk photo); it used to replace the face at once, so
    // an account could be handed to a friend with their face on it.
    let previousPending = null;
    if (req.file) {
      uploadedPhotoUrl = await uploadToCloudinary(req.file.buffer, req.file.mimetype, 'gym-users');
      updates.pendingPhoto = uploadedPhotoUrl;
      const before = await User.findById(req.member._id).select('pendingPhoto').lean();
      previousPending = before?.pendingPhoto || null;
    }

    const emailChanged = Boolean(updates.email && updates.email !== currentUser.email);
    const updatedUser = await User.findOneAndUpdate(
      { _id: req.member._id, isDeleted: false },
      { $set: updates, ...(emailChanged ? { $unset: { pinResetCodeHash: 1, pinResetCodeExpires: 1 } } : {}) },
      { new: true, runValidators: true }
    ).select(PROFILE_FIELDS).lean();

    if (!updatedUser) {
      if (uploadedPhotoUrl) {
        const orphanId = extractCloudinaryPublicId(uploadedPhotoUrl);
        if (orphanId) runInBackground('cleanup orphaned member photo', () => deleteFromCloudinary(orphanId));
      }
      return res.status(401).json({ status: 'error', message: 'Member profile no longer exists.' });
    }

    if (uploadedPhotoUrl) {
      if (previousPending && previousPending.includes('cloudinary.com') && previousPending !== uploadedPhotoUrl) {
        const oldId = extractCloudinaryPublicId(previousPending);
        if (oldId) runInBackground('remove replaced pending photo', () => deleteFromCloudinary(oldId));
      }
      try {
        require('./attendanceController').broadcastToReception({
          type: 'PENDING_PHOTO',
          userId: String(updatedUser._id),
          userName: updatedUser.name,
          userPhone: updatedUser.phone,
          pendingPhoto: uploadedPhotoUrl
        });
      } catch { /* the desk also lists pending photos on load */ }
    }

    // The approved photo stays in use until staff approve the new one: it is removed then
    // (approveCheckInPhoto), never here

    if (updates.name && updates.name !== currentUser.name) {
      await Attendance.updateOne(
        { userId: updatedUser._id, date: istDateString() },
        { $set: { userName: updates.name } }
      ).catch((err) => console.warn('Could not sync today attendance name:', err.message));
    }

    try {
      require('./userController').invalidateUserCaches();
    } catch (err) {
      console.warn('Could not clear user caches after member profile update:', err.message);
    }

    const stats = await getMemberStats(updatedUser._id);
    res.status(200).json({
      status: 'success',
      message: uploadedPhotoUrl ? 'Saved. Your new photo shows once the front desk approves it.' : 'Profile updated successfully.',
      photoPendingApproval: Boolean(uploadedPhotoUrl),
      member: formatMemberPayload(updatedUser, stats)
    });
  } catch (error) {
    if (uploadedPhotoUrl) {
      const orphanId = extractCloudinaryPublicId(uploadedPhotoUrl);
      if (orphanId) runInBackground('cleanup failed member photo upload', () => deleteFromCloudinary(orphanId));
    }
    if (error.code === 11000) {
      return res.status(400).json({
        status: 'error',
        field: 'email',
        message: conflictMessage({ field: 'email', isDeleted: false })
      });
    }
    console.error('Error updating member profile:', error);
    res.status(500).json({ status: 'error', message: 'Failed to update profile.' });
  }
};

/**
 * Member scan gym wall QR to punch attendance
 */
exports.memberScanCheckIn = async (req, res) => {
  try {
    const user = req.member;
    const { qrSecret } = req.body;
    const guard = require('../services/checkinGuard');
    const attendanceController = require('./attendanceController');

    // What proves the member is AT the gym:
    //  1. a live door code from the paired kiosk screen (changes every 30 s), or
    //  2. the old printed poster / GYM_ATTENDANCE_SECRET, but ONLY with the gym's GPS fence on
    //     and the phone inside it. The plain /check-in link is public (anyone can type it),
    //     so on its own it no longer checks anyone in.
    const { geofence } = await guard.getCheckinState();
    const fenceOn = guard.geofenceOn(geofence);
    const liveDoor = await guard.verifyDoorCode(qrSecret);

    const trustedOrigins = new Set(siteOrigins());
    const isStaticLink = (() => {
      try {
        const u = new URL(String(qrSecret || '').trim());
        return /^https?:$/.test(u.protocol) &&
          trustedOrigins.has(u.origin) &&
          u.pathname.replace(/\/+$/, '') === '/check-in' &&
          !u.searchParams.get('door');
      } catch { return false; }
    })();
    const EXPECTED_GYM_SECRET = process.env.GYM_ATTENDANCE_SECRET || null;
    const isGymSecret = Boolean(EXPECTED_GYM_SECRET) && typeof qrSecret === 'string' && qrSecret === EXPECTED_GYM_SECRET;

    if (!liveDoor) {
      const looksLikeDoor = typeof qrSecret === 'string' && (/[?&]door=/.test(qrSecret) || /^[\w-]+\.[\w-]+\.[\w-]+$/.test(qrSecret.trim()));
      if (looksLikeDoor) {
        return res.status(400).json({
          status: 'error',
          code: 'DOOR_CODE_EXPIRED',
          message: 'That code has expired. Scan the live code on the gym’s check-in screen.'
        });
      }
      if (!(isStaticLink || isGymSecret)) {
        return res.status(400).json({
          status: 'error',
          message: 'Invalid Gym QR code. Please scan the official QR code at the gym entrance.'
        });
      }
      if (!fenceOn) {
        return res.status(400).json({
          status: 'error',
          code: 'LIVE_CODE_NEEDED',
          message: 'Scan the live code on the gym’s check-in screen. The printed poster can’t check you in.'
        });
      }
    }

    // With the gym's location set, every phone check-in must also be inside the circle
    if (fenceOn) {
      const fence = guard.checkGeofence(geofence, req.body);
      if (fence) return res.status(fence.status).json(fence.body);
    }

    const block = guard.selfServiceBlock(user);
    if (block) {
      attendanceController.broadcastToReception({
        type: 'CHECK_IN_DENIED',
        reason: block.code,
        message: block.message,
        user: { id: user._id, name: user.name, phone: user.phone, photo: user.photo, plan: user.plan, endDate: user.endDate },
        at: new Date()
      });
      return res.status(403).json({ status: 'error', code: block.code, message: block.message });
    }

    const istDate = istDateString();
    const daysLeft = istDaysLeft(user.endDate);
    const status = attendanceController.membershipStatus(daysLeft);

    const alreadyCheckedInResponse = (existing) => res.status(200).json({
      status: 'success',
      alreadyCheckedIn: true,
      message: `You are already checked in for today at ${istTimeString(existing.checkInTime)}!`,
      checkInTime: existing.checkInTime
    });

    // Check if already checked in today
    const existingPunch = await Attendance.findOne({ userId: user._id, date: istDate });
    if (existingPunch) return alreadyCheckedInResponse(existingPunch);

    const { punch, alreadyCheckedIn } = await attendanceController.savePunchOnce({
      userId: user._id,
      userName: user.name,
      userPhone: user.phone,
      plan: user.plan,
      date: istDate,
      checkInTime: new Date(),
      status,
      paymentStatus: user.paymentStatus || 'confirmed',
      method: 'qr_scan'
    });
    if (alreadyCheckedIn) return alreadyCheckedInResponse(punch);

    const userPayload = attendanceController.buildUserPayload(user, daysLeft, status);

    // Push live pop-up + tone to the admin attendance screen
    attendanceController.broadcastToReception({
      type: 'CHECK_IN',
      user: { ...userPayload, phone: user.phone }, // staff-only stream: full number
      checkInTime: punch.checkInTime,
      status
    });

    res.status(201).json({
      status: 'success',
      alreadyCheckedIn: false,
      message: `Welcome, ${user.name}! Check-in recorded.`,
      checkInTime: punch.checkInTime
    });
  } catch (error) {
    console.error('Error in member scan check-in:', error);
    res.status(500).json({ status: 'error', message: 'Something went wrong. Please try again.' });
  }
};

/**
 * Get member monthly attendance history for calendar view
 * Query param: ?month=YYYY-MM (defaults to current month)
 */
exports.getMemberMonthlyAttendance = async (req, res) => {
  try {
    const user = req.member;
    const requestedMonth = req.query.month || istDateString().slice(0, 7);

    // Validate format YYYY-MM
    if (typeof requestedMonth !== 'string' || !/^\d{4}-\d{2}$/.test(requestedMonth)) {
      return res.status(400).json({ status: 'error', message: 'Invalid month format. Expected YYYY-MM' });
    }

    const attendanceRecords = await Attendance.find({
      userId: user._id,
      date: { $gte: `${requestedMonth}-01`, $lte: `${requestedMonth}-31` }
    })
      .select('date checkInTime status method')
      .sort({ date: 1 })
      .lean();

    res.status(200).json({
      status: 'success',
      month: requestedMonth,
      totalAttendance: attendanceRecords.length,
      attendance: attendanceRecords
    });
  } catch (error) {
    console.error('Error fetching member monthly attendance:', error);
    res.status(500).json({ status: 'error', message: 'Something went wrong. Please try again.' });
  }
};

/**
 * Generate personal attendance QR code data URL for the logged-in member
 */
exports.getMemberPersonalQR = async (req, res) => {
  try {
    const user = req.member;
    const memberId = String(user._id);
    const guard = require('../services/checkinGuard');
    // A signed pass that lasts 90 s (the app asks for a new one every 45 s). The old QR was the
    // bare member id: a screenshot let a friend check in as this member forever.
    const pass = guard.issueMemberPass(memberId);

    const qrDataUrl = await QRCode.toDataURL(pass.code, {
      margin: 2,
      scale: 8,
      color: {
        dark: '#000000',
        light: '#ffffff'
      }
    });

    res.status(200).json({
      status: 'success',
      data: {
        memberId,
        memberName: user.name,
        phone: user.phone,
        qrDataUrl,
        expiresIn: pass.expiresIn,
        refreshIn: pass.refreshIn
      }
    });
  } catch (error) {
    console.error('Error generating personal member QR:', error);
    res.status(500).json({ status: 'error', message: 'Failed to generate member QR code' });
  }
};

exports.getMeasurements = async (req, res) => {
  try {
    const BodyMetric = require('../models/BodyMetric');
    const items = await BodyMetric.find({ user: req.member._id })
      .sort({ recordedAt: -1 })
      .limit(60)
      .lean();
    res.status(200).json({ status: 'success', data: items });
  } catch (error) {
    console.error('getMeasurements error:', error);
    res.status(500).json({ status: 'error', message: 'Failed to load measurements' });
  }
};

exports.addMeasurement = async (req, res) => {
  try {
    const BodyMetric = require('../models/BodyMetric');
    const num = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
    const weightKg = num(req.body.weightKg);
    const bodyFatPct = num(req.body.bodyFatPct);
    const waistCm = num(req.body.waistCm);
    const neckCm = num(req.body.neckCm);
    const hipCm = num(req.body.hipCm);
    const chestCm = num(req.body.chestCm);
    const armsCm = num(req.body.armsCm);

    if ([weightKg, bodyFatPct, waistCm, neckCm, hipCm, chestCm, armsCm].every((v) => v === null) && !req.file) {
      return res.status(400).json({ status: 'error', message: 'Enter at least one measurement or upload a progress photo.' });
    }
    if ([weightKg, bodyFatPct, waistCm, neckCm, hipCm, chestCm, armsCm].some((v) => v !== null && !Number.isFinite(v))) {
      return res.status(400).json({ status: 'error', message: 'Measurements must be numbers.' });
    }
    const rawDate = req.body.recordedAt;
    const recordedAt = rawDate ? new Date(typeof rawDate === 'string' || typeof rawDate === 'number' ? rawDate : NaN) : new Date();
    if (Number.isNaN(recordedAt.getTime())) {
      return res.status(400).json({ status: 'error', field: 'recordedAt', message: 'Invalid date' });
    }
    // A measurement is taken, not planned: not in the future (a day of slack for time zones), not over 5 years back
    if (recordedAt.getTime() > Date.now() + 86400000 || recordedAt.getTime() < Date.now() - 5 * 366 * 86400000) {
      return res.status(400).json({ status: 'error', field: 'recordedAt', message: 'The date must be today or in the last 5 years.' });
    }
    if (req.body.notes !== undefined && req.body.notes !== null && typeof req.body.notes !== 'string') {
      return res.status(400).json({ status: 'error', field: 'notes', message: 'Notes must be text.' });
    }

    let photoUrl = '';
    let photoPublicId = '';
    if (req.file) {
      // look the helpers up at call time (tests replace the upload helper)
      const cloudinary = require('../services/cloudinaryService');
      photoUrl = (await cloudinary.uploadToCloudinary(req.file.buffer, req.file.mimetype, 'progress-photos')) || '';
      photoPublicId = cloudinary.extractCloudinaryPublicId(photoUrl) || '';
    }

    const doc = await BodyMetric.create({
      user: req.member._id,
      recordedAt,
      weightKg,
      bodyFatPct,
      waistCm,
      neckCm,
      hipCm,
      chestCm,
      armsCm,
      photoUrl,
      photoPublicId,
      notes: String(req.body.notes || '').trim().slice(0, 300),
    });
    res.status(201).json({ status: 'success', data: doc });
  } catch (error) {
    if (error.name === 'ValidationError') {
      return res.status(400).json({ status: 'error', message: Object.values(error.errors).map((e) => e.message).join(', ') });
    }
    console.error('addMeasurement error:', error);
    res.status(500).json({ status: 'error', message: 'Failed to save measurement' });
  }
};

exports.deleteMeasurement = async (req, res) => {
  try {
    const BodyMetric = require('../models/BodyMetric');
    const mongoose = require('mongoose');
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ status: 'error', message: 'Invalid measurement ID' });
    }
    const deleted = await BodyMetric.findOneAndDelete({ _id: req.params.id, user: req.member._id });
    if (!deleted) {
      return res.status(404).json({ status: 'error', message: 'Measurement not found' });
    }
    if (deleted.photoPublicId) {
      const { deleteFromCloudinary } = require('../services/cloudinaryService');
      deleteFromCloudinary(deleted.photoPublicId).catch(() => {});
    }
    res.status(200).json({ status: 'success', message: 'Deleted' });
  } catch (error) {
    console.error('deleteMeasurement error:', error);
    res.status(500).json({ status: 'error', message: 'Failed to delete measurement' });
  }
};

exports.getMemberStoreOrders = async (req, res) => {
  try {
    const StoreSale = require('../models/StoreSale');
    const orders = await StoreSale.find({
      member: req.member._id,
      orderStatus: { $ne: 'cancelled' },
    })
      .select('items totalAmount paidAmount balanceAmount paymentStatus saleDate')
      .populate('items.product', 'name')
      .sort({ saleDate: -1 })
      .limit(20)
      .lean();

    const totalDue = orders.reduce((sum, o) => sum + (Number(o.balanceAmount) || 0), 0);
    res.status(200).json({ status: 'success', data: { totalDue, orders } });
  } catch (error) {
    console.error('getMemberStoreOrders error:', error);
    res.status(500).json({ status: 'error', message: 'Failed to load store orders' });
  }
};

exports.getMemberAiCoach = async (req, res) => {
  try {
    const BodyMetric = require('../models/BodyMetric');
    const MemberPlan = require('../models/MemberPlan');
    const { generateMemberAiInsight } = require('../services/aiCoachService');

    const todayIst = istDateString();
    const cutoff30 = new Date(Date.parse(`${todayIst}T00:00:00Z`) - 45 * 86400000).toISOString().slice(0, 10);

    const [metrics, attendanceDocs, activePlans] = await Promise.all([
      BodyMetric.find({ user: req.member._id }).sort({ recordedAt: -1 }).limit(12).lean(),
      Attendance.find({ userId: req.member._id, date: { $gte: cutoff30 } }).select('date').sort({ date: -1 }).lean(),
      MemberPlan.find({ user: req.member._id, isActive: true }).select('type name goal').lean(),
    ]);

    const result = await generateMemberAiInsight({
      member: req.member,
      metrics,
      attendanceDates: attendanceDocs.map((d) => d.date),
      activePlans,
      question: req.body?.question,
      history: Array.isArray(req.body?.history) ? req.body.history : [],
      todayIst,
    });

    res.status(200).json({ status: 'success', data: result });
  } catch (error) {
    console.error('getMemberAiCoach error:', error);
    res.status(500).json({ status: 'error', message: 'Failed to generate coach insights' });
  }
};

exports.analyzeMemberMeal = async (req, res) => {
  try {
    const mealText = typeof req.body?.mealText === 'string' ? req.body.mealText.trim().slice(0, 1000) : '';
    if (!mealText && !req.file) {
      return res.status(400).json({ status: 'error', message: 'Describe your meal or upload a meal photo.' });
    }

    const Product = require('../models/Product');
    const { analyzeMealWithAi } = require('../services/aiCoachService');
    const proteinTargetGrams = Math.max(40, Math.min(250, Number(req.body?.proteinTargetGrams) || 90));

    // Suggest the gym's own products only while its shop is open
    const { getFeatures } = require('../utils/features');
    const storeSupplements = (await getFeatures()).store
      ? await Product.find({
          status: 'active',
          isDeleted: { $ne: true },
          stockQuantity: { $gt: 0 },
          name: /whey|protein|creatine|bcaa|mass/i,
        })
          .select('name price')
          .limit(5)
          .lean()
      : [];

    const result = await analyzeMealWithAi({
      mealText,
      imageBuffer: req.file?.buffer,
      imageMimeType: req.file?.mimetype,
      proteinTargetGrams,
      goal: req.member.fitnessGoal || 'maintain',
      storeSupplements,
    });

    res.status(200).json({ status: 'success', data: result });
  } catch (error) {
    console.error('analyzeMemberMeal error:', error);
    res.status(500).json({ status: 'error', message: 'Failed to analyze meal' });
  }
};




