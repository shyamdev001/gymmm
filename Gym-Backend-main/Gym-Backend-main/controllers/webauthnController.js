const {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} = require('@simplewebauthn/server');
const User = require('../models/User');
const Attendance = require('../models/Attendance');
const Settings = require('../models/Settings');
const { broadcastToReception } = require('./attendanceController');
const { istDateString, istDaysLeft, istTimeString } = require('../utils/formatters');

const { siteOrigins, toOrigin, isProduction } = require('../config/origins');

const CHALLENGE_TTL_MS = 5 * 60 * 1000; // 5 minutes

// Passkeys are bound to the gym's own website only (localhost only outside production).
const ALLOWED_WEBAUTHN_ORIGINS = () => new Set(siteOrigins());

/**
 * One passkey identity for the whole site: with WEBAUTHN_RP_ID set to the bare domain
 * (yourgym.com), a fingerprint set up on www.yourgym.com also works on yourgym.com.
 * Without it, each address is its own identity. Set it before members enrol: changing it
 * later means everyone sets up again.
 */
const rpIdFor = (hostname) => {
  const configured = String(process.env.WEBAUTHN_RP_ID || '').trim().toLowerCase();
  if (configured && (hostname === configured || hostname.endsWith(`.${configured}`))) return configured;
  return hostname;
};

const getOriginAndRpId = (req) => {
  const originHeader = req.headers.origin;
  const allowed = ALLOWED_WEBAUTHN_ORIGINS();

  if (originHeader) {
    try {
      const parsed = new URL(originHeader);
      if (allowed.has(parsed.origin)) {
        return { origin: parsed.origin, rpID: rpIdFor(parsed.hostname) };
      }
      return null;
    } catch {
      return null;
    }
  }

  const fallback = toOrigin(process.env.FRONTEND_URL) || (isProduction() ? null : 'http://localhost:5173');
  if (!fallback) return null;
  return { origin: fallback, rpID: rpIdFor(new URL(fallback).hostname) };
};

const haversineMeters = (lat1, lon1, lat2, lon2) => {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

const getGymSettings = async () => {
  const s = await Settings.findOne().select('gymInfo.name gymInfo.geofence').lean();
  return {
    gymName: s?.gymInfo?.name || 'Gym',
    geofence: s?.gymInfo?.geofence || { enabled: false, latitude: null, longitude: null, radiusMeters: 100 },
  };
};

/**
 * Use up a fingerprint prompt before checking the answer, in one step, so two taps (or a
 * replayed answer) on the same prompt can't both pass. Returns false if it was already used.
 */
const claimChallenge = async (userId, challenge) => {
  const claimed = await User.findOneAndUpdate(
    { _id: userId, passkeyChallenge: challenge },
    { $set: { passkeyChallenge: null, passkeyChallengeAt: null } },
    { new: false }
  ).select('_id').lean();
  return Boolean(claimed);
};

// Phones indoors often report a rough position; give up to this much of their stated accuracy back
const MAX_GPS_SLACK_M = 50;

const isChallengeExpired = (challengeAt) => {
  if (!challengeAt) return true;
  return Date.now() - new Date(challengeAt).getTime() > CHALLENGE_TTL_MS;
};

// GET /api/member/passkey/status
exports.getPasskeyStatus = async (req, res) => {
  try {
    const user = await User.findById(req.member._id)
      .select('+passkeyCredential.credentialID +passkeyCredential.publicKey passkeyCredential.registeredAt passkeyCredential.deviceLabel')
      .lean();
    const { geofence } = await getGymSettings();
    const cred = user?.passkeyCredential;
    res.json({
      status: 'success',
      data: {
        registered: Boolean(cred?.credentialID && cred?.publicKey),
        registeredAt: cred?.registeredAt || null,
        deviceLabel: cred?.deviceLabel || '',
        geofenceEnabled: Boolean(geofence?.enabled && geofence?.latitude != null && geofence?.longitude != null),
        radiusMeters: Number(geofence?.radiusMeters) || 100,
      },
    });
  } catch (err) {
    console.error('getPasskeyStatus error:', err);
    res.status(500).json({ status: 'error', message: 'Failed to load fingerprint status' });
  }
};

// POST /api/member/passkey/register/options
exports.getRegisterOptions = async (req, res) => {
  try {
    const originInfo = getOriginAndRpId(req);
    if (!originInfo) {
      return res.status(403).json({ status: 'error', message: 'Untrusted origin for fingerprint registration.' });
    }

    const user = await User.findById(req.member._id)
      .select('name email phone +passkeyCredential.credentialID +passkeyChallenge +passkeyChallengeAt');
    if (!user) return res.status(404).json({ status: 'error', message: 'Member not found' });

    if (user.passkeyCredential?.credentialID) {
      return res.status(409).json({
        status: 'error',
        message: 'Fingerprint is already registered on a device. Ask the gym owner to reset it first.',
      });
    }

    const { gymName } = await getGymSettings();
    const options = await generateRegistrationOptions({
      rpName: gymName,
      rpID: originInfo.rpID,
      userName: user.phone || user.email || String(user._id),
      userDisplayName: user.name || 'Member',
      attestationType: 'none',
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
        residentKey: 'preferred',
      },
    });

    await User.updateOne(
      { _id: user._id },
      { $set: { passkeyChallenge: options.challenge, passkeyChallengeAt: new Date() } }
    );

    res.json({ status: 'success', options });
  } catch (err) {
    console.error('getRegisterOptions error:', err);
    res.status(500).json({ status: 'error', message: 'Could not start fingerprint setup' });
  }
};

