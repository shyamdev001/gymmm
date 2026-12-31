const Settings = require('../models/Settings');
const { clearSettingsCache, getSettings: getCachedSettingsRaw, isOfferLive } = require('../utils/formatters');
const { getBranding } = require('../utils/branding');

const v = require('../utils/validate');

const VALID_HEX = /^#[0-9a-fA-F]{6}$/;
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

// Gym info text fields and their longest sensible length. Only these (plus theme, features,
// geofence, foundedYear handled below) are saved; any other key is dropped.
const GYM_TEXT = {
  name: 80, address: 300, phone: 40, businessHours: 200, shortName: 30, tagline: 150, city: 60,
  ownerName: 80, aboutStory: 3000
};
const FOOTER_TEXT = { paymentMethods: 150, contactPhone: 40 };
const HOURS_TEXT = { days: 80, morningHours: 80, eveningHours: 80 };

/** Check and clean the gym info text, links, emails and WhatsApp number (throws InputError). */
const cleanGymInfoText = (g) => {
  const out = {};
  const put = (obj, key, val) => { if (val !== undefined) obj[key] = val; };
  // '' clears a field; anything else is checked
  const textOrEmpty = (val, field, max, label) => (val === '' ? '' : v.text(val, field, { label, max }));
  for (const [k, max] of Object.entries(GYM_TEXT)) {
    if (g[k] !== undefined) put(out, k, textOrEmpty(g[k], k, max, k === 'name' ? 'Gym name' : k));
  }
  if (g.name !== undefined && !out.name) v.fail('name', 'The gym needs a name.');
  if (g.email !== undefined) out.email = g.email === '' ? '' : v.email(g.email, 'email');
  if (g.website !== undefined) out.website = g.website === '' ? '' : v.webUrl(g.website, 'website', { label: 'Website' });
  if (g.logoUrl !== undefined) out.logoUrl = g.logoUrl === '' ? '' : v.webUrl(g.logoUrl, 'logoUrl', { label: 'Logo link', max: 500 });
  if (g.socialLinks !== undefined) {
    if (!isObj(g.socialLinks)) v.fail('socialLinks', 'Social links must be a list of links.');
    const sl = {};
    for (const k of ['instagram', 'facebook', 'youtube']) {
      if (g.socialLinks[k] !== undefined) sl[k] = g.socialLinks[k] === '' ? '' : v.webUrl(g.socialLinks[k], k, { label: k[0].toUpperCase() + k.slice(1) + ' link' });
    }
    if (g.socialLinks.whatsapp !== undefined) {
      sl.whatsapp = g.socialLinks.whatsapp === '' ? '' : v.phone(g.socialLinks.whatsapp, 'whatsapp');
    }
    out.socialLinks = sl;
  }
  if (g.footer !== undefined) {
    if (!isObj(g.footer)) v.fail('footer', 'Footer details are not valid.');
    const f = {};
    for (const [k, max] of Object.entries(FOOTER_TEXT)) {
      if (g.footer[k] !== undefined) put(f, k, textOrEmpty(g.footer[k], k, max, k));
    }
    if (g.footer.contactEmail !== undefined) f.contactEmail = g.footer.contactEmail === '' ? '' : v.email(g.footer.contactEmail, 'footerEmail');
    if (g.footer.openingHours !== undefined) {
      if (!isObj(g.footer.openingHours)) v.fail('openingHours', 'Opening hours are not valid.');
      const h = {};
      for (const [k, max] of Object.entries(HOURS_TEXT)) {
        if (g.footer.openingHours[k] !== undefined) put(h, k, textOrEmpty(g.footer.openingHours[k], k, max, 'Opening hours'));
      }
      f.openingHours = h;
    }
    out.footer = f;
  }
  return out;
};
const VALID_SURFACES = new Set(['slate', 'zinc', 'stone']);
const VALID_SOURCES = new Set(['preset', 'logo', 'custom']);
const VALID_PWA_MODES = new Set(['dark', 'light', 'tinted']);
const SURFACE_DARK_HEX = { slate: '#020617', zinc: '#09090b', stone: '#0c0a09' };

