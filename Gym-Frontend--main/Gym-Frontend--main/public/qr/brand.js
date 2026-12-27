/* White-label branding for the printable QR posters & cards.
 * Reads the gym info the main website caches in this browser (Admin → Settings → Gym Info,
 * localStorage key "gymInfo:gymInfo"), so open the website / admin once on this device first.
 * QR links default to this site's own domain. Exposes window.GYM_BRAND. */
(function () {
  var gi = {};
  try {
    var raw = JSON.parse(localStorage.getItem('gymInfo:gymInfo') || 'null');
    gi = (raw && raw.data) || {};
  } catch (e) { gi = {}; }

  var esc = function (s) { return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); };
  var t = function (v) { return typeof v === 'string' ? v.trim() : ''; };
  var footer = gi.footer || {};
  var social = gi.socialLinks || {};
  var hours = footer.openingHours || {};

  var name = t(gi.name) || 'Your Gym';
  var shortName = (t(gi.shortName) || name).toUpperCase();
  var words = shortName.split(/\s+/);
  var first = words[0], rest = words.slice(1).join(' ');

  var fmtPhone = function (p) {
    var d = String(p || '').replace(/\D/g, '');
    if (d.length === 10) return '+91 ' + d.slice(0, 5) + ' ' + d.slice(5);
    return p || '';
  };
  var handle = function (url) {
    var u = t(url);
    if (!u) return '';
    var m = u.match(/instagram\.com\/([^/?#]+)/i);
    return m ? '@' + m[1] : u;
  };
  var phone = t(gi.phone) || t(footer.contactPhone);
  var hoursText = [t(hours.days), [t(hours.morningHours), t(hours.eveningHours)].filter(Boolean).join(' &amp; ')]
    .filter(Boolean).join(' &nbsp;·&nbsp; ');

  window.GYM_BRAND = {
    name: name,
    origin: window.location.origin,
    titleHtml: esc(first) + (rest ? ' <span class="gold">' + esc(rest) + '</span>' : ''),
    titleHtmlPlain: esc(first) + (rest ? ' <span>' + esc(rest) + '</span>' : ''),
    tagline: esc([t(gi.tagline) || 'Fitness &amp; Strength Training', t(gi.city)].filter(Boolean).join(' · ')),
    whatsapp: esc(fmtPhone(t(social.whatsapp) || phone)),
    call: esc(fmtPhone(phone)),
    instagram: esc(handle(social.instagram)),
    email: esc(t(gi.email) || t(footer.contactEmail)),
    website: esc(window.location.host),
    hours: hoursText || 'Mon – Sat',
    address: esc(t(gi.address)),
    // Turn "/member" into an absolute URL on this site
    url: function (path) { return window.location.origin + path; }
  };
})();
