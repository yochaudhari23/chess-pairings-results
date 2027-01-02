// Runs before first paint so the saved (or system) theme is applied without a flash.
// data-palette is the chosen theme (light, linen, dark, material, warm); data-theme is its mode (light or dark).
// The tab icon, home-screen icon and browser bar follow the theme from the first frame.
(function () {
  var BAR = { light: '#F3F4F8', linen: '#F5F1EA', dark: '#000000', material: '#1A1E24', warm: '#15120E' };
  var t = null;
  try { t = localStorage.getItem('theme'); } catch (e) {}
  if (!BAR[t]) t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  var root = document.documentElement;
  root.setAttribute('data-palette', t);
  root.setAttribute('data-theme', t === 'light' || t === 'linen' ? 'light' : 'dark');
  var icon = document.getElementById('tab-icon');
  if (icon) icon.setAttribute('href', './icons/fav-' + t + '.png');
  var touch = document.getElementById('touch-icon');
  if (touch) touch.setAttribute('href', './icons/touch-' + t + '.png');
  var bar = document.querySelector('meta[name="theme-color"]');
  if (bar) bar.setAttribute('content', BAR[t]);
})();
