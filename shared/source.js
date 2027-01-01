import { normalizeTournamentId, parseRound, parsePlayerNo } from './ids.js';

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

/** Tournament details page: organiser, announcement, links and download files (art=4 with turdet=YES). */
export function buildDetailsUrl(tournamentId) {
  const id = normalizeTournamentId(tournamentId);
  if (!id) throw new Error('Invalid tournament ID');
  return `${SOURCE_HOST}/${id}.aspx?lan=1&art=4&turdet=YES&SNode=S0`;
}

/** Playing schedule (art=14): round dates and times as the organiser entered them. */
export function buildScheduleUrl(tournamentId) {
  const id = normalizeTournamentId(tournamentId);
  if (!id) throw new Error('Invalid tournament ID');
  return `${SOURCE_HOST}/${id}.aspx?lan=1&art=14&turdet=YES&SNode=S0`;
}

/** Statistics (art=13): federations, titles and game results per round. */
export function buildStatisticsUrl(tournamentId) {
  const id = normalizeTournamentId(tournamentId);
  if (!id) throw new Error('Invalid tournament ID');
  return `${SOURCE_HOST}/${id}.aspx?lan=1&art=13&turdet=YES&SNode=S0`;
}

/** Player info page (art=9) from an already-validated ID and starting number. */
export function buildPlayerUrl(tournamentId, snr) {
  const id = normalizeTournamentId(tournamentId);
  const n = parsePlayerNo(snr);
  if (!id || !n) throw new Error('Invalid tournament ID or player number');
  return `${SOURCE_HOST}/${id}.aspx?lan=1&art=9&snr=${n}&SNode=S0`;
}

/** Chess-Results' tournament database search form (the Worker submits it; see /api/tournament-search). */
export const TOURNAMENT_SEARCH_URL = `${SOURCE_HOST}/TurnierSuche.aspx?lan=1&SNode=S0`;

/** Chess-Results' own player search (a form; users search there themselves). */
export const PLAYER_SEARCH_URL = `${SOURCE_HOST}/SpielerSuche.aspx?lan=1`;

/** FIDE profile, which lists a FIDE-rated player's rated events. */
export function fideProfileUrl(fideId) {
  return /^[1-9][0-9]{3,9}$/.test(String(fideId ?? '')) ? `https://ratings.fide.com/profile/${fideId}` : null;
}
