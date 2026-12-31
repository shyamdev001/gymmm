const jwt = require('jsonwebtoken');
const { istDaysLeft, istDateString, istTimeString, maskPhone, istStartOfDay } = require('../utils/formatters');
const { normalizePhone } = require('../utils/contact');
const Attendance = require('../models/Attendance');
const User = require('../models/User');
const { uploadToCloudinary, deleteFromCloudinary, extractCloudinaryPublicId } = require('../services/cloudinaryService');
const guard = require('../services/checkinGuard');

const liveStream = require('../services/liveStream');
const { limitedTrainerId } = require('../utils/permissions');

/**
 * Broadcast an event to all connected receptionist SSE streams (trainers limited to their
 * assigned members only get events about those members: services/liveStream.js)
 */
const broadcastToReception = (eventData) => liveStream.broadcast(eventData);

/** Ids of the members assigned to a trainer who may only see those (null: no limit). */
const assignedMemberIds = async (req) => {
  const trainerId = limitedTrainerId(req.user);
  if (!trainerId) return null;
  return User.find({ assignedTrainer: trainerId }).distinct('_id');
};

/**
 * SSE endpoint for Receptionist live feed (staff-only — see attendanceRoutes).
 * Closed after 5 minutes (and at once when the staff session is revoked): the client
 * reconnects with a fresh ticket.
 */
exports.streamLiveAttendance = (req, res) => {
  liveStream.openStream(req, res, { trainerId: limitedTrainerId(req.user) });
};

const membershipStatus = (daysLeft) => (daysLeft < 0 ? 'expired' : daysLeft <= 7 ? 'expiring' : 'active');

const buildUserPayload = (user, daysLeft, status) => ({
  id: user._id,
  name: user.name,
  phone: maskPhone(user.phone),
  photo: user.photo,
  plan: user.plan,
  endDate: user.endDate,
  daysLeft,
  status,
  paymentStatus: user.paymentStatus,
  hasCustomPin: Boolean(user.hasCustomPin)
});

/**
 * Save today's punch. Two scans arriving together (double tap, kiosk + phone) both pass the
 * "already checked in?" lookup, and the second insert hits the unique {userId, date} index —
 * treat that as "already checked in" instead of returning a raw E11000 error.
 * Returns { punch, alreadyCheckedIn }.
 */
const savePunchOnce = async (fields) => {
  try {
    const punch = await new Attendance(fields).save();
    return { punch, alreadyCheckedIn: false };
  } catch (err) {
    if (err && err.code === 11000) {
      const punch = await Attendance.findOne({ userId: fields.userId, date: fields.date });
      if (punch) return { punch, alreadyCheckedIn: true };
    }
    throw err;
  }
};

/**
 * Short-lived token proving the kiosk just asked THIS member for a photo. The upload endpoint
 * is public, so it must not accept a bare userId (anyone could overwrite any member's photo).
 * No `id`/`role` claims, so protect/protectMember never accept it as a session.
 */
const PHOTO_TOKEN_TYP = 'checkin_photo';
const signPhotoToken = (userId) =>
  jwt.sign({ typ: PHOTO_TOKEN_TYP, sub: String(userId) }, process.env.JWT_SECRET, { expiresIn: '10m' });

const hasRealPhoto = (user) =>
  Boolean(user.photo && user.photo.trim() !== '' && !user.photo.includes('default-avatar'));

/**
 * Helper to resolve user by identifier:
 * 1. Direct MongoDB ID match
 * 2. Exact full phone or email match
 * 3. 4 to 10 digit phone suffix check (cascading 4 -> 5 -> 6 -> 10 digits on collision)
 */
// Only what check-in reads (status checks, photo check, payload, punch record)
const CHECKIN_FIELDS = '_id name phone photo plan endDate paymentStatus hasCustomPin isFrozen isDeleted';

