// DOM helpers shared by the tournament screens and the player screens. Everything is built with
// DOM APIs (the CSP allows no inline HTML or styles).

/** Element with attributes and children; `class` sets className, null/undefined attributes are skipped. */
export function node(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v;
    else if (v !== undefined && v !== null) n.setAttribute(k, v);
  }
  n.append(...kids.filter((k) => k !== null && k !== undefined && k !== false));
  return n;
}

/** Small outline icon from path data. */
export function icon(...paths) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({ class: 'ic', viewBox: '0 0 24 24', width: '16', height: '16', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.75', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' })) svg.setAttribute(k, v);
  for (const d of paths) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); svg.append(p); }
  return svg;
}

/** Elements carrying data-w get their width (CSS custom property --w) set through the CSSOM. */
export function applyWidths(root) {
  for (const i of root.querySelectorAll('[data-w]')) i.style.setProperty('--w', `${i.dataset.w}%`);
  for (const i of root.querySelectorAll('[data-h]')) i.style.setProperty('--h', `${i.dataset.h}%`);
}