// Transform a Cloudinary logo URL into exact PNG PWA icon dimensions while keeping fallback icons intact
const cloudinaryIconUrl = (logoUrl, size, bgHexNoHash) => {
  if (!logoUrl || typeof logoUrl !== 'string') return '';
  const match = logoUrl.match(/^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload)(\/.+)$/);
  if (!match) return '';
  return `${match[1]}/c_pad,w_${size},h_${size},b_rgb:${bgHexNoHash},f_png${match[2]}`;
};

const buildManifestIcons = (logoUrl, darkBgHex) => {
  const bgNoHash = (darkBgHex || '#020617').replace('#', '');
  const i192 = cloudinaryIconUrl(logoUrl, 192, bgNoHash);
  const i512 = cloudinaryIconUrl(logoUrl, 512, bgNoHash);
  if (i192 && i512) {
    return {
      icon192: i192,
      icons: [
        { src: i192, sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: i512, sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: i512, sizes: '512x512', type: 'image/png', purpose: 'maskable' }
      ]
    };
  }
  return {
    icon192: '/icons/icon-192.png',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
    ]
  };
};

// Public endpoints (pricing / gym info / offers) are hit on every website page load.
// Serve them from the 5-minute settings cache in utils/formatters (cleared on update)
// instead of querying MongoDB each time; fall back to the DB if the cache is empty.
const getPublicSettings = async () => (await getCachedSettingsRaw()) || Settings.getSettings();

// Let browsers/CDNs reuse public settings briefly (price/plan edits show within ~15s)
const setPublicCache = (res) => res.set('Cache-Control', 'public, max-age=15, stale-while-revalidate=30');

// Get settings (public for plan pricing, protected for full settings)
exports.getSettings = async (req, res) => {
  try {
    const settings = await Settings.getSettings();

    // If not authenticated, only return plan pricing
    if (!req.user) {
      return res.status(200).json({
        status: 'success',
        data: {
          planPricing: settings.planPricing
        }
      });
    }

    // If authenticated, return all settings
    res.status(200).json({
      status: 'success',
      data: settings
    });
  } catch (error) {
    console.error('Error fetching settings:', error);
    res.status(500).json({
      status: 'error',
      message: 'Failed to fetch settings'});
  }
};