const findMemberByIdentifier = async (identifier, { staff = false } = {}) => {
  const cleanId = String(identifier).trim();
  if (!cleanId) return null;

  // 0. The member's live pass QR (signed, valid 90 s) — what the kiosk camera reads
  if (guard.looksLikeMemberPass(cleanId)) {
    const memberId = guard.verifyMemberPass(cleanId);
    if (!memberId) return { passExpired: true };
    const user = await User.findById(memberId).select(CHECKIN_FIELDS).lean();
    return user ? { user, matchedMethod: 'qr_pass' } : null;
  }

  // 1. Direct MongoDB ID — staff only. A bare id never expires and is easy to copy, so the
  // public kiosk must not accept it (that was a screenshot-able "pass" before).
  if (staff && cleanId.match(/^[0-9a-fA-F]{24}$/)) {
    const user = await User.findById(cleanId).select(CHECKIN_FIELDS).lean();
    if (user) return { user, matchedMethod: 'id' };
  }

  // 2. Full phone or email — only when the input could be one. A 4–9 digit PIN can't be a
  // full stored phone/email, so skip this query for the common kiosk case (was a wasted
  // round trip before every PIN lookup). Both lookups use indexes (phone, email unique).
  const looksLikeEmail = staff && cleanId.includes('@');
  const looksLikeFullPhone = /^\+?[\d\s-]{10,}$/.test(cleanId);
  if (looksLikeEmail || looksLikeFullPhone) {
    const userByPhoneOrEmail = await User.findOne({
      // "98765 43210" or "+91 98765..." are stored as 10 digits
      ...(looksLikeEmail ? { email: cleanId.toLowerCase() } : { phone: normalizePhone(cleanId) || cleanId }),
      isDeleted: { $ne: true }
    }).select(CHECKIN_FIELDS).lean();
    if (userByPhoneOrEmail) {
      return { user: userByPhoneOrEmail, matchedMethod: 'phone_or_email' };
    }
  }

  // 3. Cascading Phone Suffix Check (4 to 10 digits)
  if (/^\d{4,10}$/.test(cleanId)) {
    // Digits only (validated above). Allow spaces/dashes/+91 inside stored numbers
    // ("98765 43210", "+91-98765-43210") so the last N digits still match.
    // A suffix match can't use the phone index (an index helps prefixes, not endings), so
    // this scans members; limit(2) stops as soon as we know it's ambiguous.
    const phoneRegex = new RegExp(`${cleanId.split('').join('\\D*')}$`);
    const matchedUsers = await User.find({
      phone: { $regex: phoneRegex },
      isDeleted: { $ne: true }
    }).select(CHECKIN_FIELDS).limit(2).lean();

    if (matchedUsers.length === 1) {
      return { user: matchedUsers[0], matchedMethod: 'phone_suffix' };
    }

    if (matchedUsers.length > 1) {
      const currentLen = cleanId.length;

      // Already the full number and still ambiguous (same number saved twice in different
      // formats). Asking for 10 digits again would loop forever.
      if (currentLen >= 10) {
        return { ambiguous: true };
      }

      let nextRequiredLen;
      let promptMessage;
      if (currentLen === 4) {
        nextRequiredLen = 5;
        promptMessage = `Multiple members found with last 4 digits (${cleanId}). Please enter the last 5 digits of your phone number.`;
      } else if (currentLen === 5) {
        nextRequiredLen = 6;
        promptMessage = `Multiple members also match last 5 digits (${cleanId}). Please enter the last 6 digits of your phone number.`;
      } else {
        nextRequiredLen = 10;
        promptMessage = `Multiple members matched. Please enter your full 10-digit mobile number.`;
      }

      return {
        collision: true,
        currentLength: currentLen,
        requiredLength: nextRequiredLen,
        message: promptMessage
      };
    }
  }

  return null;
};

/**
 * Public Check-In (via Entrance QR or Kiosk)
 */
