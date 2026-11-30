// Applies the theme and density before first paint. A file, not an inline
// script, so the strict CSP (EVO-16) can stay `script-src 'self'`.
(function () {
  // Only an explicit Light or Dark choice sets data-theme; "system" leaves
  // color-scheme as `light dark` (see src/lib/theme.ts).
  try {
    var pref = localStorage.getItem('career-os-theme') || 'system';
    if (pref === 'light' || pref === 'dark') {
      document.documentElement.dataset.theme = pref;
    }
  } catch (e) {}
  // Key matches src/features/settings/appearance/prefs.ts.
  try {
    var density = localStorage.getItem('career-os-density');
    if (density) document.documentElement.dataset.density = density;
  } catch (e) {}
})();
