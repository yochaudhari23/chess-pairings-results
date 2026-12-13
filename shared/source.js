import { normalizeTournamentId, parseRound } from './ids.js';

// The only upstream host this project ever contacts.
export const SOURCE_HOST = 'https://s2.chess-results.com';

/** Build the Chess-Results board-pairings URL from an already-validated ID and round. */
export const VIEWS = ['pairings', 'ranking'];

/** art=2: board pairings; art=1: ranking list after the round. */
export function buildSourceUrl(tournamentId, round, view = 'pairings') {
  const id = normalizeTournamentId(tournamentId);
  const rd = parseRound(round);
  if (!id || !rd || !VIEWS.includes(view)) throw new Error('Invalid tournament ID, round or view');
  const art = view === 'ranking' ? 1 : 2;
  return `${SOURCE_HOST}/${id}.aspx?lan=1&art=${art}&rd=${rd}&SNode=S0`;
}