exports.publicCheckIn = async (req, res) => {
  try {
    const { identifier } = req.body;
    if (!identifier) {
      return res.status(400).json({ status: 'error', message: '4-digit PIN or Phone number is required' });
    }

    // Staff punching from the attendance screen (protected /check-in route) vs the paired kiosk
    // (req.user is only set by protect + requireAccess on the staff route)
    const isAdminRequest = Boolean(req.user);
    if (typeof identifier !== 'string' || identifier.length > 2000) {
      return res.status(400).json({ status: 'error', message: 'Enter your code or show your pass.' });
    }
    const lookupResult = await findMemberByIdentifier(identifier, { staff: isAdminRequest });
    if (lookupResult?.passExpired) {
      return res.status(401).json({
        status: 'error',
        code: 'PASS_EXPIRED',
        message: 'That pass has expired. Open your pass in the member app and show it again.'
      });
    }
    if (!lookupResult) {
      return res.status(404).json({ status: 'error', message: 'Member not found. Please verify your PIN or Phone.' });
    }

    if (lookupResult.ambiguous) {
      return res.status(409).json({
        status: 'error',
        message: 'More than one member is registered with this phone number. Please check in at reception.'
      });
    }

    if (lookupResult.collision) {
      return res.status(409).json({
        status: 'collision',
        currentLength: lookupResult.currentLength,
        requiredLength: lookupResult.requiredLength,
        message: lookupResult.message
      });
    }

    const { user, matchedMethod } = lookupResult;

    // Check account status
    if (user.isDeleted) {
      return res.status(403).json({ status: 'error', message: 'Account is deleted. Please see reception.' });
    }
    // Staff: resume the membership first (the paused days are added back on resume). The
    // kiosk handles a paused member below, so the desk is told about them too.
    if (user.isFrozen && isAdminRequest) {
      return res.status(403).json({ status: 'error', code: 'FROZEN', message: 'This membership is paused. Resume it first, then check them in.' });
    }

    // Self check-in rules: an ended plan or an unconfirmed join can't let itself in. Nothing is
    // recorded; the front desk sees who tried. Staff can still punch them in by hand.
    if (!isAdminRequest) {
      const block = guard.selfServiceBlock(user);
      if (block) {
        broadcastToReception({
          type: 'CHECK_IN_DENIED',
          reason: block.code,
          message: block.message,
          user: { id: user._id, name: user.name, phone: user.phone, photo: user.photo, plan: user.plan, endDate: user.endDate },
          at: new Date()
        });
        return res.status(403).json({
          status: 'denied',
          code: block.code,
          message: block.message,
          user: { name: user.name, photo: hasRealPhoto(user) ? user.photo : '', endDate: user.endDate }
        });
      }
    }

    // Check if member has a profile photo (required for visual reception verification on public kiosk)
    // If request comes from an authenticated receptionist/admin, don't block check-in on missing photo
    if (!hasRealPhoto(user) && !isAdminRequest) {
      return res.status(200).json({
        status: 'photo_required',
        photoToken: signPhotoToken(user._id),
        name: user.name,
        message: 'A face photo is required for reception verification. Please snap a selfie.'
      });
    }

    const todayStr = istDateString();
    const daysLeft = istDaysLeft(user.endDate);
    const status = membershipStatus(daysLeft);
    const userPayload = buildUserPayload(user, daysLeft, status);
    // Staff see the full number; the public kiosk keeps the mask
    if (isAdminRequest) userPayload.phone = user.phone;

    const alreadyCheckedInResponse = (punch) => res.status(200).json({
      status: 'success',
      alreadyCheckedIn: true,
      message: `${user.name} is already checked in for today at ${istTimeString(punch.checkInTime)}`,
      user: userPayload,
      data: punch
    });

    // Check if already checked in today
    const existingPunch = await Attendance.findOne({ userId: user._id, date: todayStr });
    if (existingPunch) return alreadyCheckedInResponse(existingPunch);

    const { punch, alreadyCheckedIn } = await savePunchOnce({
      userId: user._id,
      userName: user.name,
      userPhone: user.phone,
      plan: user.plan,
      date: todayStr,
      checkInTime: new Date(),
      status,
      paymentStatus: user.paymentStatus || 'confirmed',
      // Admin-initiated punch from the dashboard is recorded as manual; public kiosk can't claim it
      method: matchedMethod === 'qr_pass' ? 'qr_scan'
        : isAdminRequest ? (req.body?.method === 'qr_scan' && matchedMethod === 'id' ? 'qr_scan' : 'manual_punch')
        : 'pin'
    });
    if (alreadyCheckedIn) return alreadyCheckedInResponse(punch);

    // Broadcast instant pop-up event to receptionist monitor
    broadcastToReception({
      type: 'CHECK_IN',
      user: { ...userPayload, phone: user.phone }, // staff-only stream: full number
      checkInTime: punch.checkInTime,
      status,
      method: punch.method
    });

    res.status(201).json({
      status: 'success',
      alreadyCheckedIn: false,
      message: `Welcome, ${user.name}! Check-in recorded.`,
      user: userPayload,
      data: punch
    });
  } catch (error) {
    console.error('Public check-in error:', error);
    res.status(500).json({ status: 'error', message: 'Check-in failed. Please try again or see reception.' });
  }
};

/**
 * Upload Missing Face Photo during Check-In
 * Requires the photoToken from a `photo_required` check-in response, and only fills in a
 * MISSING photo — an existing photo can only be changed by staff.
 */
