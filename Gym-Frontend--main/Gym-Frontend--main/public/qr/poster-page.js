/* The editable A4 poster (qr-poster.html). Was inline in the page; a file so the site's
 * security policy can forbid inline scripts. */
document.getElementById('btnPrint').onclick = function () { window.print(); };
// White-label: fill the default (un-edited) text from this gym's settings before it is captured
(function () {
  var B = window.GYM_BRAND;
  var set = function (k, html) { var el = document.querySelector('[data-key="' + k + '"]'); if (el && html != null) el.innerHTML = html; };
  document.title = B.name + ' QR Poster';
  set('title', B.titleHtml); set('tagline', B.tagline);
  set('a1', 'Open the ' + B.name.replace(/</g, '&lt;') + ' member app');
  set('wa', B.whatsapp); set('call', B.call); set('insta', B.instagram);
  set('mail', B.email); set('web', B.website); set('hours', B.hours); set('addr', B.address);
})();

(function () {
  var STORE = 'stargym-qr-poster-v2';
  var DEFAULTS = {
    urlMember: window.GYM_BRAND.url('/member'),
    urlAttend: window.GYM_BRAND.url('/check-in')
  };
  var state = {};
  try { state = JSON.parse(localStorage.getItem(STORE) || '{}') || {}; } catch (e) { state = {}; }
  var save = function () { try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) {} };

  // ---- Editable text ----
  var editables = document.querySelectorAll('[contenteditable][data-key]');
  var originals = {};
  editables.forEach(function (el) {
    originals[el.dataset.key] = el.innerHTML;
    if (state.text && state.text[el.dataset.key] != null) el.innerHTML = state.text[el.dataset.key];
    el.addEventListener('input', function () {
      state.text = state.text || {};
      state.text[el.dataset.key] = el.innerHTML;
      save();
    });
  });
  document.getElementById('resetBtn').onclick = function () {
    if (!confirm('Reset all text, links and uploaded QR images to the defaults?')) return;
    state = {}; save();
    editables.forEach(function (el) { el.innerHTML = originals[el.dataset.key]; });
    initUrls(); renderAll();
  };

  // ---- Settings ----
  document.getElementById('settingsBtn').onclick = function () {
    document.getElementById('settings').classList.toggle('open');
  };
  var urlMember = document.getElementById('urlMember');
  var urlAttend = document.getElementById('urlAttend');
  function initUrls() {
    urlMember.value = state.urlMember || DEFAULTS.urlMember;
    urlAttend.value = state.urlAttend || DEFAULTS.urlAttend;
  }
  initUrls();
  urlMember.oninput = function () { state.urlMember = urlMember.value; delete state.imgMember; save(); renderAll(); };
  urlAttend.oninput = function () { state.urlAttend = urlAttend.value; delete state.imgAttend; save(); renderAll(); };

  // ---- QR rendering: crisp rounded modules, black with gold-accented eyes ----
  function qrSvg(text, iconPath) {
    if (typeof qrcode === 'undefined') {
      return '<div style="display:grid;place-items:center;height:100%;color:#b91c1c;font:600 12px Inter;text-align:center">QR library failed to load.<br>Check internet, or click to upload your QR image.</div>';
    }
    var qr = qrcode(0, 'H');
    qr.addData(text || ' ');
    qr.make();
    var n = qr.getModuleCount();
    var cachedBrandGold = '#eab308';
    try {
      var th = JSON.parse(localStorage.getItem('gym_theme_vars_v1') || '{}');
      if (th && th.primaryHex) {
        cachedBrandGold = th.primaryHex;
        document.documentElement.style.setProperty('--gold', th.primaryHex);
        document.documentElement.style.setProperty('--gold-bright', th.primaryHex);
      }
    } catch (e) {}
    var dark = '#111827', gold = cachedBrandGold;
    var inFinder = function (r, c) {
      return (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
    };
    var hole = Math.floor(n * 0.2 / 2);
    var mid = (n - 1) / 2;
    var inHole = function (r, c) { return Math.abs(r - mid) <= hole && Math.abs(c - mid) <= hole; };

    var mods = '';
    for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) {
      if (!qr.isDark(r, c) || inFinder(r, c) || inHole(r, c)) continue;
      mods += '<rect x="' + (c + .06) + '" y="' + (r + .06) + '" width=".88" height=".88" rx=".3"/>';
    }
    var eye = function (x, y) {
      return '<rect x="' + (x + .5) + '" y="' + (y + .5) + '" width="6" height="6" rx="1.6" fill="none" stroke="' + dark + '" stroke-width="1"/>' +
             '<rect x="' + (x + 2) + '" y="' + (y + 2) + '" width="3" height="3" rx=".8" fill="' + gold + '"/>';
    };
    var hs = hole * 2 + 1, hx = mid - hole;
    var icon =
      '<rect x="' + (hx + .4) + '" y="' + (hx + .4) + '" width="' + (hs - .8) + '" height="' + (hs - .8) + '" rx="' + (hs * .28) + '" fill="' + dark + '"/>' +
      '<g transform="translate(' + (hx + hs * .2) + ' ' + (hx + hs * .2) + ') scale(' + (hs * .6 / 24) + ')" fill="none" stroke="' + gold + '" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">' + iconPath + '</g>';
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1 -1 ' + (n + 2) + ' ' + (n + 2) + '" shape-rendering="geometricPrecision">' +
      '<g fill="' + dark + '">' + mods + '</g>' + eye(0, 0) + eye(n - 7, 0) + eye(0, n - 7) + icon + '</svg>';
  }

  var ICON_USER = '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8"/>';
  var ICON_CHECK = '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16 9.8"/>';

  function render(boxId, imgKey, urlVal, icon) {
    var box = document.getElementById(boxId);
    var swap = box.querySelector('.swap');
    box.innerHTML = state[imgKey]
      ? '<img alt="QR code" src="' + state[imgKey] + '">'
      : qrSvg(urlVal, icon);
    box.appendChild(swap);
  }
  function renderAll() {
    render('qrMember', 'imgMember', urlMember.value, ICON_USER);
    render('qrAttend', 'imgAttend', urlAttend.value, ICON_CHECK);
  }

  // ---- Upload own QR image ----
  var fileInput = document.getElementById('fileInput');
  var target = null;
  [['qrMember', 'imgMember'], ['qrAttend', 'imgAttend']].forEach(function (p) {
    document.getElementById(p[0]).addEventListener('click', function () { target = p[1]; fileInput.value = ''; fileInput.click(); });
  });
  fileInput.onchange = function () {
    var f = fileInput.files && fileInput.files[0];
    if (!f || !target) return;
    var reader = new FileReader();
    reader.onload = function () { state[target] = reader.result; save(); renderAll(); };
    reader.readAsDataURL(f);
  };

  // ---- Scale poster to fit narrow screens (print is unaffected) ----
  var poster = document.getElementById('poster');
  function fit() {
    var avail = window.innerWidth - 32;
    var s = Math.min(1, avail / poster.offsetWidth);
    poster.style.transform = s < 1 ? 'scale(' + s + ')' : '';
    poster.parentElement.style.height = s < 1 ? (poster.offsetHeight * s + 40) + 'px' : '';
  }
  window.addEventListener('resize', fit);

  if (document.readyState === 'complete') { renderAll(); fit(); }
  else window.addEventListener('load', function () { renderAll(); fit(); });
})();
