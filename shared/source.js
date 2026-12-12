import { normalizeTournamentId, parseRound } from './ids.js';

// The only upstream host this project ever contacts.
export const SOURCE_HOST = 'https://s2.chess-results.com';

/** Build the Chess-Results board-pairings URL from an already-validated ID and round. */
export function buildSourceUrl(tournamentId, round) {
  const id = normalizeTournamentId(tournamentId);
  const rd = parseRound(round);
  if (!id || !rd) throw new Error('Invalid tournament ID or round');
  return `${SOURCE_HOST}/${id}.aspx?lan=1&art=2&rd=${rd}&SNode=S0`;
}