exports.uploadCheckInPhoto = async (req, res) => {
  try {
    const { photoToken } = req.body;
    if (!photoToken || !req.file) {
      return res.status(400).json({ status: 'error', message: 'Photo and check-in session are required. Please check in again.' });
    }

    let userId;
    try {
      const decoded = jwt.verify(photoToken, process.env.JWT_SECRET);
      if (decoded.typ !== PHOTO_TOKEN_TYP || !decoded.sub) throw new Error('wrong token type');
      userId = decoded.sub;
    } catch {
      return res.status(401).json({ status: 'error', message: 'Check-in session expired. Please enter your number again.' });
    }

    const user = await User.findById(userId);
    if (!user || user.isDeleted) {
      return res.status(404).json({ status: 'error', message: 'Member not found' });
    }
    if (user.isFrozen) {
      return res.status(403).json({ status: 'error', message: 'Membership is frozen. Please see reception.' });
    }
    if (hasRealPhoto(user)) {
      return res.status(409).json({ status: 'error', message: 'A photo is already on file. Please check in again with your number.' });
    }

    // Upload compressed photo to Cloudinary as pendingPhoto (requires staff approval)
    const photoUrl = await uploadToCloudinary(req.file.buffer, req.file.mimetype, 'gym-users');
    if (user.pendingPhoto && user.pendingPhoto.includes('cloudinary.com')) {
      const oldId = extractCloudinaryPublicId(user.pendingPhoto);
      if (oldId) deleteFromCloudinary(oldId).catch(() => {});
    }
    user.pendingPhoto = photoUrl;
    await user.save();

    // Record today's attendance punch automatically after photo upload
    const istDate = istDateString();
    const daysLeft = istDaysLeft(user.endDate);
    const status = membershipStatus(daysLeft);

    let punch = await Attendance.findOne({ userId: user._id, date: istDate });
    let isNewPunch = false;
    if (!punch) {
      const saved = await savePunchOnce({
        userId: user._id,
        userName: user.name,
        userPhone: user.phone,
        plan: user.plan,
        date: istDate,
        checkInTime: new Date(),
        status,
        paymentStatus: user.paymentStatus || 'confirmed',
        method: 'photo_onboarding'
      });
      punch = saved.punch;
      isNewPunch = !saved.alreadyCheckedIn;
    }

    const userPayload = buildUserPayload(user, daysLeft, status);

    if (isNewPunch) {
      broadcastToReception({
        type: 'CHECK_IN',
        user: { ...userPayload, phone: user.phone }, // staff-only stream: full number
        checkInTime: punch.checkInTime,
        status
      });
    }

    broadcastToReception({
      type: 'PENDING_PHOTO',
      userId: String(user._id),
      userName: user.name,
      userPhone: user.phone,
      pendingPhoto: photoUrl
    });

    res.status(200).json({
      status: 'success',
      photoPendingApproval: true,
      message: `Photo submitted for ${user.name}! Please see reception to approve your photo.`,
      user: userPayload,
      data: punch
    });
  } catch (error) {
    console.error('Error in uploadCheckInPhoto:', error);
    res.status(500).json({ status: 'error', message: 'Photo upload failed. Please try again or see reception.' });
  }
};

// Every kiosk photo still waiting for staff. The live stream only announces new ones, so
// photos sent while the attendance screen was closed (or to another server instance)
// were never shown and stayed pending forever.
exports.listPendingPhotos = async (req, res) => {
  try {
    const onlyIds = await assignedMemberIds(req);
    const users = await User.find({ pendingPhoto: { $nin: [null, ''] }, isDeleted: { $ne: true }, ...(onlyIds && { _id: { $in: onlyIds } }) })
      .select('name phone pendingPhoto')
      .sort({ updatedAt: -1 })
      .limit(100)
      .lean();
    res.status(200).json({
      status: 'success',
      data: users.map(u => ({ userId: String(u._id), userName: u.name, userPhone: u.phone, pendingPhoto: u.pendingPhoto }))
    });
  } catch (error) {
    console.error('Error in listPendingPhotos:', error);
    res.status(500).json({ status: 'error', message: 'Failed to load pending photos' });
  }
};

exports.approveCheckInPhoto = async (req, res) => {
  try {
    const user = await User.findById(req.params.userId);
    if (!user || user.isDeleted) {
      return res.status(404).json({ status: 'error', message: 'Member not found' });
    }
    if (!user.pendingPhoto) {
      return res.status(400).json({ status: 'error', message: 'No pending photo to approve' });
    }
    const oldPhoto = user.photo;
    user.photo = user.pendingPhoto;
    user.pendingPhoto = null;
    await user.save();
    require('./userController').invalidateUserCaches();
    // The replaced photo is no longer used anywhere: remove it now that the new one is saved
    if (oldPhoto && oldPhoto !== user.photo && oldPhoto.includes('cloudinary.com')) {
      const oldId = extractCloudinaryPublicId(oldPhoto);
      if (oldId) deleteFromCloudinary(oldId).catch(() => {});
    }
    res.status(200).json({ status: 'success', message: `Photo approved for ${user.name}.`, photo: user.photo });
  } catch (error) {
    console.error('Error in approveCheckInPhoto:', error);
    res.status(500).json({ status: 'error', message: 'Failed to approve photo' });
  }
};

exports.rejectCheckInPhoto = async (req, res) => {
  try {
    const user = await User.findById(req.params.userId);
    if (!user || user.isDeleted) {
      return res.status(404).json({ status: 'error', message: 'Member not found' });
    }
    if (user.pendingPhoto && user.pendingPhoto.includes('cloudinary.com')) {
      const pid = extractCloudinaryPublicId(user.pendingPhoto);
      if (pid) deleteFromCloudinary(pid).catch(() => {});
    }
    user.pendingPhoto = null;
    await user.save();
    res.status(200).json({ status: 'success', message: `Pending photo rejected for ${user.name}.` });
  } catch (error) {
    console.error('Error in rejectCheckInPhoto:', error);
    res.status(500).json({ status: 'error', message: 'Failed to reject photo' });
  }
};

/**
 * Standard Admin Check-In
 */
exports.checkInMember = async (req, res) => {
  return exports.publicCheckIn(req, res);
};

/**
 * Get all check-ins for a specific date (defaults to today)
 */
