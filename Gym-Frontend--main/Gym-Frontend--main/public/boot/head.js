// Runs in <head> before the app (was inline in index.html; a file so the CSP can forbid inline
// scripts). Picks the installable app (Public / Admin / Member) before the browser reads the
// manifest, applies the cached theme, and names the iPhone home-screen app.
(function () {
  var p = location.pathname;
  var l = document.querySelector('link[rel="manifest"]');
  var nameMeta = document.querySelector('meta[name="application-name"]');
  var gymName = (nameMeta && nameMeta.content) || 'Gym';
  if (p.indexOf('/admin') === 0) {
    if (l) l.href = '/manifest-admin.json';
    window.__appTitle = gymName + ' Admin';
    window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); window.__adminInstallPrompt = e; });
  } else if (p === '/member' || p.indexOf('/member/') === 0) {
    if (l) l.href = '/manifest-member.json';
    window.__appTitle = gymName + ' Member';
    window.__memberTheme = true;
    // Catch the install prompt even if it fires before React mounts
    window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); window.__memberInstallPrompt = e; });
  }
  // Staff app, member app and kiosk: white phone status bar to match their white headers
  window.__inkApp = p.indexOf('/admin') === 0 || p === '/member' || p.indexOf('/member/') === 0 || p.indexOf('/check-in') === 0;

  var meta = document.querySelector('meta[name="theme-color"]');
  var primary = '#2f5b50';
  try {
    var cached = localStorage.getItem('gym_theme_vars_v1');
    if (cached) {
      var data = JSON.parse(cached);
      if (data && data.vars) {
        var rootStyle = document.documentElement.style;
        for (var key in data.vars) {
          if (Object.prototype.hasOwnProperty.call(data.vars, key)) {
            rootStyle.setProperty(key, data.vars[key]);
          }
        }
      }
      if (data && data.primaryHex) primary = data.primaryHex;
      if (data && data.pwaMode) document.documentElement.dataset.pwaMode = data.pwaMode;
    }
  } catch (e) {}
  if (meta) meta.content = window.__inkApp ? '#ffffff' : primary;

  var appleTitle = document.querySelector('meta[name="apple-mobile-web-app-title"]');
  if (window.__appTitle && appleTitle) appleTitle.content = window.__appTitle;
})();
