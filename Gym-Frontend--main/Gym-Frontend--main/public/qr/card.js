/* Shared builder for the small wall QR cards (qr-member-card / qr-attendance-card).
 * Each page sets window.CARD = { id, url, defaultImg?, label, heading, sub, steps[] }.
 * Without defaultImg the QR is generated from `url`. The card is designed once at A6 and
 * scaled exactly: small = 4 x A6 per A4, medium = 2 x A5 per A4 landscape, large = full A4.
 * Text edits, uploaded QR image and chosen size are saved in this browser per card. */
(function () {
  // The page's text comes from its <script type="application/json" id="qr-config">
  var cfgEl = document.getElementById('qr-config');
  var cfg = window.CARD || (cfgEl ? JSON.parse(cfgEl.textContent) : {});
  var B = window.GYM_BRAND;
  cfg.url = cfg.path != null ? B.url(cfg.path) : cfg.url;
  var STORE = 'stargym-' + cfg.id + '-card-v1';
  var state = {};
  try { state = JSON.parse(localStorage.getItem(STORE) || '{}') || {}; } catch (e) { state = {}; }
  var save = function () { try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) {} };
  var displayUrl = cfg.url.replace(/^https?:\/\//, '').replace(/\/$/, '');

  // Plain black-on-white QR (most reliable to scan) generated from the link
  function generatedQr() {
    if (typeof qrcode === 'undefined') return '';
    var qr = qrcode(0, 'M');
    qr.addData(cfg.url);
    qr.make();
    var n = qr.getModuleCount(), rects = '';
    for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) {
      if (qr.isDark(r, c)) rects += 'M' + c + ' ' + r + 'h1v1h-1z';
    }
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 ' + (n + 4) + ' ' + (n + 4) + '" shape-rendering="crispEdges">' +
      '<rect x="-2" y="-2" width="' + (n + 4) + '" height="' + (n + 4) + '" fill="#fff"/><path fill="#000" d="' + rects + '"/></svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }
  var DEFAULT_IMG = cfg.defaultImg || generatedQr();

  var LOGO = '<svg viewBox="0 0 24 24" fill="none" stroke="#111827" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M14.4 14.4 9.6 9.6"/><path d="M18.657 21.485a2 2 0 1 1-2.829-2.828l-1.767 1.768a2 2 0 1 1-2.829-2.829l6.364-6.364a2 2 0 1 1 2.829 2.829l-1.768 1.767a2 2 0 1 1 2.828 2.829z"/><path d="m21.5 21.5-1.4-1.4"/><path d="M3.9 3.9 2.5 2.5"/><path d="M6.404 12.768a2 2 0 1 1-2.829-2.829l1.768-1.767a2 2 0 1 1-2.828-2.829l2.828-2.828a2 2 0 1 1 2.829 2.828l1.767-1.768a2 2 0 1 1 2.829 2.829z"/></svg>';

  document.body.innerHTML =
    '<div class="toolbar">' +
      '<button class="primary" id="btnPrint">🖨️ Print / Save PDF</button>' +
      '<button id="btnFour">Small · 4 per A4</button>' +
      '<button id="btnTwo">Medium · 2 per A4</button>' +
      '<button id="btnOne">Large · full A4</button>' +
      '<button id="btnUpload">⬆️ Upload QR image</button>' +
      '<button id="btnReset">↺ Reset</button>' +
      '<a href="qr-member-card.html"' + (cfg.id === 'member' ? ' class="active"' : '') + '>Member card</a>' +
      '<a href="qr-attendance-card.html"' + (cfg.id === 'attendance' ? ' class="active"' : '') + '>Attendance card</a>' +
      '<div class="hint">Click the QR (or “Upload QR image”) to use your own image · Click any text to edit it — all cards update together · Small &amp; medium: cut along the dashed lines</div>' +
    '</div>' +
    '<input type="file" id="fileInput" accept="image/*" hidden />' +
    '<div class="stage"><div class="sheet two" id="sheet"></div></div>';

  var cardHtml =
    '<div class="card"><div class="card-inner">' +
      '<div class="brand"><div class="logo">' + LOGO + '</div><h1 contenteditable data-key="title">' + B.titleHtmlPlain + '</h1></div>' +
      '<div class="label" contenteditable data-key="label">' + cfg.label + '</div>' +
      '<h2 contenteditable data-key="heading">' + cfg.heading + '</h2>' +
      '<p class="sub" contenteditable data-key="sub">' + cfg.sub + '</p>' +
      '<div class="qr" title="Click to upload your own QR image"><img alt="QR code" /><div class="swap">Upload QR image</div></div>' +
      '<div class="url">' + displayUrl + '</div>' +
      '<ul class="steps">' + cfg.steps.map(function (s, i) {
        return '<li><b>' + (i + 1) + '</b><span contenteditable data-key="s' + (i + 1) + '">' + s + '</span></li>';
      }).join('') + '</ul>' +
    '</div></div>';

  var sheet = document.getElementById('sheet');
  var fileInput = document.getElementById('fileInput');
  function openPicker() { fileInput.value = ''; fileInput.click(); }

  function build() {
    var layout = ['four', 'two', 'one'].indexOf(state.layout) >= 0 ? state.layout : 'two';
    var count = { four: 4, two: 2, one: 1 }[layout];
    sheet.className = 'sheet ' + layout;
    document.getElementById('pageSize').textContent = '@page { size: A4 ' + (layout === 'two' ? 'landscape' : 'portrait') + '; }';
    var html = '';
    for (var i = 0; i < count; i++) html += cardHtml;
    sheet.innerHTML = html;

    // Saved text; keep every copy in sync while editing
    sheet.querySelectorAll('[data-key]').forEach(function (el) {
      var k = el.dataset.key;
      if (state.text && state.text[k] != null) el.innerHTML = state.text[k];
      el.addEventListener('input', function () {
        state.text = state.text || {};
        state.text[k] = el.innerHTML;
        save();
        sheet.querySelectorAll('[data-key="' + k + '"]').forEach(function (o) { if (o !== el) o.innerHTML = el.innerHTML; });
      });
    });
    sheet.querySelectorAll('.qr').forEach(function (box) {
      box.querySelector('img').src = state.img || DEFAULT_IMG;
      box.addEventListener('click', openPicker);
    });
    ['four', 'two', 'one'].forEach(function (l) {
      document.getElementById('btn' + l.charAt(0).toUpperCase() + l.slice(1)).classList.toggle('on', l === layout);
    });
    fit();
  }

  // ---- Upload own QR image ----
  document.getElementById('btnPrint').onclick = function () { window.print(); };
  document.getElementById('btnUpload').onclick = openPicker;
  fileInput.onchange = function () {
    var f = fileInput.files && fileInput.files[0];
    if (!f) return;
    if (!/^image\//.test(f.type)) { alert('Please choose an image file (PNG or JPG).'); return; }
    var reader = new FileReader();
    reader.onload = function () {
      state.img = reader.result;
      try { localStorage.setItem(STORE, JSON.stringify(state)); }
      catch (e) { alert('Image is shown, but it is too large to be remembered after you close this page. Use a smaller image to keep it saved.'); }
      sheet.querySelectorAll('.qr img').forEach(function (img) { img.src = state.img; });
    };
    reader.readAsDataURL(f);
  };
  document.getElementById('btnReset').onclick = function () {
    if (!confirm('Reset the QR image and all text back to the defaults?')) return;
    state = { layout: state.layout }; save(); build();
  };
  document.getElementById('btnFour').onclick = function () { state.layout = 'four'; save(); build(); };
  document.getElementById('btnTwo').onclick = function () { state.layout = 'two'; save(); build(); };
  document.getElementById('btnOne').onclick = function () { state.layout = 'one'; save(); build(); };

  // Scale the sheet down on narrow screens (print is unaffected)
  function fit() {
    var s = Math.min(1, (window.innerWidth - 32) / sheet.offsetWidth);
    sheet.style.transform = s < 1 ? 'scale(' + s + ')' : '';
    sheet.parentElement.style.height = s < 1 ? (sheet.offsetHeight * s + 40) + 'px' : '';
  }
  window.addEventListener('resize', fit);
  build();
})();
