// Player avatars: a helmeted warrior bust on a gold tile. One of six warriors and one of three gold
// shades is picked from the player's name, so the same player looks the same on every page.
// Drawn with SVG DOM (the CSP allows no inline HTML).

const SHOULDERS = 'M3.5 24c0-3.5 3.5-4.7 5.5-4.7h6c2 0 5.5 1.2 5.5 4.7Z';
const WARRIORS = {
  // Greek hoplite: Corinthian helmet (T-shaped face opening) under a horsehair crest.
  spartan: [SHOULDERS,
    'M4.6 7C4.6 3 8 .4 12 .4S19.4 3 19.4 7h-1.6c-.2-2.6-2.6-4.2-5.8-4.2S6.4 4.4 6.2 7Z',
    'M6.5 15.5V9c0-3.2 2.5-4.5 5.5-4.5s5.5 1.3 5.5 4.5v6.5c0 1.5-1 2.5-2.5 3h-1.8v-5.9h2.6v-2H8.2v2h2.6v5.9H9c-1.5-.5-2.5-1.5-2.5-3Z'],
  // Norse raider: horned helm with nose guard, and a beard.
  viking: [SHOULDERS,
    'M7 10.8C7 7 9.2 5 12 5s5 2 5 5.8Z',
    'M6.5 11h11v1.5h-11Z',
    'M11.3 12.5h1.4v3l-.7.8-.7-.8Z',
    'M7.3 8.4C5 8 3.4 6 3.4 2.8c1.3 2 2.6 2.9 4.6 3.6Z',
    'M16.7 8.4c2.3-.4 3.9-2.4 3.9-5.6-1.3 2-2.6 2.9-4.6 3.6Z',
    'M7.5 12.5V14c0 3 2 5 4.5 5s4.5-2 4.5-5v-1.5h-1V14c0 1.4-1.5 2-3.5 2s-3.5-.6-3.5-2v-1.5Z'],
  // Medieval knight: great helm with eye slits, breaths and a plume.
  knight: [SHOULDERS,
    'M12 3.6c0-1.6 1.6-2.8 3.8-2.6-1 .7-1.6 1.5-1.6 2.6Z',
    'M6.5 6c0-1.5 1.5-2.5 5.5-2.5s5.5 1 5.5 2.5v10c0 1.5-2 2.5-5.5 2.5s-5.5-1-5.5-2.5ZM7.8 9.4v1.4h3.6V9.4Zm4.8 0v1.4h3.6V9.4Zm1.6 3.6v.9h1.6V13Zm0 2v.9h1.6V15Z'],
  // Samurai: kabuto with crescent crest, flared neck guard and face mask.
  samurai: [SHOULDERS,
    'M12 6C9 5.5 6.5 3.5 6 1.5 8 3 10 3.8 12 4s4-1 6-2.5C17.5 3.5 15 5.5 12 6Z',
    'M7.5 10c0-2.7 2-4 4.5-4s4.5 1.3 4.5 4Z',
    'M4.5 13.6 7 10h10l2.5 3.6-2 .5-1-1.9h-9l-1 1.9Z',
    'M9 13.2h6v2.3c0 1.5-1.3 2.5-3 2.5s-3-1-3-2.5Z'],
  // Roman legionary: galea with a transverse crest and cheek guards.
  roman: [SHOULDERS,
    'M5 5.6C5 3.2 8 2 12 2s7 1.2 7 3.6v.7H5Z',
    'M11.4 6.2h1.2v.8h-1.2Z',
    'M7 11c0-3 2-4.2 5-4.2s5 1.2 5 4.2Z',
    'M6.3 11h11.4v1.2H6.3Z',
    'M6.8 12.2H9v4.3l-1.4 1.1c-.6-1.6-.8-3.6-.8-5.4Z',
    'M17.2 12.2H15v4.3l1.4 1.1c.6-1.6.8-3.6.8-5.4Z'],
  // Maratha / Rajput warrior: spiked helmet with plume holder, nose guard and mail aventail, moustache.
  maratha: [SHOULDERS,
    'M11.4 5.2 12 1l.6 4.2Z',
    'M14.5 5.6l.8-3.2.8.2-.4 3.3Z',
    'M7 10c0-3.2 2.2-5 5-5s5 1.8 5 5Z',
    'M9.3 14.3c1-.6 2-.4 2.7.2.7-.6 1.7-.8 2.7-.2-.7.8-1.9.9-2.7.5-.8.4-2 .3-2.7-.5Z',
    'M9.6 11.6h1.8v.8H9.6Zm3 0h1.8v.8h-1.8Z',
    'M6.6 10H8v5c0 1.6 1.8 2.6 4 2.6s4-1 4-2.6v-5h1.4v6c0 2-2.4 3-5.4 3s-5.4-1-5.4-3Z'],
};
const KINDS = Object.keys(WARRIORS);
const SHADES = 3;

function hash(s) {
  let h = 2166136261;
  for (const c of String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** The warrior and gold shade for a player name. */
export function avatarFor(name) {
  const h = hash(name);
  return { warrior: KINDS[h % KINDS.length], shade: Math.floor(h / KINDS.length) % SHADES };
}

/** The warrior bust as an SVG element (filled with currentColor). */
export function warriorSvg(kind) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({ class: 'warrior', viewBox: '0 0 24 24', fill: 'currentColor', 'fill-rule': 'evenodd', 'aria-hidden': 'true', focusable: 'false' })) svg.setAttribute(k, v);
  for (const d of WARRIORS[kind] ?? WARRIORS.spartan) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); svg.append(p); }
  return svg;
}

/** A warrior avatar tile. size: 'lg' (profile), 'md' (lists), 'sm' (standings rows), 'xs' (table), 'pod' (podium), 'vs' (compare). */
export function chessAvatar(name, size = 'md', extraClass = '') {
  const { warrior, shade } = avatarFor(name);
  const span = document.createElement('span');
  span.className = `chess-av av-${size} shade-${shade}${extraClass ? ` ${extraClass}` : ''}`;
  span.setAttribute('aria-hidden', 'true');
  span.dataset.warrior = warrior;
  span.append(warriorSvg(warrior));
  return span;
}