// POST /api/member/passkey/register/verify
exports.verifyRegister = async (req, res) => {
  try {
    const originInfo = getOriginAndRpId(req);
    if (!originInfo) {
      return res.status(403).json({ status: 'error', message: 'Untrusted origin for fingerprint registration.' });
    }

    const user = await User.findById(req.member._id)
      .select('+passkeyCredential.credentialID +passkeyChallenge +passkeyChallengeAt');
    if (!user || !user.passkeyChallenge || isChallengeExpired(user.passkeyChallengeAt)) {
      return res.status(400).json({ status: 'error', message: 'Registration session expired. Please try again.' });
    }
    if (user.passkeyCredential?.credentialID) {
      return res.status(409).json({
        status: 'error',
        message: 'Fingerprint is already registered on a device.',
      });
    }
    if (!req.body?.response || typeof req.body.response !== 'object') {
      return res.status(400).json({ status: 'error', message: 'Missing fingerprint response payload.' });
    }

    const regChallenge = user.passkeyChallenge;
    if (!(await claimChallenge(user._id, regChallenge))) {
      return res.status(400).json({ status: 'error', message: 'Registration session expired. Please try again.' });
    }
    const verification = await verifyRegistrationResponse({
      response: req.body.response,
      expectedChallenge: regChallenge,
      expectedOrigin: originInfo.origin,
      expectedRPID: originInfo.rpID,
      requireUserVerification: true,
    });

    if (!verification.verified || !verification.registrationInfo) {
      return res.status(400).json({ status: 'error', message: 'Fingerprint verification failed' });
    }

    const { credential } = verification.registrationInfo;
    const registeredAt = new Date();
    const deviceLabel = typeof req.body.deviceLabel === 'string' ? req.body.deviceLabel.slice(0, 60) : '';

    // Only if nothing was set up meanwhile (another phone, or a reset racing this one)
    const saved = await User.updateOne(
      { _id: user._id, 'passkeyCredential.credentialID': null },
      {
        $set: {
          passkeyCredential: {
            credentialID: credential.id,
            publicKey: Buffer.from(credential.publicKey).toString('base64url'),
            counter: credential.counter || 0,
            transports: Array.isArray(credential.transports) ? credential.transports : [],
            registeredAt,
            deviceLabel,
          },
          passkeyChallenge: null,
          passkeyChallengeAt: null,
        },
      }
    );

    if (saved.matchedCount === 0) {
      return res.status(409).json({ status: 'error', message: 'Fingerprint is already registered on a device.' });
    }

    res.json({
      status: 'success',
      message: 'Fingerprint check-in enabled on this phone!',
      data: {
        registered: true,
        registeredAt,
      },
    });
  } catch (err) {
    console.error('verifyRegister error:', err);
    // The library's reasons are technical (origins, signatures): keep them in the log
    res.status(400).json({ status: 'error', message: 'Fingerprint setup didn’t work. Please try again.' });
  }
};

