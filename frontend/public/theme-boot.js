// Colours the page before its first paint, so it never flashes the other theme.
// index.html loads this as a file, not as inline code, so the page needs no 'unsafe-inline' script.
// src/lib/theme.ts keeps the same rules for the running app, and tests/theme.test.mjs checks that
// both agree.
(function () {
  var choice = 'system';
  try {
    var saved = window.localStorage.getItem('frostsweep-theme');
    if (saved === 'light' || saved === 'dark') choice = saved;
  } catch (e) {
    // Storage can be blocked. Then the page follows the system.
  }
  var dark = choice === 'dark'
    || (choice === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  var theme = dark ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', theme);
  // Before the stylesheet arrives, the browser paints the empty page in this scheme.
  var meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.setAttribute('content', theme);
})();