/**
 * The usual day, for the dashboard: check-ins on the same weekday over the last four weeks,
 * averaged per half hour from 5 am to 11 pm. Days with no check-ins (closed, or before the gym
 * started using the app) are left out of the average. Counts only, never names.
 */
const USUAL_START_H = 5;
const USUAL_END_H = 23;
const USUAL_BIN_MIN = 30;
exports.getUsualDay = async (req, res) => {
  try {
    const DAY = 86_400_000;
    const dates = [7, 14, 21, 28].map((n) => istDateString(new Date(Date.now() - n * DAY)));
    const rows = await Attendance.find({ date: { $in: dates } }, { date: 1, checkInTime: 1, _id: 0 }).lean();
    const nBins = ((USUAL_END_H - USUAL_START_H) * 60) / USUAL_BIN_MIN;
    const sums = new Array(nBins).fill(0);
    let early = 0;
    const seen = new Set();
    for (const r of rows) {
      const t = r.checkInTime ? new Date(r.checkInTime) : null;
      if (!t || Number.isNaN(t.getTime())) continue;
      seen.add(r.date);
      const minute = ((Math.floor(t.getTime() / 60_000) + 330) % 1440 + 1440) % 1440; // IST minute of day
      if (minute < USUAL_START_H * 60) early += 1;
      else if (minute < USUAL_END_H * 60) sums[Math.floor((minute - USUAL_START_H * 60) / USUAL_BIN_MIN)] += 1;
    }
    const days = seen.size;
    const avg = (v) => (days ? Math.round((v / days) * 100) / 100 : 0);
    res.status(200).json({
      // The date it was worked out for, so a client just past midnight can tell it is stale
      status: 'success', date: istDateString(), days, startHour: USUAL_START_H, binMinutes: USUAL_BIN_MIN,
      early: avg(early), bins: sums.map(avg),
    });
  } catch (error) {
    console.error('Usual day error:', error);
    res.status(500).json({ status: 'error', message: 'Failed to load the usual day' });
  }
};

/** Counts only, for the dashboard charts: the last 30 days, weekday strength and busy hours. */
exports.getTrend = async (req, res) => {
  try {
    const DAY = 86_400_000;
    const now = Date.now();
    const dates = Array.from({ length: 30 }, (_, i) => istDateString(new Date(now - (29 - i) * DAY)));
    // Weekday and hour figures use the 28 days before today: exactly four of each weekday
    const history = new Set(Array.from({ length: 28 }, (_, i) => istDateString(new Date(now - (i + 1) * DAY))));
    const oldest = [dates[0], ...history].sort()[0];
    const rows = await Attendance.find({ date: { $gte: oldest } }, { date: 1, checkInTime: 1, _id: 0 }).lean();

    const perDay = new Map(dates.map((d) => [d, 0]));
    const weekdays = new Array(7).fill(0);
    const hours = new Array(24).fill(0);
    const hourDays = new Set();
    for (const r of rows) {
      if (perDay.has(r.date)) perDay.set(r.date, perDay.get(r.date) + 1);
      if (!history.has(r.date)) continue;
      weekdays[(new Date(`${r.date}T12:00:00+05:30`).getUTCDay() + 6) % 7] += 1;
      const t = r.checkInTime ? new Date(r.checkInTime) : null;
      if (!t || Number.isNaN(t.getTime())) continue;
      hourDays.add(r.date);
      const minute = ((Math.floor(t.getTime() / 60_000) + 330) % 1440 + 1440) % 1440; // IST minute of day
      hours[Math.floor(minute / 60)] += 1;
    }
    const round = (v) => Math.round(v * 100) / 100;
    const n = hourDays.size;
    res.status(200).json({
      status: 'success', date: istDateString(),
      days: dates.map((date) => ({ date, count: perDay.get(date) })),
      weekdays: weekdays.map((v) => round(v / 4)),
      hours: hours.map((v) => (n ? round(v / n) : 0)),
      hoursDays: n,
    });
  } catch (error) {
    console.error('Attendance trend error:', error);
    res.status(500).json({ status: 'error', message: 'Failed to load the attendance trend' });
  }
};

