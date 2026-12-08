// Applies the theme, accent and density before first paint. A file, not an inline
// script, so the strict CSP (CSP / Trusted Types) can stay `script-src 'self'`.
(function () {
  // Only an explicit Light or Dark choice sets data-theme; "system" leaves
  // color-scheme as `light dark` (see src/lib/theme.ts).
  try {
    var pref = localStorage.getItem('career-os-theme') || 'system';
    if (pref === 'light' || pref === 'dark') {
      document.documentElement.dataset.theme = pref;
    }
  } catch (e) {}
  // Keys below match src/features/settings/appearance/prefs.ts. Accent
  // presets match ACCENTS there; Cobalt (the default) and anything unknown
  // leave data-accent unset.
  try {
    var accent = localStorage.getItem('career-os-accent');
    if (accent === 'terracotta' || accent === 'sage' || accent === 'plum' || accent === 'graphite') {
      document.documentElement.dataset.accent = accent;
    }
  } catch (e) {}
  try {
    var density = localStorage.getItem('career-os-density');
    if (density) document.documentElement.dataset.density = density;
  } catch (e) {}
})();
