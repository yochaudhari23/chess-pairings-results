// Player avatars: a flat, two-tone chess piece (original drawings) in a circle.
// Rank picks the piece: 1st king, 2nd queen, 3rd bishop, 4th knight, 5th rook. Anyone else (or no rank known)
// gets a bishop, knight or rook picked from their name, so they look the same on every page. No pawns.
// Drawn with SVG DOM (the CSP allows no inline HTML). The shaded left facet is the same shape clipped.

const BASE = 'M5 18h14v3.4H5Z';
const PIECES = {
  king: [BASE,
    'M11 1.8h2v1.8h1.7v1.9H13V7h-2V5.5H9.3V3.6H11Z',
    'M7 7.8C8.6 7.2 10.3 6.9 12 6.9s3.4.3 5 .9l-1.6 3H8.6Zm1.6 3h6.8l-1.9 2.9 2.5 4.3H8l2.5-4.3Z'],
  queen: [BASE,
    'M6.4 4.8 9 8.5l.3-4.9 1.8 4.2L12 2.2l.9 5.6 1.8-4.2.3 4.9 2.6-3.7-1.4 6.8-2.5 1.7L15.4 18H8.6l1.8-4.6-2.5-1.7Z'],
  bishop: [BASE,
    'M12 2.4 16.2 6.6 12 10.8 7.8 6.6ZM13.3 4.6l.9.9-2.6 2.6-.9-.9Z',
    'M9.6 10.6h4.8v1.4H9.6Zm.9 1.4h3l2.3 6H8.2Z'],
  knight: [BASE,
    'M8.8 18c-.5-2.9.5-4.7 2.6-6.1l-2.1-.7-1.6 1.2-1.4-1.6C7.1 7.3 9.4 4.5 12.5 3.5l.3-1.4 1.5 1.3c2.9.6 4.1 3.6 4.1 7 0 3.2-1.2 5.6-1.6 7.6Z'
    + 'M11.2 6.4a.9.9 0 1 1 0 1.8.9.9 0 0 1 0-1.8Z'],
  rook: [BASE,
    'M6.8 3.6h2.5v1.9h1.5V3.6h2.4v1.9h1.5V3.6h2.5v4.8l-1.7 1.3.6 8.3H8l.6-8.3-1.8-1.3Z'],
};
// The shaded (left) facet of every piece: a jagged split down the middle, like light from the right.
const SHADE_CLIP = 'M0 0h11.6l-1 8.8 1.6 4.4-1.4 4.8H9.4v6.4H0Z';
const FILLERS = ['bishop', 'knight', 'rook'];
const BY_RANK = { 1: 'king', 2: 'queen', 3: 'bishop', 4: 'knight', 5: 'rook' };

function hash(s) {
  let h = 2166136261;
  for (const c of String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
const rankNo = (r) => { const n = parseInt(String(r ?? '').replace(/[^\d]/g, ''), 10); return Number.isFinite(n) && n > 0 ? n : null; };

/** The piece for a player: by rank (1–5) when known, otherwise from the name (bishop, knight or rook). */
export function pieceFor(name, rank) {
  return BY_RANK[rankNo(rank)] ?? FILLERS[hash(name) % FILLERS.length];
}

const NS = 'http://www.w3.org/2000/svg';
function ensureDefs() {
  if (document.getElementById('hoh-shade')) return;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'gold-defs'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
  const defs = document.createElementNS(NS, 'defs');
  const clip = document.createElementNS(NS, 'clipPath');
  clip.setAttribute('id', 'hoh-shade'); clip.setAttribute('clipPathUnits', 'userSpaceOnUse');
  const p = document.createElementNS(NS, 'path'); p.setAttribute('d', SHADE_CLIP); clip.append(p);
  defs.append(clip); svg.append(defs);
  document.body.append(svg);
}

/** The piece as an SVG: light faces, with the left facet shaded. */
export function pieceSvg(piece) {
  ensureDefs();
  const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({ class: 'piece', viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' })) svg.setAttribute(k, v);
  const paths = PIECES[piece] ?? PIECES.rook;
  for (const [cls, clip] of [['face', null], ['facet', 'url(#hoh-shade)']]) {
    const g = document.createElementNS(NS, 'g');
    g.setAttribute('class', cls); g.setAttribute('fill-rule', 'evenodd');
    if (clip) g.setAttribute('clip-path', clip);
    for (const d of paths) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); g.append(p); }
    svg.append(g);
  }
  return svg;
}

/**
 * A round piece avatar. size: 'lg' (profile), 'md' (lists), 'sm' (standings rows), 'xs' (table), 'pod' (podium), 'vs' (compare).
 * opts.rank picks the piece by finishing place; opts.piece forces one.
 */
export function chessAvatar(name, size = 'md', extraClass = '', opts = {}) {
  const piece = opts.piece ?? pieceFor(name, opts.rank);
  const span = document.createElement('span');
  span.className = `chess-av av-${size}${extraClass ? ` ${extraClass}` : ''}`;
  span.setAttribute('aria-hidden', 'true');
  span.dataset.piece = piece;
  span.append(pieceSvg(piece));
  return span;
}

/** Swap the piece shown in an existing avatar (the compare pages update it as games load). */
export function setAvatarPiece(el, piece) {
  if (!el || el.dataset.piece === piece) return;
  el.dataset.piece = piece;
  el.replaceChildren(pieceSvg(piece));
}