exports.getDateAttendance = async (req, res) => {
  try {
    const todayIst = istDateString();
    const dateStr = req.query.date || todayIst;
    // Must be a plain YYYY-MM-DD string (an object like date[$ne]= would match every record)
    if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      return res.status(400).json({ status: 'error', message: 'Invalid date. Expected YYYY-MM-DD' });
    }
    const isToday = dateStr === todayIst;

    const onlyIds = await assignedMemberIds(req);
    const checkIns = await Attendance.find({ date: dateStr, ...(onlyIds && { userId: { $in: onlyIds } }) })
      .populate('userId', 'paymentStatus endDate plan photo')
      .sort({ checkInTime: -1 })
      .lean();

    // Today: show each member's CURRENT status so reception sees renewals/payments instantly.
    // Past dates: keep what was recorded at check-in — a member who was expired that day and
    // renewed later must still show as expired in the history.
    const enrichedCheckIns = !isToday ? checkIns : checkIns.map(item => {
      let liveStatus = item.status;
      let daysLeft = null;
      if (item.userId && item.userId.endDate) {
        daysLeft = istDaysLeft(item.userId.endDate);
        liveStatus = membershipStatus(daysLeft);
      }
      return {
        ...item,
        status: liveStatus,
        // Lifted so the polling fallback's live check-in card can show expiry + photo
        endDate: item.userId?.endDate || null,
        daysLeft,
        photo: item.userId?.photo || null,
        plan: item.userId?.plan || item.plan,
        paymentStatus: item.userId?.paymentStatus || item.paymentStatus || 'confirmed'
      };
    });

    res.status(200).json({
      status: 'success',
      date: dateStr,
      count: enrichedCheckIns.length,
      data: enrichedCheckIns
    });
  } catch (error) {
    console.error('Error fetching attendance:', error);
    res.status(500).json({ status: 'error', message: 'Something went wrong. Please try again.' });
  }
};

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const istDayNumber = (date) => Math.floor((new Date(date).getTime() + IST_OFFSET_MS) / DAY_MS);

/**
 * Absence counts from the LATEST of: last punch, the current plan's start, the last resume
 * from a freeze (a member back from a 3-week freeze isn't "absent 3 weeks"). Falls back to
 * the original join date. Exported for tests.
 */
const absenceReferenceDate = (u, lastPunch) => {
  const times = [lastPunch, u.startDate, ...((u.freezeHistory || []).map((f) => f && f.resumedAt))]
    .map((d) => (d ? new Date(d).getTime() : NaN))
    .filter((t) => !Number.isNaN(t));
  if (times.length) return new Date(Math.max(...times));
  return u.originalJoinDate ? new Date(u.originalJoinDate) : null;
};
exports.absenceReferenceDate = absenceReferenceDate;

/** Birthday match in IST; a 29 Feb birthday is celebrated on 28 Feb in non-leap years */
const isLeapYear = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const birthdayMatchesToday = (dob, todayIst) => {
  const [y, m, d] = todayIst.split('-').map(Number);
  const [, bm, bd] = istDateString(new Date(dob)).split('-').map(Number);
  if (bm === m && bd === d) return true;
  return bm === 2 && bd === 29 && m === 2 && d === 28 && !isLeapYear(y);
};
exports.birthdayMatchesToday = birthdayMatchesToday;

/**
 * Active, confirmed members who have not checked in for N+ days (default 7).
 */
exports.getAbsentMembers = async (req, res) => {
  try {
    const days = Math.min(90, Math.max(1, parseInt(req.query.days, 10) || 7));
    const now = Date.now();
    const today = istDayNumber(now);

    const userQuery = {
      isDeleted: { $ne: true },
      isFrozen: { $ne: true },
      paymentStatus: 'confirmed',
      // Whose plan ends today still counts (it runs to the end of the day)
      endDate: { $gte: istStartOfDay(new Date()) },
    };
    if (req.user && req.user.staffRole === 'trainer') {
      userQuery.assignedTrainer = req.user.id;
    }

    const activeUsers = await User.find(userQuery)
      .select('name phone plan endDate startDate originalJoinDate freezeHistory.resumedAt')
      .lean();

    // Who came in during the window is not absent: one indexed range read on `date`
    // (YYYY-MM-DD, IST) instead of grouping the whole attendance collection
    const windowStart = istDateString(new Date(now - (days - 1) * DAY_MS));
    const ids = activeUsers.map((u) => u._id);
    const recent = new Set((await Attendance.distinct('userId', { userId: { $in: ids }, date: { $gte: windowStart } })).map(String));
    const candidates = activeUsers.filter((u) => !recent.has(String(u._id)));

    // Last punch of the rest only, newest first per member (uses the userId+date index)
    const lastPunches = candidates.length
      ? await Attendance.aggregate([
        { $match: { userId: { $in: candidates.map((u) => u._id) } } },
        { $sort: { userId: 1, date: -1 } },
        { $group: { _id: '$userId', lastCheckIn: { $first: '$checkInTime' } } },
      ])
      : [];
    const lastMap = new Map(lastPunches.map((p) => [String(p._id), p.lastCheckIn]));

    const absent = [];
    for (const u of candidates) {
      const last = lastMap.get(String(u._id)) || null;
      const refDate = absenceReferenceDate(u, last);
      if (!refDate) continue;
      // Whole India calendar days since, not 24-hour blocks
      const daysAbsent = today - istDayNumber(refDate);
      if (daysAbsent >= days) {
        absent.push({
          _id: u._id,
          name: u.name,
          phone: u.phone || '',
          plan: u.plan,
          endDate: u.endDate,
          lastCheckIn: last,
          daysAbsent,
        });
      }
    }

    absent.sort((a, b) => b.daysAbsent - a.daysAbsent);
    res.status(200).json({ status: 'success', days, count: absent.length, data: absent });
  } catch (error) {
    console.error('Error fetching absent members:', error);
    res.status(500).json({ status: 'error', message: 'Failed to load absent members' });
  }
};

