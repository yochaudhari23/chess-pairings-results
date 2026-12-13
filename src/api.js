import { normalizeTournamentId, parseRound } from '../shared/ids.js';

const API_BASE = (import.meta.env.VITE_API_BASE || '').replace(/\/+$/, '');

export class ApiError extends Error {
  constructor(code, message, data = {}) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

/** Fetch normalized data ('pairings' | 'ranking') from the serverless endpoint (Chess-Results has no CORS). */
export async function fetchData(view, tournament, round, signal) {
  const id = normalizeTournamentId(tournament);
  const rd = parseRound(round);
  if (!id || !rd || !['pairings', 'ranking'].includes(view)) throw new ApiError('invalid_input', 'Invalid tournament ID or round.');
  if (!API_BASE) throw new ApiError('config', 'The data service address is not configured for this build.');

  let res;
  try {
    res = await fetch(`${API_BASE}/api/${view}?tournament=${id}&round=${rd}`, { signal, cache: 'no-cache', headers: { Accept: 'application/json' } });
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    throw new ApiError('network', 'Could not reach the data service. Check your connection and try again.');
  }
  let body = null;
  try { body = await res.json(); } catch { /* fall through */ }
  if (res.ok && body && (Array.isArray(body.boards) || Array.isArray(body.rows))) return body;
  if (body?.error?.code) throw new ApiError(body.error.code, body.error.message, body);
  throw new ApiError('upstream_error', 'The data service returned an unexpected response.');
}
