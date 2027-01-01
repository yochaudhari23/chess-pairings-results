import { normalizeTournamentId, parseRound, parsePlayerNo } from '../shared/ids.js';

const API_BASE = (import.meta.env.VITE_API_BASE || '').replace(/\/+$/, '');

export class ApiError extends Error {
  constructor(code, message, data = {}) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

// Tournaments for which the person pressed "Show tournament details" in this browser session
// (Chess-Results remembers that press for the visit too). Only then may the service press it upstream.
const SHOWN_KEY = 'shownTournaments';
const shown = new Set((() => { try { return JSON.parse(sessionStorage.getItem(SHOWN_KEY) || '[]'); } catch { return []; } })());
export function markDetailsShown(id) {
  shown.add(id);
  try { sessionStorage.setItem(SHOWN_KEY, JSON.stringify([...shown])); } catch { /* storage unavailable */ }
}

const PARAM = {
  pairings: ['round', parseRound], details: ['round', parseRound], ranking: ['round', parseRound],
  player: ['player', parsePlayerNo], 'player-tournaments': ['player', parsePlayerNo],
  'tournament-stats': ['round', parseRound],
};

/**
 * Fetch normalized data from the serverless endpoint (Chess-Results has no CORS).
 * view 'pairings' | 'ranking' take a round number; 'player' takes the player's starting number.
 */
export async function fetchData(view, tournament, n, signal) {
  const id = normalizeTournamentId(tournament);
  const [param, check] = PARAM[view] ?? [];
  const num = check?.(n);
  if (!id || !num) throw new ApiError('invalid_input', 'Invalid tournament ID, round or player.');
  if (!API_BASE) throw new ApiError('config', 'The data service address is not configured for this build.');

  let res;
  try {
    res = await fetch(`${API_BASE}/api/${view}?tournament=${id}&${param}=${num}${shown.has(id) ? '&shown=1' : ''}`, { signal, cache: 'no-cache', headers: { Accept: 'application/json' } });
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    throw new ApiError('network', 'Could not reach the data service. Check your connection and try again.');
  }
  let body = null;
  try { body = await res.json(); } catch { /* fall through */ }
  if (res.ok && body && (Array.isArray(body.boards) || Array.isArray(body.rows) || Array.isArray(body.games) || Array.isArray(body.tournaments) || Array.isArray(body.info) || 'statistics' in body)) return body;
  if (body?.error?.code) throw new ApiError(body.error.code, body.error.message, body);
  throw new ApiError('upstream_error', 'The data service returned an unexpected response.');
}

/** Advanced tournament search (name, location, end-date range, country, state). Values are validated by the service. */
export async function searchTournaments(query, signal) {
  if (!API_BASE) throw new ApiError('config', 'The data service address is not configured for this build.');
  const qs = new URLSearchParams();
  for (const k of ['name', 'location', 'from', 'to', 'country', 'state']) if (query[k]) qs.set(k, query[k]);
  let res;
  try {
    res = await fetch(`${API_BASE}/api/tournament-search?${qs}`, { signal, cache: 'no-cache', headers: { Accept: 'application/json' } });
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    throw new ApiError('network', 'Could not reach the data service. Check your connection and try again.');
  }
  let body = null;
  try { body = await res.json(); } catch { /* fall through */ }
  if (res.ok && body && Array.isArray(body.tournaments)) return body;
  if (body?.error?.code) throw new ApiError(body.error.code, body.error.message, body);
  throw new ApiError('upstream_error', 'The data service returned an unexpected response.');
}

async function getJson(path, ok, signal) {
  if (!API_BASE) throw new ApiError('config', 'The data service address is not configured for this build.');
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, { signal, cache: 'no-cache', headers: { Accept: 'application/json' } });
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    throw new ApiError('network', 'Could not reach the data service. Check your connection and try again.');
  }
  let body = null;
  try { body = await res.json(); } catch { /* fall through */ }
  if (res.ok && body && ok(body)) return body;
  if (body?.error?.code) throw new ApiError(body.error.code, body.error.message, body);
  throw new ApiError('upstream_error', 'The data service returned an unexpected response.');
}

/** Players in the Chess-Results player database matching a name or FIDE ID (validated by the service). */
export function searchPlayers(q, fed, signal) {
  const qs = new URLSearchParams({ q });
  if (fed) qs.set('fed', fed);
  return getJson(`/api/player-search?${qs}`, (b) => Array.isArray(b.players), signal);
}

/** One player's tournaments, by key ("fide:…" or "name:…@FED"). */
export function fetchCareer(key, signal) {
  return getJson(`/api/player-career?${new URLSearchParams({ key })}`, (b) => Array.isArray(b.tournaments), signal);
}