/**
 * Birthdays today (IST) + workout milestones (25, 50, 100, 150, 200, 300, 500) hit today.
 */
exports.getTodayMilestones = async (req, res) => {
  try {
    const todayIst = istDateString();
    const [, mStr, dStr] = todayIst.split('-');
    const targetMonth = Number(mStr);
    const targetDay = Number(dStr);

    const onlyIds = await assignedMemberIds(req);
    // Only today's birthdays come back from the database (month/day in IST), not every
    // member with a date of birth. 28 Feb in a non-leap year also brings 29 Feb birthdays.
    const targetYear = Number(todayIst.slice(0, 4));
    const dayPairs = [[targetMonth, targetDay]];
    if (targetMonth === 2 && targetDay === 28 && !isLeapYear(targetYear)) dayPairs.push([2, 29]);
    const IST_TZ = 'Asia/Kolkata';
    const usersWithDob = await User.find({
      isDeleted: { $ne: true },
      dob: { $type: 'date' },
      ...(onlyIds && { _id: { $in: onlyIds } }),
      // ($cond: a legacy non-date dob must not make $month fail the whole query)
      $expr: {
        $cond: [
          { $eq: [{ $type: '$dob' }, 'date'] },
          {
            $or: dayPairs.map(([m, d]) => ({
              $and: [
                { $eq: [{ $month: { date: '$dob', timezone: IST_TZ } }, m] },
                { $eq: [{ $dayOfMonth: { date: '$dob', timezone: IST_TZ } }, d] },
              ],
            })),
          },
          false,
        ],
      },
    })
      .select('name phone dob')
      .lean();

    const birthdaysToday = usersWithDob.filter((u) => birthdayMatchesToday(u.dob, todayIst));

    const MILESTONES = new Set([25, 50, 100, 150, 200, 300, 500]);
    const todayCheckIns = await Attendance.find({ date: todayIst, ...(onlyIds && { userId: { $in: onlyIds } }) }).select('userId').lean();
    let workoutMilestones = [];

    if (todayCheckIns.length > 0) {
      const todayIds = todayCheckIns.map((c) => c.userId);
      const totals = await Attendance.aggregate([
        { $match: { userId: { $in: todayIds } } },
        { $group: { _id: '$userId', total: { $sum: 1 } } },
      ]);
      const hitIds = totals.filter((t) => MILESTONES.has(t.total));
      if (hitIds.length > 0) {
        const hitUsers = await User.find({ _id: { $in: hitIds.map((h) => h._id) }, isDeleted: { $ne: true } })
          .select('name phone')
          .lean();
        const userMap = new Map(hitUsers.map((u) => [String(u._id), u]));
        workoutMilestones = hitIds
          .map((h) => {
            const u = userMap.get(String(h._id));
            return u ? { _id: u._id, name: u.name, phone: u.phone || '', totalWorkouts: h.total } : null;
          })
          .filter(Boolean);
      }
    }

    res.status(200).json({
      status: 'success',
      data: { birthdaysToday, workoutMilestones },
    });
  } catch (error) {
    console.error('Error fetching milestones:', error);
    res.status(500).json({ status: 'error', message: 'Failed to load celebrations' });
  }
};

/**
 * Get individual member attendance summary & monthly streak
 */
exports.getMemberAttendanceStats = async (req, res) => {
  try {
    const { userId } = req.params;
    if (!userId || !/^[0-9a-fA-F]{24}$/.test(userId)) {
      return res.status(400).json({ status: 'error', message: 'Valid user ID is required' });
    }

    // IST month (UTC would count the first 5.5h of a month into the previous one)
    const currentMonth = istDateString().slice(0, 7);
    // Optional ?month=YYYY-MM for the admin calendar (defaults to the current IST month)
    const calendarMonth = req.query.month || currentMonth;
    if (typeof calendarMonth !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(calendarMonth)) {
      return res.status(400).json({ status: 'error', message: 'Invalid month format. Expected YYYY-MM' });
    }

    // `date` is a 'YYYY-MM-DD' string: a range is index-friendly and exact for a month
    const monthRange = (m) => ({ $gte: `${m}-01`, $lte: `${m}-31` });
    const LOG_FIELDS = 'date checkInTime status method';

    const [totalPunches, monthPunches, recentLogs, monthLogs] = await Promise.all([
      Attendance.countDocuments({ userId }),
      Attendance.countDocuments({ userId, date: monthRange(currentMonth) }),
      Attendance.find({ userId })
        .select(LOG_FIELDS)
        .sort({ date: -1, checkInTime: -1 })
        .limit(30)
        .lean(),
      // Full month for the calendar, so older months are not cut off by the 30-row list
      Attendance.find({ userId, date: monthRange(calendarMonth) })
        .select(LOG_FIELDS)
        .sort({ date: 1 })
        .lean()
    ]);

    res.status(200).json({
      status: 'success',
      data: {
        totalDays: totalPunches,
        monthDays: monthPunches,
        recentLogs,
        calendarMonth,
        monthLogs
      }
    });
  } catch (error) {
    console.error('Error fetching member attendance stats:', error);
    res.status(500).json({ status: 'error', message: 'Something went wrong. Please try again.' });
  }
};