// Update settings (protected)
exports.updateSettings = async (req, res) => {
  try {
    let settings = await Settings.findOne();

    if (!settings) {
      settings = await Settings.create({});
    }

    // Update only provided fields
    const {
      planPricing,
      gymInfo,
      emailSettings,
      notificationSettings,
      systemPreferences
    } = req.body;

    if (planPricing !== undefined && planPricing !== null && !isObj(planPricing)) {
      return res.status(400).json({ status: 'error', field: 'planPricing', message: 'Plan prices must be a list of plan names and prices.' });
    }
    if (planPricing) {
      const keys = Object.keys(planPricing);
      if (keys.length > 30) {
        return res.status(400).json({ status: 'error', field: 'planPricing', message: 'At most 30 plans are allowed.' });
      }
      const badKey = keys.find((k) => !/^[A-Za-z0-9_-]{1,40}$/.test(k));
      if (badKey !== undefined) {
        return res.status(400).json({ status: 'error', field: 'planPricing', message: `"${String(badKey).slice(0, 40)}" is not a valid plan name. Use letters, numbers, - or _.` });
      }
      const tooDear = keys.find((k) => planPricing[k] !== undefined && Number(planPricing[k]) > 1000000);
      if (tooDear !== undefined) {
        return res.status(400).json({ status: 'error', field: 'planPricing', message: `Plan price for "${tooDear}" can be at most 1000000.` });
      }
      // Build audit record: capture what changed before overwriting
      const previousPrices = {};
      const newPrices = {};
      const changes = [];

      const planKeys = new Set([
        ...Object.keys(planPricing),
        ...(settings.planPricing ? [...settings.planPricing.keys()] : [])
      ]);

      for (const plan of planKeys) {
        const oldPrice = settings.planPricing ? (settings.planPricing.get(plan) ?? null) : null;
        const newPrice = planPricing[plan] !== undefined ? Number(planPricing[plan]) : null;
        if (newPrice !== null && (!Number.isFinite(newPrice) || newPrice <= 0)) {
          return res.status(400).json({
            status: 'error',
            message: `Plan price for "${plan}" must be greater than 0.`
          });
        }

        if (oldPrice !== null) previousPrices[plan] = oldPrice;
        if (newPrice !== null) newPrices[plan] = newPrice;

        // Only log plans where the price actually changed
        if (newPrice !== null && oldPrice !== newPrice) {
          changes.push({ plan, from: oldPrice ?? 0, to: newPrice });
        } else if (newPrice === null && oldPrice !== null) {
          // Plan deleted — record it too (to: null = removed) so the audit trail is complete
          changes.push({ plan, from: oldPrice, to: null });
        }
      }

      // Only append to history if at least one price actually changed
      if (changes.length > 0) {
        if (!settings.priceHistory) settings.priceHistory = [];
        settings.priceHistory.push({
          changedAt: new Date(),
          previousPrices,
          newPrices,
          changes
        });
      }

      settings.planPricing = planPricing;
      // Mongoose won't auto-detect changes to a Map field when assigned a plain
      // object — markModified forces Mongoose to include it in the next save().
      settings.markModified('planPricing');
    }

    if (gymInfo !== undefined && gymInfo !== null && !isObj(gymInfo)) {
      return res.status(400).json({ status: 'error', field: 'gymInfo', message: 'Gym details are not valid.' });
    }
    if (gymInfo) {
      // Prevent gymFoundedDate from being updated to keep it as the true system inception date
      const { gymFoundedDate, ...rest } = gymInfo;
      // Only known fields, each checked (lengths, real links and emails)
      const gymInfoUpdate = { ...cleanGymInfoText(rest) };
      for (const k of ['foundedYear', 'theme', 'features', 'geofence']) {
        if (rest[k] !== undefined) gymInfoUpdate[k] = rest[k];
      }
      if (gymInfoUpdate.foundedYear !== undefined) {
        const raw = gymInfoUpdate.foundedYear;
        if (raw === null || raw === '') {
          gymInfoUpdate.foundedYear = null;
        } else {
          const year = Number(raw);
          if (!Number.isInteger(year) || year < 1900 || year > new Date().getFullYear()) {
            return res.status(400).json({ status: 'error', message: 'The year the gym opened must be a year between 1900 and this year.' });
          }
          gymInfoUpdate.foundedYear = year;
        }
      }
      if (gymInfoUpdate.theme && typeof gymInfoUpdate.theme === 'object') {
        const nextTheme = {};
        if (gymInfoUpdate.theme.primaryHex !== undefined) {
          const hex = String(gymInfoUpdate.theme.primaryHex).trim();
          if (!VALID_HEX.test(hex)) {
            return res.status(400).json({ status: 'error', message: 'Invalid theme primaryHex. Expected #RRGGBB format.' });
          }
          nextTheme.primaryHex = hex.toLowerCase();
        }
        if (gymInfoUpdate.theme.surface !== undefined) {
          const surface = String(gymInfoUpdate.theme.surface).trim();
          if (!VALID_SURFACES.has(surface)) {
            return res.status(400).json({ status: 'error', message: 'Invalid theme surface preset.' });
          }
          nextTheme.surface = surface;
        }
        if (gymInfoUpdate.theme.source !== undefined) {
          const source = String(gymInfoUpdate.theme.source).trim();
          if (!VALID_SOURCES.has(source)) {
            return res.status(400).json({ status: 'error', message: 'Invalid theme source.' });
          }
          nextTheme.source = source;
        }
        if (gymInfoUpdate.theme.pwaMode !== undefined) {
          const pwaMode = String(gymInfoUpdate.theme.pwaMode).trim();
          if (!VALID_PWA_MODES.has(pwaMode)) {
            return res.status(400).json({ status: 'error', message: 'Invalid theme pwaMode.' });
          }
          nextTheme.pwaMode = pwaMode;
        }
        gymInfoUpdate.theme = nextTheme;
      }
      if (gymInfoUpdate.features !== undefined) {
        // Only known switches, and only yes/no: a typo must not silently turn something off
        const { FEATURE_KEYS } = require('../utils/features');
        const raw = gymInfoUpdate.features;
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
          return res.status(400).json({ status: 'error', message: 'Feature switches must be a list of on/off values.' });
        }
        const next = {};
        for (const k of FEATURE_KEYS) {
          if (raw[k] === undefined) continue;
          if (typeof raw[k] !== 'boolean') {
            return res.status(400).json({ status: 'error', message: `"${k}" must be on or off.` });
          }
          next[k] = raw[k];
        }
        gymInfoUpdate.features = next;
      }
      if (gymInfoUpdate.geofence && typeof gymInfoUpdate.geofence === 'object') {
        const g = gymInfoUpdate.geofence;
        const nextGeo = {};
        if (g.enabled !== undefined) nextGeo.enabled = g.enabled === true || g.enabled === 'true';
        if (g.latitude !== undefined && g.latitude !== null && g.latitude !== '') {
          const lat = Number(g.latitude);
          if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
            return res.status(400).json({ status: 'error', message: 'Invalid geofence latitude (-90 to 90).' });
          }
          nextGeo.latitude = lat;
        } else if (g.latitude === null || g.latitude === '') {
          nextGeo.latitude = null;
        }
        if (g.longitude !== undefined && g.longitude !== null && g.longitude !== '') {
          const lng = Number(g.longitude);
          if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
            return res.status(400).json({ status: 'error', message: 'Invalid geofence longitude (-180 to 180).' });
          }
          nextGeo.longitude = lng;
        } else if (g.longitude === null || g.longitude === '') {
          nextGeo.longitude = null;
        }
        if (g.radiusMeters !== undefined) {
          const r = Number(g.radiusMeters);
          if (!Number.isFinite(r) || r < 20 || r > 2000) {
            return res.status(400).json({ status: 'error', message: 'Geofence radius must be between 20 and 2000 meters.' });
          }
          nextGeo.radiusMeters = Math.round(r);
        }
        // "Only at the gym" needs a saved spot, or it would look on while checking nothing
        const savedGeo = (settings.toObject().gymInfo || {}).geofence || {};
        const finalLat = nextGeo.latitude !== undefined ? nextGeo.latitude : savedGeo.latitude;
        const finalLng = nextGeo.longitude !== undefined ? nextGeo.longitude : savedGeo.longitude;
        const finalOn = nextGeo.enabled !== undefined ? nextGeo.enabled : savedGeo.enabled;
        if (finalOn && (finalLat == null || finalLng == null)) {
          return res.status(400).json({ status: 'error', message: 'Save the gym’s spot before turning on “only at the gym”.' });
        }
        gymInfoUpdate.geofence = nextGeo;
      }
      // Deep-merge nested objects (footer.openingHours, footer.socialLinks…): a shallow spread
      // wiped every footer field the client didn't resend
      const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);
      const deepMerge = (base, patch) => {
        const out = { ...(isObj(base) ? base : {}) };
        for (const [k, v] of Object.entries(patch || {})) {
          out[k] = isObj(v) && isObj(out[k]) ? deepMerge(out[k], v) : v;
        }
        return out;
      };
      const currentGymInfo = settings.toObject().gymInfo || {};
      settings.gymInfo = deepMerge(currentGymInfo, gymInfoUpdate);
      settings.markModified('gymInfo');
    }

    if (req.body.paymentSettings) {
      if (!isObj(req.body.paymentSettings) ||
          (req.body.paymentSettings.upiVpa != null && typeof req.body.paymentSettings.upiVpa !== 'string') ||
          (req.body.paymentSettings.upiPayeeName != null && typeof req.body.paymentSettings.upiPayeeName !== 'string')) {
        return res.status(400).json({ status: 'error', field: 'upiVpa', message: 'UPI details must be text.' });
      }
      if (String(req.body.paymentSettings.upiPayeeName || '').trim().length > 80) {
        return res.status(400).json({ status: 'error', field: 'upiPayeeName', message: 'Payee name can be at most 80 characters.' });
      }
      const upiVpa = String(req.body.paymentSettings.upiVpa ?? settings.paymentSettings?.upiVpa ?? '').trim();
      const upiPayeeName = String(req.body.paymentSettings.upiPayeeName ?? settings.paymentSettings?.upiPayeeName ?? '').trim();
      if (upiVpa && !/^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,64}$/.test(upiVpa)) {
        return res.status(400).json({ status: 'error', message: 'Invalid UPI ID. Expected format like name@bank.' });
      }
      settings.paymentSettings = { upiVpa, upiPayeeName };
      settings.markModified('paymentSettings');
    }

    // Plain objects only, and only their own keys (the schema drops unknown ones)
    for (const [key, val] of Object.entries({ emailSettings, notificationSettings, systemPreferences })) {
      if (val !== undefined && val !== null && !isObj(val)) {
        return res.status(400).json({ status: 'error', field: key, message: 'These settings are not valid.' });
      }
    }
    if (notificationSettings && Object.values(notificationSettings).some((x) => typeof x !== 'boolean')) {
      return res.status(400).json({ status: 'error', field: 'notificationSettings', message: 'Notification switches must be on or off.' });
    }

    if (emailSettings) {
      const next = { ...emailSettings };
      if (next.enabled !== undefined && typeof next.enabled !== 'boolean') {
        return res.status(400).json({ status: 'error', field: 'enabled', message: 'Email on/off must be on or off.' });
      }
      if (next.fromEmail !== undefined) next.fromEmail = next.fromEmail === '' ? '' : v.email(next.fromEmail, 'fromEmail');
      if (next.fromName !== undefined) next.fromName = next.fromName === '' ? '' : v.text(next.fromName, 'fromName', { label: 'Sender name', max: 80, oneLine: true });
      settings.emailSettings = { ...settings.emailSettings, ...next };
    }

    if (notificationSettings) {
      settings.notificationSettings = { ...settings.notificationSettings, ...notificationSettings };
    }

    if (systemPreferences) {
      const next = { ...systemPreferences };
      for (const [k, max] of [['currencySymbol', 5], ['timezone', 60]]) {
        if (next[k] !== undefined) next[k] = v.text(next[k], k, { label: k, max, required: true });
      }
      settings.systemPreferences = { ...settings.systemPreferences, ...next };
    }

    if (req.body.monthlyTarget !== undefined) {
      const t = Number(req.body.monthlyTarget);
      if (req.body.monthlyTarget === null || req.body.monthlyTarget === '' || !Number.isFinite(t) || t < 0 || t > 100000000) {
        return res.status(400).json({ status: 'error', field: 'monthlyTarget', message: 'Monthly target must be an amount from 0 to 10,00,00,000.' });
      }
      settings.monthlyTarget = Math.round(t);
    }

    if (req.body.offers) {
      if (!Array.isArray(req.body.offers)) {
        return res.status(400).json({ status: 'error', field: 'offers', message: 'Offers must be a list.' });
      }
      if (req.body.offers.length > 50) {
        return res.status(400).json({ status: 'error', field: 'offers', message: 'At most 50 offers are allowed.' });
      }
      if (Array.isArray(req.body.offers)) {
        for (const offer of req.body.offers) {
          if (!isObj(offer)) return res.status(400).json({ status: 'error', field: 'offers', message: 'Each offer needs a name and a discount.' });
          offer.name = v.text(offer.name, 'name', { label: 'Offer name', max: 80, required: true, oneLine: true });
          if (offer.description !== undefined) offer.description = offer.description === '' ? '' : v.text(offer.description, 'description', { label: 'Offer description', max: 500 });
          if (offer.applicablePlans !== undefined && (!Array.isArray(offer.applicablePlans) || offer.applicablePlans.length > 30 ||
              offer.applicablePlans.some((p) => typeof p !== 'string' || p.length > 40))) {
            return res.status(400).json({ status: 'error', field: 'applicablePlans', message: 'Pick the plans this offer is for from the list.' });
          }
          if (offer.isActive !== undefined && typeof offer.isActive !== 'boolean') {
            return res.status(400).json({ status: 'error', field: 'isActive', message: 'Offer on/off must be on or off.' });
          }
          if (offer.validUntil !== undefined && offer.validUntil !== null && offer.validUntil !== '') {
            offer.validUntil = v.businessDate(offer.validUntil, 'validUntil', { label: 'Offer end date', aheadDays: 5 * 366 });
          }
          const val = Number(offer?.discountValue);
          if (!Number.isFinite(val) || val < 0) {
            return res.status(400).json({ status: 'error', message: 'Offer discount cannot be negative.' });
          }
          if (offer?.discountType === 'percentage' && val > 100) {
            return res.status(400).json({ status: 'error', message: 'Percentage discount cannot exceed 100%.' });
          }
        }
      }
      settings.offers = req.body.offers;
    }

    await settings.save();

    // Clear cache so new settings are used immediately
    clearSettingsCache();

    res.status(200).json({
      status: 'success',
      message: 'Settings updated successfully',
      data: settings
    });
  } catch (error) {
    if (v.sendInputError(res, error)) return;
    if (require('../utils/badInput').badInput(res, error)) return;
    console.error('Error updating settings:', error);
    res.status(500).json({
      status: 'error',
      message: 'Failed to update settings'});
  }
};

