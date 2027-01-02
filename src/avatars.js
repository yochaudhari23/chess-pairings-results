// Player avatars: a flat, two-tone chess piece bust (original drawings), cropped by a ringed circle.
// Rank picks the piece: 1st king, 2nd queen, 3rd bishop, 4th knight, 5th rook. Anyone else (or no rank known)
// gets a bishop, knight or rook picked from their name, so they look the same on every page. No pawns.
// Drawn with SVG DOM (the CSP allows no inline HTML). The shaded left facet is the same shape clipped.

// Bust style: each piece stands on a collar and a wide foot that runs off the bottom of the circle,
// so the round frame crops it like a portrait.
const FOOT = ['M8.6 16.4h6.8v1.5H8.6Z', 'M7.6 18.5h8.8l.9 1.1H6.7Z', 'M6.4 20.2h11.2L19.4 25H4.6Z'];
const PIECES = {
  king: [...FOOT,
    'M11.1 1.2h1.8v1.5h1.5v1.7h-1.5v1.7h-1.8V4.4H9.6V2.7h1.5Z',
    'M10.2 6.6h3.6v1.2h-3.6Z',
    'M6.8 8.4h10.4l-2.6 8H9.4Z'],
  queen: [...FOOT,
    'M12 1.4a1.3 1.3 0 1 1 0 2.6 1.3 1.3 0 0 1 0-2.6Z',
    'M6.4 5.2 9 7.6l1.4-3L12 7.2l1.6-2.6 1.4 3 2.6-2.4-1.5 6H7.9Z',
    'M8.2 11.2h7.6l-1.5 5.2H9.7Z'],
  bishop: [...FOOT,
    'M12 1.3a1.05 1.05 0 1 1 0 2.1 1.05 1.05 0 0 1 0-2.1Z',
    'M12 3.8c2.5 1.7 3.8 3.8 3.8 5.9 0 1.5-.9 2.6-2 3.1h-3.6c-1.1-.5-2-1.6-2-3.1 0-2.1 1.3-4.2 3.8-5.9ZM13.9 5.7l1 .9-3 3.8-1-.8Z',
    'M9.4 13.2h5.2v1.2H9.4Zm.6 1.2h4l.5 2H9.5Z'],
  knight: [...FOOT,
    'M9 16.6c-.4-2.5.6-4 2.6-5.2l-2.2-.6-1.7 1.3-1.6-1.6C6.9 7 9.3 4 12.6 3l.4-1.6 1.6 1.4c3.1.7 4.4 3.7 4.4 7.1 0 2.9-1 5-1.4 6.7Z'
    + 'M11.2 5.9a.95.95 0 1 1 0 1.9.95.95 0 0 1 0-1.9Z'],
  rook: [...FOOT,
    'M6.8 2.6h2.4v1.9h1.6V2.6h2.4v1.9h1.6V2.6h2.4v4.9l-1.8 1.3.7 7.6H7.9l.7-7.6-1.8-1.3Z'],
};
// The shaded (left) facet of every piece: a jagged split down the middle, like light from the right.
const SHADE_CLIP = 'M0 0h11.6l-1 8.8 1.6 4.4-1.4 4.8H9.4v7H0Z';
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