// POST /api/member/passkey/checkin/options
exports.getCheckInOptions = async (req, res) => {
  try {
    const originInfo = getOriginAndRpId(req);
    if (!originInfo) {
      return res.status(403).json({ status: 'error', message: 'Untrusted origin for fingerprint check-in.' });
    }

    const user = await User.findById(req.member._id)
      .select('isFrozen isDeleted +passkeyCredential.credentialID +passkeyCredential.publicKey +passkeyCredential.transports');
    if (!user || user.isDeleted) {
      return res.status(404).json({ status: 'error', message: 'Member not found' });
    }
    if (user.isFrozen) {
      return res.status(403).json({ status: 'error', message: 'Your membership is currently frozen.' });
    }
    if (!user.passkeyCredential?.credentialID || !user.passkeyCredential?.publicKey) {
      return res.status(404).json({
        status: 'error',
        code: 'NOT_SET_UP',
        message: 'Fingerprint check-in isn’t set up for you any more. Set it up again on this phone.',
      });
    }

    const todayStr = istDateString();
    const existing = await Attendance.findOne({ userId: user._id, date: todayStr }).lean();
    if (existing) {
      return res.status(409).json({
        status: 'error',
        alreadyCheckedIn: true,
        message: `Already checked in today at ${istTimeString(existing.checkInTime)}.`,
        data: { checkInTime: existing.checkInTime, method: existing.method },
      });
    }

    const options = await generateAuthenticationOptions({
      rpID: originInfo.rpID,
      userVerification: 'required',
      allowCredentials: [
        {
          id: user.passkeyCredential.credentialID,
          transports: user.passkeyCredential.transports || [],
        },
      ],
    });

    await User.updateOne(
      { _id: user._id },
      { $set: { passkeyChallenge: options.challenge, passkeyChallengeAt: new Date() } }
    );

    res.json({ status: 'success', options });
  } catch (err) {
    console.error('getCheckInOptions error:', err);
    res.status(500).json({ status: 'error', message: 'Could not start fingerprint check-in' });
  }
};

// POST /api/member/passkey/checkin/verify
exports.verifyCheckIn = async (req, res) => {
  try {
    const originInfo = getOriginAndRpId(req);
    if (!originInfo) {
      return res.status(403).json({ status: 'error', message: 'Untrusted origin for fingerprint check-in.' });
    }

    const user = await User.findById(req.member._id).select(
      '_id name phone photo plan endDate paymentStatus hasCustomPin isFrozen isDeleted ' +
      '+passkeyCredential.credentialID +passkeyCredential.publicKey +passkeyCredential.counter +passkeyCredential.transports ' +
      '+passkeyChallenge +passkeyChallengeAt'
    );
    if (!user || user.isDeleted) {
      return res.status(404).json({ status: 'error', message: 'Member not found' });
    }
    if (user.isFrozen) {
      return res.status(403).json({ status: 'error', message: 'Your membership is currently frozen.' });
    }
    if (!user.passkeyChallenge || isChallengeExpired(user.passkeyChallengeAt)) {
      return res.status(400).json({ status: 'error', message: 'Check-in session expired. Please try again.' });
    }
    if (!user.passkeyCredential?.credentialID || !user.passkeyCredential?.publicKey) {
      return res.status(400).json({ status: 'error', message: 'No registered fingerprint found.' });
    }
    if (!req.body?.response || typeof req.body.response !== 'object') {
      return res.status(400).json({ status: 'error', message: 'Missing fingerprint response payload.' });
    }

    // 1. Optional GPS geofence check (stops home check-ins)
    const { geofence } = await getGymSettings();
    if (geofence?.enabled && geofence?.latitude != null && geofence?.longitude != null) {
      const lat = Number(req.body.latitude);
      const lng = Number(req.body.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        return res.status(400).json({
          status: 'error',
          code: 'LOCATION_NEEDED',
          message: 'The gym needs your location to check you in. Allow location and try again.',
        });
      }
      const dist = Math.round(haversineMeters(lat, lng, geofence.latitude, geofence.longitude));
      const allowedRadius = Number(geofence.radiusMeters) || 100;
      const accuracy = Number(req.body.accuracy);
      const slack = Number.isFinite(accuracy) && accuracy > 0 ? Math.min(MAX_GPS_SLACK_M, accuracy) : 0;
      if (dist - slack > allowedRadius) {
        return res.status(403).json({
          status: 'error',
          message: `You are ${dist}m away from the gym. Please check in within ${allowedRadius}m.`,
        });
      }
    }

    // 2. Use up the prompt, then verify the WebAuthn fingerprint signature
    const authChallenge = user.passkeyChallenge;
    if (!(await claimChallenge(user._id, authChallenge))) {
      return res.status(400).json({ status: 'error', message: 'Check-in session expired. Please try again.' });
    }
    const verification = await verifyAuthenticationResponse({
      response: req.body.response,
      expectedChallenge: authChallenge,
      expectedOrigin: originInfo.origin,
      expectedRPID: originInfo.rpID,
      credential: {
        id: user.passkeyCredential.credentialID,
        publicKey: new Uint8Array(Buffer.from(user.passkeyCredential.publicKey, 'base64url')),
        counter: user.passkeyCredential.counter || 0,
        transports: user.passkeyCredential.transports || [],
      },
      requireUserVerification: true,
    });

    if (!verification.verified) {
      return res.status(401).json({ status: 'error', message: 'Fingerprint verification failed' });
    }

    // The prompt is already used up (claimChallenge); keep the signature counter current
    await User.updateOne(
      { _id: user._id },
      { $set: { 'passkeyCredential.counter': verification.authenticationInfo.newCounter } }
    );

    const todayStr = istDateString();
    const existing = await Attendance.findOne({ userId: user._id, date: todayStr }).lean();
    if (existing) {
      return res.status(200).json({
        status: 'success',
        alreadyCheckedIn: true,
        message: 'Already checked in for today!',
        data: { checkInTime: existing.checkInTime, method: existing.method },
      });
    }

    const daysLeft = istDaysLeft(user.endDate);
    const attStatus = daysLeft < 0 ? 'expired' : daysLeft <= 7 ? 'expiring' : 'active';

    let record;
    try {
      record = await Attendance.create({
        userId: user._id,
        userName: user.name,
        userPhone: user.phone,
        plan: user.plan,
        date: todayStr,
        checkInTime: new Date(),
        status: attStatus,
        paymentStatus: user.paymentStatus || 'confirmed',
        method: 'fingerprint',
      });
    } catch (dupErr) {
      if (dupErr && dupErr.code === 11000) {
        const dup = await Attendance.findOne({ userId: user._id, date: todayStr }).lean();
        if (dup) {
          return res.status(200).json({
            status: 'success',
            alreadyCheckedIn: true,
            message: 'Already checked in for today!',
            data: { checkInTime: dup.checkInTime, method: dup.method },
          });
        }
      }
      throw dupErr;
    }

    // Match exact SSE shape consumed by AttendanceSection.tsx (payload.type === 'CHECK_IN' && payload.user)
    if (typeof broadcastToReception === 'function') {
      broadcastToReception({
        type: 'CHECK_IN',
        user: {
          id: user._id,
          name: user.name,
          phone: user.phone,
          photo: user.photo,
          plan: user.plan,
          endDate: user.endDate,
          daysLeft,
          status: attStatus,
          paymentStatus: user.paymentStatus || 'confirmed',
          hasCustomPin: Boolean(user.hasCustomPin),
        },
        checkInTime: record.checkInTime,
        status: attStatus,
        method: 'fingerprint',
      });
    }

    res.status(201).json({
      status: 'success',
      alreadyCheckedIn: false,
      message: `Checked in! Welcome, ${user.name.split(' ')[0]}!`,
      data: {
        checkInTime: record.checkInTime,
        status: attStatus,
        daysLeft,
        method: 'fingerprint',
      },
    });
  } catch (err) {
    console.error('verifyCheckIn error:', err);
    res.status(400).json({ status: 'error', message: 'Fingerprint check didn’t work. Please try again.' });
  }
};

