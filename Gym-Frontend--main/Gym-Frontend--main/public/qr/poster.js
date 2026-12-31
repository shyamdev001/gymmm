/* Shared builder for the single-QR A4 posters (qr-member / qr-attendance / qr-website).
 * Each page sets window.POSTER = { id, url, icon, label, heading, sub, steps[], introH, introP }.
 * Header, contact and footer text is shared across all posters (edit once, applies to all);
 * the card text, QR link and uploaded QR image are per poster. Everything saves in this browser. */
(function () {
  // The page's text comes from its <script type="application/json" id="qr-config">
  var cfgEl = document.getElementById('qr-config');
  var cfg = window.POSTER || (cfgEl ? JSON.parse(cfgEl.textContent) : {});
  var B = window.GYM_BRAND;
  cfg.url = cfg.path != null ? B.url(cfg.path) : cfg.url;
  ['introP', 'sub'].forEach(function (k) { if (cfg[k]) cfg[k] = cfg[k].replace(/\{\{GYM\}\}/g, B.name); });
  var COMMON_STORE = 'stargym-qr-common-v1';
  var PAGE_STORE = 'stargym-qr-' + cfg.id + '-v1';

  var load = function (k) { try { return JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch (e) { return {}; } };
  var common = load(COMMON_STORE), page = load(PAGE_STORE);
  var save = function () {
    try {
      localStorage.setItem(COMMON_STORE, JSON.stringify(common));
      localStorage.setItem(PAGE_STORE, JSON.stringify(page));
    } catch (e) { /* storage blocked: edits just won't persist */ }
  };

  var PAGES = [
    { id: 'member', href: 'qr-member.html', name: 'Member login' },
    { id: 'attendance', href: 'qr-attendance.html', name: 'Attendance' },
    { id: 'website', href: 'qr-website.html', name: 'Website' }
  ];
  var esc = function (s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'); };
  // data-scope="c" = shared across posters, "p" = this poster only
  var ed = function (tag, key, html, scope, attrs) {
    return '<' + tag + ' contenteditable data-key="' + key + '" data-scope="' + (scope || 'c') + '"' + (attrs || '') + '>' + html + '</' + tag + '>';
  };
  var ICONS = {
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8"/>',
    check: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16 9.8"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 010 18 14 14 0 010-18z"/>'
  };

  document.body.innerHTML =
    '<div class="toolbar">' +
      '<button class="primary" id="btnPrint">🖨️ Print / Save PDF</button>' +
      '<button id="settingsBtn">⚙️ QR link</button>' +
      '<button id="resetBtn">↺ Reset this poster</button>' +
      PAGES.map(function (p) { return '<a href="' + p.href + '"' + (p.id === cfg.id ? ' class="active"' : '') + '>' + p.name + '</a>'; }).join('') +
      '<div class="hint">Click any text to edit it (contact details &amp; hours apply to all posters) · Click the QR to upload your own image · Saved in this browser</div>' +
    '</div>' +
    '<div class="settings" id="settings"><label>' + esc(cfg.heading) + ' link<input type="text" id="urlInput" /></label></div>' +
    '<div class="stage"><div class="poster" id="poster">' +
      '<header class="head">' +
        '<div class="logo">' +
          '<svg class="db" viewBox="0 0 24 24" fill="none" stroke="#111827" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M14.4 14.4 9.6 9.6"/><path d="M18.657 21.485a2 2 0 1 1-2.829-2.828l-1.767 1.768a2 2 0 1 1-2.829-2.829l6.364-6.364a2 2 0 1 1 2.829 2.829l-1.768 1.767a2 2 0 1 1 2.828 2.829z"/><path d="m21.5 21.5-1.4-1.4"/><path d="M3.9 3.9 2.5 2.5"/><path d="M6.404 12.768a2 2 0 1 1-2.829-2.829l1.768-1.767a2 2 0 1 1-2.828-2.829l2.828-2.828a2 2 0 1 1 2.829 2.828l1.767-1.768a2 2 0 1 1 2.829 2.829z"/></svg>' +
          '<div class="star"><svg viewBox="0 0 24 24" fill="#eab308"><path d="M12 2l2.9 6.3 6.9.7-5.2 4.6 1.5 6.8L12 17l-6.1 3.4 1.5-6.8L2.2 9l6.9-.7z"/></svg></div>' +
        '</div>' +
        '<div class="brand">' +
          ed('h1', 'title', B.titleHtml) +
          ed('p', 'tagline', B.tagline, 'c', ' class="tagline"') +
        '</div>' +
      '</header>' +
      '<main class="body">' +
        '<div class="intro">' + ed('h2', 'intro-h', cfg.introH, 'p') + ed('p', 'intro-p', cfg.introP, 'p') + '</div>' +
        '<section class="qrs"><div class="card">' +
          ed('span', 'label', cfg.label, 'p', ' class="label"') +
          ed('h3', 'heading', cfg.heading, 'p') +
          ed('p', 'sub', cfg.sub, 'p', ' class="sub"') +
          '<div class="qr-box" id="qrBox" title="Click to upload your own QR image"><div class="swap">Upload my QR</div></div>' +
          '<p class="url-caption" id="urlCaption"></p>' +
          '<ul class="steps">' + cfg.steps.map(function (s, i) {
            return '<li><b class="n">' + (i + 1) + '</b>' + ed('span', 'step' + i, s, 'p') + '</li>';
          }).join('') + '</ul>' +
        '</div></section>' +
        '<div class="contact-title">Get in touch</div>' +
        '<section class="contact">' +
          row('<svg viewBox="0 0 24 24" fill="currentColor"><path d="M17.5 14.4c-.3-.1-1.8-.9-2-1-.3-.1-.5-.1-.7.1-.2.3-.8 1-.9 1.2-.2.2-.3.2-.6.1-.3-.1-1.3-.5-2.4-1.5-.9-.8-1.5-1.8-1.7-2.1-.2-.3 0-.5.1-.6l.4-.5c.2-.2.2-.3.3-.5.1-.2 0-.4 0-.5l-.9-2.2c-.2-.6-.5-.5-.7-.5h-.6c-.2 0-.5.1-.8.4-.3.3-1 1-1 2.5s1.1 2.9 1.2 3.1c.1.2 2.1 3.2 5.1 4.5.7.3 1.3.5 1.7.6.7.2 1.4.2 1.9.1.6-.1 1.8-.7 2-1.4.2-.7.2-1.3.2-1.4-.1-.2-.3-.3-.6-.4zM12 2a10 10 0 00-8.6 15.1L2 22l5-1.3A10 10 0 1012 2z"/></svg>', 'WhatsApp', 'wa', B.whatsapp) +
          row('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.9v3a2 2 0 01-2.2 2 19.8 19.8 0 01-8.6-3.1 19.5 19.5 0 01-6-6A19.8 19.8 0 012.1 4.2 2 2 0 014.1 2h3a2 2 0 012 1.7c.1.9.4 1.8.7 2.7a2 2 0 01-.5 2.1L8 9.8a16 16 0 006 6l1.3-1.3a2 2 0 012.1-.4c.9.3 1.8.6 2.7.7a2 2 0 011.7 2z"/></svg>', 'Call', 'call', B.call) +
          row('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="20" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor"/></svg>', 'Instagram', 'insta', B.instagram) +
          row('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M22 6l-10 7L2 6"/></svg>', 'Email', 'mail', B.email, ' style="font-size:3.7mm"') +
        '</section>' +
      '</main>' +
      '<footer class="foot">' +
        '<div class="hours"><small>Opening hours</small>' + ed('div', 'hours', B.hours) + '</div>' +
        '<div class="addr"><small>Visit us</small>' + ed('div', 'addr', B.address) + '</div>' +
      '</footer>' +
      '<div class="bottom-bar"></div>' +
    '</div></div>' +
    '<input type="file" id="fileInput" accept="image/*" hidden />';

  function row(icon, small, key, value, style) {
    return '<div class="row"><div class="ico">' + icon + '</div><div><small>' + small + '</small>' +
      ed('span', key, value, 'c', ' class="v"' + (style || '')) + '</div></div>';
  }

  // ---- Editable text (shared vs per-poster) ----
  var editables = document.querySelectorAll('[contenteditable][data-key]');
  var originals = {};
  editables.forEach(function (el) {
    var bucket = el.dataset.scope === 'p' ? page : common;
    originals[el.dataset.key] = el.innerHTML;
    if (bucket.text && bucket.text[el.dataset.key] != null) el.innerHTML = bucket.text[el.dataset.key];
    el.addEventListener('input', function () {
      bucket.text = bucket.text || {};
      bucket.text[el.dataset.key] = el.innerHTML;
      save();
    });
  });

  // ---- QR link ----
  var urlInput = document.getElementById('urlInput');
  var initUrl = function () { urlInput.value = page.url || cfg.url; };
  initUrl();
  document.getElementById('btnPrint').onclick = function () { window.print(); };
  document.getElementById('settingsBtn').onclick = function () { document.getElementById('settings').classList.toggle('open'); };
  urlInput.oninput = function () { page.url = urlInput.value; delete page.img; save(); render(); };

  document.getElementById('resetBtn').onclick = function () {
    if (!confirm('Reset this poster\'s text, link and uploaded QR image? (Shared contact details stay as they are.)')) return;
    page = {}; save();
    editables.forEach(function (el) { if (el.dataset.scope === 'p') el.innerHTML = originals[el.dataset.key]; });
    initUrl(); render();
  };

  // ---- QR rendering: rounded modules, gold eyes, icon in the centre (error level H) ----
  function qrSvg(text, iconPath) {
    if (typeof qrcode === 'undefined') {
      return '<div style="display:grid;place-items:center;height:100%;color:#b91c1c;font:600 12px Inter;text-align:center">QR library failed to load.<br>Check internet, or click to upload your QR image.</div>';
    }
    var qr = qrcode(0, 'H');
    qr.addData(text || ' ');
    qr.make();
    var n = qr.getModuleCount(), dark = '#111827', gold = '#eab308';
    var inFinder = function (r, c) { return (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7); };
    var hole = Math.floor(n * 0.2 / 2), mid = (n - 1) / 2;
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
    var icon = '<rect x="' + (hx + .4) + '" y="' + (hx + .4) + '" width="' + (hs - .8) + '" height="' + (hs - .8) + '" rx="' + (hs * .28) + '" fill="' + dark + '"/>' +
      '<g transform="translate(' + (hx + hs * .2) + ' ' + (hx + hs * .2) + ') scale(' + (hs * .6 / 24) + ')" fill="none" stroke="' + gold + '" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">' + iconPath + '</g>';
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1 -1 ' + (n + 2) + ' ' + (n + 2) + '" shape-rendering="geometricPrecision">' +
      '<g fill="' + dark + '">' + mods + '</g>' + eye(0, 0) + eye(n - 7, 0) + eye(0, n - 7) + icon + '</svg>';
  }

  function render() {
    var box = document.getElementById('qrBox');
    var swap = box.querySelector('.swap');
    box.innerHTML = page.img ? '<img alt="QR code" src="' + page.img + '">' : qrSvg(urlInput.value, ICONS[cfg.icon] || ICONS.user);
    box.appendChild(swap);
    // Printed fallback for people who can't scan: the link without https://
    document.getElementById('urlCaption').textContent = urlInput.value.replace(/^https?:\/\//, '').replace(/\/$/, '');
  }

  // ---- Upload own QR image ----
  var fileInput = document.getElementById('fileInput');
  document.getElementById('qrBox').addEventListener('click', function () { fileInput.value = ''; fileInput.click(); });
  fileInput.onchange = function () {
    var f = fileInput.files && fileInput.files[0];
    if (!f) return;
    var reader = new FileReader();
    reader.onload = function () { page.img = reader.result; save(); render(); };
    reader.readAsDataURL(f);
  };

  // ---- Scale poster to fit narrow screens (print is unaffected) ----
  var poster = document.getElementById('poster');
  function fit() {
    var s = Math.min(1, (window.innerWidth - 32) / poster.offsetWidth);
    poster.style.transform = s < 1 ? 'scale(' + s + ')' : '';
    poster.parentElement.style.height = s < 1 ? (poster.offsetHeight * s + 40) + 'px' : '';
  }
  window.addEventListener('resize', fit);
  if (document.readyState === 'complete') { render(); fit(); }
  else window.addEventListener('load', function () { render(); fit(); });
})();