// Get plan pricing only (public endpoint)
exports.getPlanPricing = async (req, res) => {
  try {
    const settings = await getPublicSettings();
    setPublicCache(res);
    res.status(200).json({
      status: 'success',
      data: {
        planPricing: settings.planPricing
      }
    });
  } catch (error) {
    console.error('Error fetching plan pricing:', error);
    res.status(500).json({
      status: 'error',
      message: 'Failed to fetch plan pricing'});
  }
};

// Get gym info only (public endpoint for footer)
exports.getGymInfo = async (req, res) => {
  try {
    const settings = await getPublicSettings();
    setPublicCache(res);
    res.status(200).json({
      status: 'success',
      data: {
        // The check-in spot stays private: the website and apps never need its coordinates
        gymInfo: (() => {
          const g = settings.gymInfo && typeof settings.gymInfo.toObject === 'function' ? settings.gymInfo.toObject() : { ...(settings.gymInfo || {}) };
          delete g.geofence;
          return g;
        })()
      }
    });
  } catch (error) {
    console.error('Error fetching gym info:', error);
    res.status(500).json({
      status: 'error',
      message: 'Failed to fetch gym info'});
  }
};

// Get active offers only (public endpoint)
exports.getOffers = async (req, res) => {
  try {
    const settings = await getPublicSettings();
    setPublicCache(res);
    // Only offers that are switched on AND not past validUntil (same rule as pricing)
    const now = new Date();
    const activeOffers = (settings.offers || []).filter(o => isOfferLive(o, now));

    res.status(200).json({
      status: 'success',
      data: {
        offers: activeOffers
      }
    });
  } catch (error) {
    console.error('Error fetching offers:', error);
    res.status(500).json({
      status: 'error',
      message: 'Failed to fetch offers'});
  }
};