// GET /api/users/:id/passkey (staff: is fingerprint check-in set up for this member?)
exports.getMemberPasskey = async (req, res) => {
  try {
    const user = await User.findById(req.params.id)
      .select('+passkeyCredential.credentialID passkeyCredential.registeredAt passkeyCredential.deviceLabel')
      .lean();
    if (!user) return res.status(404).json({ status: 'error', message: 'Member not found' });
    const cred = user.passkeyCredential || {};
    res.json({
      status: 'success',
      data: { registered: Boolean(cred.credentialID), registeredAt: cred.registeredAt || null, deviceLabel: cred.deviceLabel || '' },
    });
  } catch (err) {
    console.error('getMemberPasskey error:', err);
    res.status(500).json({ status: 'error', message: 'Failed to load fingerprint status' });
  }
};

// DELETE /api/users/:id/passkey (Owner only — lets member re-register on a new phone)
exports.resetMemberPasskey = async (req, res) => {
  try {
    const user = await User.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          passkeyCredential: {
            credentialID: null,
            publicKey: null,
            counter: 0,
            transports: [],
            registeredAt: null,
            deviceLabel: '',
          },
          passkeyChallenge: null,
          passkeyChallengeAt: null,
        },
      },
      { new: true }
    ).select('_id name');

    if (!user) return res.status(404).json({ status: 'error', message: 'Member not found' });
    res.json({ status: 'success', message: `Fingerprint reset for ${user.name}.` });
  } catch (err) {
    console.error('resetMemberPasskey error:', err);
    res.status(500).json({ status: 'error', message: 'Failed to reset fingerprint' });
  }
};