/**
 * Delete a specific attendance punch record (without affecting the user)
 */
exports.deletePunch = async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || !/^[0-9a-fA-F]{24}$/.test(id)) {
      return res.status(400).json({ status: 'error', message: 'Valid attendance ID is required' });
    }

    const punch = await Attendance.findById(id);
    if (!punch) {
      return res.status(404).json({ status: 'error', message: 'Attendance punch record not found' });
    }

    await Attendance.findByIdAndDelete(id);

    // Notify connected SSE reception monitors to refresh
    broadcastToReception({
      type: 'punch_deleted',
      attendanceId: id,
      userId: punch.userId,
      userName: punch.userName,
      date: punch.date
    });

    res.status(200).json({
      status: 'success',
      message: `Attendance punch for ${punch.userName} deleted successfully`
    });
  } catch (error) {
    console.error('Error deleting punch record:', error);
    res.status(500).json({ status: 'error', message: 'Something went wrong. Please try again.' });
  }
};

/* ------------------------------ kiosk pairing ------------------------------ */

// Staff: a one-time 6-digit code (10 minutes) to type on the gym's tablet
exports.createKioskPairCode = async (req, res) => {
  try {
    const { code, expiresAt } = await guard.createPairCode();
    res.set('Cache-Control', 'no-store');
    res.status(201).json({ status: 'success', data: { code, expiresAt } });
  } catch (error) {
    console.error('createKioskPairCode error:', error);
    res.status(500).json({ status: 'error', message: 'Could not make a pairing code' });
  }
};

exports.getKioskStatus = async (req, res) => {
  try {
    res.status(200).json({ status: 'success', data: await guard.getKioskStatus() });
  } catch (error) {
    console.error('getKioskStatus error:', error);
    res.status(500).json({ status: 'error', message: 'Could not load kiosk status' });
  }
};

// Staff: sign every kiosk out (lost tablet, staff change)
exports.unpairAllKiosks = async (req, res) => {
  try {
    await guard.unpairAllKiosks();
    res.status(200).json({ status: 'success', message: 'Every kiosk is signed out. Pair the gym’s tablet again.' });
  } catch (error) {
    console.error('unpairAllKiosks error:', error);
    res.status(500).json({ status: 'error', message: 'Could not sign the kiosks out' });
  }
};

// Tablet: trade the code for a kiosk key (kept on the tablet)
exports.pairKiosk = async (req, res) => {
  try {
    const result = await guard.claimPairCode(req.body?.code, req.body?.label);
    if (!result.ok) {
      const message = result.reason === 'wrong'
        ? (result.attemptsLeft > 0
          ? `That code isn’t right. ${result.attemptsLeft} ${result.attemptsLeft === 1 ? 'try' : 'tries'} left.`
          : 'That code isn’t right. Ask staff for a new one.')
        : result.reason === 'format'
          ? 'Enter the 6-digit code from the staff app.'
          : 'That code has expired or was used. Ask staff for a new one.';
      return res.status(result.reason === 'format' ? 400 : 401).json({ status: 'error', message });
    }
    res.set('Cache-Control', 'no-store');
    res.status(200).json({ status: 'success', kioskToken: result.token });
  } catch (error) {
    console.error('pairKiosk error:', error);
    res.status(500).json({ status: 'error', message: 'Pairing failed. Please try again.' });
  }
};

// Tablet: is this screen still paired?
exports.kioskSession = (req, res) => {
  res.status(200).json({ status: 'success', data: { paired: true, label: req.kiosk?.label || '' } });
};

// Tablet: the live entrance QR (changes every 30 s) that members scan from the app
exports.kioskDoorCode = async (req, res) => {
  try {
    const door = guard.issueDoorCode(req.kiosk);
    const qrDataUrl = await require('qrcode').toDataURL(door.code, { margin: 1, scale: 8, errorCorrectionLevel: 'M' });
    res.set('Cache-Control', 'no-store');
    res.status(200).json({ status: 'success', data: { ...door, qrDataUrl } });
  } catch (error) {
    console.error('kioskDoorCode error:', error);
    res.status(500).json({ status: 'error', message: 'Could not make the entrance code' });
  }
};

exports.broadcastToReception = broadcastToReception;
exports.savePunchOnce = savePunchOnce;
exports.buildUserPayload = buildUserPayload;
exports.membershipStatus = membershipStatus;