// Dynamic white-label PWA Web App Manifest per app surface (public | admin | member)
exports.getPwaManifest = async (req, res) => {
  try {
    const appType = String(req.params.app || 'public').toLowerCase();
    if (!['public', 'admin', 'member'].includes(appType)) {
      return res.status(404).json({ status: 'error', message: 'Unknown app manifest' });
    }
    const [settings, brand] = await Promise.all([getPublicSettings(), getBranding()]);
    const savedTheme = settings?.gymInfo?.theme || {};
    const switches = Object.fromEntries(require('../utils/features').FEATURE_KEYS.map((k) => [k, settings?.gymInfo?.features?.[k] !== false]));
    const primaryHex = VALID_HEX.test(String(savedTheme.primaryHex || '')) ? String(savedTheme.primaryHex).toLowerCase() : '#265caa';
    const surface = VALID_SURFACES.has(savedTheme.surface) ? savedTheme.surface : 'slate';
    const darkBg = SURFACE_DARK_HEX[surface] || '#020617';
    // The staff and member apps are printed on the ink paper whatever the saved look,
    // so the installed apps open on that paper (matches INK_PAPER_HEX in the frontend).
    const INK_PAPER = '#0b1114';
    const fullTitle = brand.city && !brand.name.toLowerCase().includes(brand.city.toLowerCase())
      ? `${brand.name} ${brand.city}`
      : brand.name;
    const { icon192, icons } = buildManifestIcons(brand.logoUrl, darkBg);

    let manifest;
    if (appType === 'admin') {
      manifest = {
        name: `${brand.name} Admin - Management Portal`,
        short_name: `${brand.name} Admin`,
        description: `${fullTitle} Admin Management & Member Portal`,
        id: '/admin',
        start_url: '/admin/login',
        scope: '/admin',
        display: 'standalone',
        background_color: INK_PAPER,
        theme_color: INK_PAPER,
        orientation: 'portrait-primary',
        icons,
        handle_links: 'preferred',
        launch_handler: { client_mode: ['focus-existing', 'navigate-existing', 'auto'] }
      };
    } else if (appType === 'member') {
      manifest = {
        name: `${brand.name} Member`,
        short_name: `${brand.name} Member`,
        description: `${fullTitle} Member Portal - membership, attendance & renewals`,
        id: '/member',
        start_url: '/member',
        scope: '/member',
        display: 'standalone',
        display_override: ['fullscreen', 'standalone'],
        background_color: INK_PAPER,
        theme_color: INK_PAPER,
        orientation: 'portrait-primary',
        icons,
        handle_links: 'preferred',
        launch_handler: { client_mode: ['focus-existing', 'navigate-existing', 'auto'] }
      };
    } else {
      manifest = {
        name: fullTitle,
        short_name: brand.shortName || brand.name,
        description: `${fullTitle} Fitness Center, Store & Member Services`,
        id: '/',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: darkBg,
        theme_color: primaryHex,
        orientation: 'portrait-primary',
        icons,
        // Only shortcuts to features this gym has on
        shortcuts: [
          {
            name: 'Admin Portal',
            short_name: 'Admin',
            description: `Open ${brand.name} Admin Management`,
            url: '/admin/login',
            icons: [{ src: icon192, sizes: '192x192', type: 'image/png' }]
          },
          {
            name: 'Join Gym',
            short_name: 'Join',
            description: `Register for ${brand.name} Membership`,
            url: '/join',
            icons: [{ src: icon192, sizes: '192x192', type: 'image/png' }]
          },
          {
            name: 'Supplement Store',
            short_name: 'Store',
            description: 'Browse Supplements & Gym Store',
            url: '/store',
            icons: [{ src: icon192, sizes: '192x192', type: 'image/png' }]
          }
        ].filter((s) => (s.url === '/join' ? switches.onlineJoin : s.url === '/store' ? switches.store : true)),
        handle_links: 'preferred',
        launch_handler: { client_mode: ['focus-existing', 'navigate-existing', 'auto'] }
      };
    }

    res.set('Content-Type', 'application/manifest+json; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=120');
    res.status(200).json(manifest);
  } catch (error) {
    console.error('Error building PWA manifest:', error);
    res.status(500).json({ status: 'error', message: 'Failed to generate manifest' });
  }
};
