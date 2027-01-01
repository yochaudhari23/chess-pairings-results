// Player avatars: six ancient-warrior helmets (original drawings), filled with a gold gradient.
// The helmet and gradient shade are picked from the player's name, so a player looks the same on every page.
// Drawn with SVG DOM (the CSP allows no inline HTML); cut-outs use the even-odd fill rule.

// Front-facing Corinthian helmet body with a T-shaped face opening and a nose guard.
const FRONT = 'M12 6.6c3.6 0 6 2.5 6 6.1V16c0 2.6-1.5 4.8-3.6 6.4l.1-4.6-1.2-3.9h-2.6l-1.2 3.9.1 4.6C7.5 20.8 6 18.6 6 16v-3.3c0-3.6 2.4-6.1 6-6.1Z'
  + 'M7.6 11.1c1.5-.7 3.2-.5 4.4.4 1.2-.9 2.9-1.1 4.4-.4l-.8 2.8H8.4Z'
  + 'M11.3 11.9h1.4v2.9l-.7 1-.7-1Z';

const HELMETS = {
  // Tall upright plume on a short stem.
  plume: ['M10.9.8h2.2l-.4 4.6h-1.4Z', 'M10.3 5.2h3.4v1.2h-3.4Z', FRONT],
  // Wide fan crest across the top, with brush strokes.
  fan: ['M2.8 7.6C4.8 3.6 8.3 1.4 12 1.4s7.2 2.2 9.2 6.2l-2.4.8C17.2 6 14.8 4.6 12 4.6S6.8 6 5.2 8.4Z'
    + 'M6.6 3.6l1.5 2 .5-.3-1.3-2.1Zm3.8-1.3.6 2.5h.6l-.4-2.6Zm3.2 0-.5 2.6h.6l.6-2.5Zm3.8 1.3-.7 2 .5.3 1.5-2Z',
  'M11.4 4.6h1.2v2.2h-1.2Z', FRONT],
  // Crestless helmet with a raised centre ridge and a pointed brow.
  ridge: ['M12 3.4 13.6 5c2.8.9 4.4 3.5 4.4 7.3V16c0 2.6-1.5 4.8-3.6 6.4l.1-4.6-1.2-3.9h-2.6l-1.2 3.9.1 4.6C7.5 20.8 6 18.6 6 16v-3.7C6 8.5 7.6 5.9 10.4 5Z'
    + 'M11.7 5.4h.6v5.2h-.6Z'
    + 'M7.6 11.1c1.5-.7 3.2-.5 4.4.4 1.2-.9 2.9-1.1 4.4-.4l-.8 2.8H8.4Z'
    + 'M11.3 11.9h1.4v2.9l-.7 1-.7-1Z'],
  // Knob on top with a horsehair tail sweeping down the right side.
  tail: ['M12 3.2a1.2 1.2 0 1 1 0 2.4 1.2 1.2 0 0 1 0-2.4Z',
    'M12.8 4.6C15.8 2.6 19.6 3.4 20.6 7.6c.7 3 0 6 .9 9.2-1.9-2.4-1.9-5.4-2.4-7.9-.6-2.6-2.6-3.8-5.6-3Z',
    FRONT],
  // Side profile facing right, with a curved crest from brow to nape.
  profile: ['M16.6 6.4C13 4.4 8 5.4 5.4 9.8c-1.2 2-1.6 4.8-1.2 7.6C3 15 2.4 11.6 3.6 8.6 5.4 4 10.4 1.4 15.4 2.2c2.2.4 4.2 1.4 5.6 3-1.6-.2-3.2.2-4.4 1.2Z',
    'M7.6 21.6c-1-4.2-.8-9.2 1-12 2-3 5.8-3.6 8.4-2.2 2.2 1.2 3.2 3.4 3.2 5.6h-3.8l-.6 2.2h3l-1.4 6.2c-1.5-.8-2.8-2.2-3.5-3.8l-1.5.6-1.4 3.6Z'
    + 'M9 11.5c2.6-1.9 6-2.1 9.4-1.1l-.2.6c-3.2-.9-6.4-.7-8.8 1Z'
    + 'M11.4 14.5a.9.9 0 1 1 0 1.8.9.9 0 0 1 0-1.8Z'],
  // Rounded dome, no crest, with a low brow band.
  dome: ['M12 5.2c3.8 0 6.2 2.8 6.2 6.9V16c0 2.6-1.5 4.8-3.8 6.4l.1-4.6-1.2-3.9h-2.6l-1.2 3.9.1 4.6C7.3 20.8 5.8 18.6 5.8 16v-3.9C5.8 8 8.2 5.2 12 5.2Z'
    + 'M6.7 10.2h10.6v.5H6.7Z'
    + 'M7.6 11.6c1.5-.5 3.2-.3 4.4.5 1.2-.8 2.9-1 4.4-.5l-.8 2.3H8.4Z'
    + 'M11.3 12.3h1.4v2.5l-.7 1-.7-1Z'],
};
const KINDS = Object.keys(HELMETS);
const SHADES = 3;

function hash(s) {
  let h = 2166136261;
  for (const c of String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** The helmet and gold shade for a player name. */
export function avatarFor(name) {
  const h = hash(name);
  return { helmet: KINDS[h % KINDS.length], shade: Math.floor(h / KINDS.length) % SHADES };
}

const NS = 'http://www.w3.org/2000/svg';
/** Three gold gradients, defined once per page and shared by every avatar (colours come from CSS). */
function ensureGold() {
  if (document.getElementById('hoh-gold-0')) return;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'gold-defs'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
  const defs = document.createElementNS(NS, 'defs');
  for (let i = 0; i < SHADES; i++) {
    const g = document.createElementNS(NS, 'linearGradient');
    for (const [k, v] of Object.entries({ id: `hoh-gold-${i}`, class: `gold-${i}`, x1: '0', y1: '0', x2: '0.35', y2: '1' })) g.setAttribute(k, v);
    for (const off of ['0', '0.5', '1']) { const s = document.createElementNS(NS, 'stop'); s.setAttribute('offset', off); g.append(s); }
    defs.append(g);
  }
  svg.append(defs);
  document.body.append(svg);
}

/** The helmet as an SVG element, filled with gold. */
export function helmetSvg(kind, shade = 0) {
  ensureGold();
  const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({ class: 'helmet', viewBox: '0 0 24 24', fill: `url(#hoh-gold-${shade})`, 'fill-rule': 'evenodd', 'aria-hidden': 'true', focusable: 'false' })) svg.setAttribute(k, v);
  for (const d of HELMETS[kind] ?? HELMETS.plume) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); svg.append(p); }
  return svg;
}

/** A helmet avatar. size: 'lg' (profile), 'md' (lists), 'sm' (standings rows), 'xs' (table), 'pod' (podium), 'vs' (compare). */
export function chessAvatar(name, size = 'md', extraClass = '') {
  const { helmet, shade } = avatarFor(name);
  const span = document.createElement('span');
  span.className = `chess-av av-${size}${extraClass ? ` ${extraClass}` : ''}`;
  span.setAttribute('aria-hidden', 'true');
  span.dataset.helmet = helmet;
  span.append(helmetSvg(helmet, shade));
  return span;
}
