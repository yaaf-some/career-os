// Applies the theme, accent and density before first paint. A file, not an
// inline script, so the strict CSP (EVO-16) can stay `script-src 'self'`.
(function () {
  try {
    var pref = localStorage.getItem('career-os-theme') || 'system';
    var dark =
      pref === 'dark' ||
      (pref !== 'light' &&
        window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches);
    var resolved = dark ? 'dark' : 'light';
    document.documentElement.dataset.theme = resolved;
    document.documentElement.classList.toggle('dark', resolved === 'dark');
  } catch (e) {}
  // Keys match features/settings/appearance/prefs.ts.
  try {
    var root = document.documentElement;
    var accent = localStorage.getItem('career-os-accent');
    if (accent) root.dataset.accent = accent;
    var density = localStorage.getItem('career-os-density');
    if (density) root.dataset.density = density;
  } catch (e) {}
})();
