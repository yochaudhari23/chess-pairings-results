// Input parsing/validation shared by the frontend and the Worker.
export const TOURNAMENT_ID_RE = /^tnr[0-9]+$/i;
export const MAX_ROUND = 999;

export function normalizeTournamentId(value) {
  const s = String(value ?? '').trim();
  return TOURNAMENT_ID_RE.test(s) ? s.toLowerCase() : null;
}

/** Positive integer round (no signs, decimals or exponent forms). Returns number or null. */
export function parseRound(value) {
  const s = String(value ?? '').trim();
  if (!/^[0-9]{1,3}$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 && n <= MAX_ROUND ? n : null;
}

/**
 * Accepts "tnr1550738" or a Chess-Results URL such as
 * https://s2.chess-results.com/tnr1550738.aspx?lan=1&art=2&rd=3
 * Returns { id, round|null } or null when no valid tournament ID is found.
 */
export function parseTournamentInput(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  const direct = normalizeTournamentId(raw);
  if (direct) return { id: direct, round: null };

  let url;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  const host = url.hostname.toLowerCase();
  if (host !== 'chess-results.com' && !host.endsWith('.chess-results.com')) return null;
  const m = url.pathname.match(/\/(tnr[0-9]+)\.aspx$/i);
  if (!m) return null;
  return { id: m[1].toLowerCase(), round: parseRound(url.searchParams.get('rd')) };
}

/** Starting number of a player within a tournament (Chess-Results "snr"). */
export function parsePlayerNo(value) {
  const s = String(value ?? '').trim();
  if (!/^[0-9]{1,4}$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 ? n : null;
}

/** "24-1": the starting numbers of two different players to compare. Returns { a, b } or null. */
export function parseComparePair(value) {
  const m = String(value ?? '').trim().match(/^([0-9]{1,4})-([0-9]{1,4})$/);
  if (!m) return null;
  const a = parsePlayerNo(m[1]);
  const b = parsePlayerNo(m[2]);
  return a && b && a !== b ? { a, b } : null;
}
