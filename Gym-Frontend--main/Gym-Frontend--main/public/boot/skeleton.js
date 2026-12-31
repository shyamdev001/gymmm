// Runs right after the pre-rendered skeleton (was inline in index.html).
(function () {
  // Web fonts load without blocking the first paint (was an inline onload handler)
  var fonts = document.querySelectorAll('link[data-async-font]');
  var useFont = function (link) { link.media = 'all'; };
  for (var i = 0; i < fonts.length; i++) {
    if (fonts[i].sheet) useFont(fonts[i]);
    else fonts[i].addEventListener('load', useFont.bind(null, fonts[i]));
  }

  // Every surface opens on the same light ground as the app (DESIGN.md): no dark flash before React paints
})();
