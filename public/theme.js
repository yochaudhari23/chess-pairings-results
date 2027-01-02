// Runs before first paint so the saved (or system) theme is applied without a flash.
// data-palette is the chosen theme (light, dark, material, warm); data-theme is its mode (light or dark).
(function () {
  var t = null;
  try { t = localStorage.getItem('theme'); } catch (e) {}
  if (['light', 'dark', 'material', 'warm'].indexOf(t) < 0) t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.setAttribute('data-palette', t);
  document.documentElement.setAttribute('data-theme', t === 'light' ? 'light' : 'dark');
})();
