// Chess avatars: each player gets one of six pieces on one of six colours, picked from their name,
// so the same player always looks the same on every page. Drawn with SVG DOM (the CSP allows no inline HTML).

const BASE = 'M6 18.5h12a1 1 0 0 1 1 1V21H5v-1.5a1 1 0 0 1 1-1Z';
const PIECES = {
  pawn: [BASE, 'M12 3.5a3.2 3.2 0 0 1 2 5.7c1.3.5 2 1.4 2 2.3h-1.6c.3 2.2 1.2 4.6 2.6 7H7c1.4-2.4 2.3-4.8 2.6-7H8c0-.9.7-1.8 2-2.3a3.2 3.2 0 0 1 2-5.7Z'],
  rook: [BASE, 'M6.5 3.5h2.2v2h1.9v-2h2.8v2h1.9v-2h2.2v5L16 10.2l.6 6.3 1 2H6.4l1-2 .6-6.3-1.5-1.7Z'],
  bishop: [BASE, 'M12 2.5a1.3 1.3 0 0 1 .9 2.2c2.4 1.6 3.9 4 3.9 6.3 0 1.4-.6 2.5-1.6 3.1h.6v1.5h-1c.3 1.1 1 2 2 2.9H7.2c1-.9 1.7-1.8 2-2.9h-1v-1.5h.6C7.8 13.5 7.2 12.4 7.2 11c0-2.3 1.5-4.7 3.9-6.3A1.3 1.3 0 0 1 12 2.5Zm1.6 5.2-2.3 2.6.9.8 2.2-2.5Z'],
  knight: [BASE, 'M17.6 18.5H7.7c-.3-3.3 1.1-5.5 3.4-7.3-1.1.2-2 .1-2.7-.4l-1.6 1.1c-.8.2-1.6-.3-1.6-1.2.3-2.3 1.9-4.2 3.6-5.6l-.3-2.3 2 1.3c3.7-.4 6.2 1.6 7 5 .7 3.1.3 6.2.1 9.4ZM10.2 7.3a.8.8 0 1 0 0 1.6.8.8 0 0 0 0-1.6Z'],
  queen: [BASE, 'M12 2.6a1.5 1.5 0 0 1 .7 2.8l1.7 5.4 2.7-3.5a1.4 1.4 0 1 1 1.2.5l-1.6 7H7.3l-1.6-7a1.4 1.4 0 1 1 1.2-.5l2.7 3.5 1.7-5.4A1.5 1.5 0 0 1 12 2.6ZM7.4 16.2h9.2l.5 2.3H6.9Z'],
  king: [BASE, 'M11.2 2.5h1.6v1.6h1.6v1.6h-1.6v1.9c3 .3 5.4 1.8 5.4 4 0 1.5-1 2.8-2.2 3.6l.4 3.3H7.6l.4-3.3C6.8 14.4 5.8 13.1 5.8 11.6c0-2.2 2.4-3.7 5.4-4V5.7H9.6V4.1h1.6Z'],
};
const NAMES = Object.keys(PIECES);
const TONES = 6;

function hash(s) {
  let h = 2166136261;
  for (const c of String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** The piece and colour for a player name. */
export function avatarFor(name) {
  const h = hash(name);
  return { piece: NAMES[h % NAMES.length], tone: Math.floor(h / NAMES.length) % TONES };
}

/** The piece as an SVG element (filled, inherits currentColor). */
export function pieceSvg(piece) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({ class: 'piece', viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': 'true', focusable: 'false' })) svg.setAttribute(k, v);
  for (const d of PIECES[piece] ?? PIECES.pawn) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); svg.append(p); }
  return svg;
}

/** A chess avatar tile. size: 'lg' (profile), 'md' (lists), 'sm' (standings rows), 'xs' (podium/table). */
export function chessAvatar(name, size = 'md', extraClass = '') {
  const { piece, tone } = avatarFor(name);
  const span = document.createElement('span');
  span.className = `chess-av av-${size} tone-${tone}${extraClass ? ` ${extraClass}` : ''}`;
  span.setAttribute('aria-hidden', 'true');
  span.dataset.piece = piece;
  span.append(pieceSvg(piece));
  return span;
}
