// Pure helpers for the head-to-head comparison page. They only count and match what the
// source reports; nothing here invents a result.

/** Parse a decimal the way Chess-Results writes it ("5,5", "5.5", "5"). Returns a number or null. */
export function sourceNumber(value) {
  const s = String(value ?? '').trim().replace(',', '.');
  return /^[0-9]+(\.[0-9]+)?$/.test(s) ? Number(s) : null;
}

/** Rating as a number, or null when the source gives none (missing, 0 or not a rating). */
export function ratingNumber(value) {
  const s = String(value ?? '').trim();
  return /^[1-9][0-9]{2,3}$/.test(s) ? Number(s) : null;
}

/**
 * Tally of one player's games in a tournament (parsePlayerPage().games).
 * Forfeits are counted apart from games played over the board.
 */
export function recordFromGames(games) {
  const r = { win: 0, draw: 0, loss: 0, forfeitWin: 0, forfeitLoss: 0, bye: 0, pending: 0, other: 0 };
  for (const g of games ?? []) {
    if (g.kind === 'played' && g.outcome in r) r[g.outcome]++;
    else if (g.kind === 'forfeit' && g.outcome === 'win') r.forfeitWin++;
    else if (g.kind === 'forfeit' && g.outcome === 'loss') r.forfeitLoss++;
    else if (g.kind === 'bye') r.bye++;
    else if (g.kind === 'pending') r.pending++;
    else r.other++;
  }
  return r;
}

/** Games in one player's list against the given starting number (same tournament). */
export function meetingsIn(games, opponentSnr) {
  return (games ?? []).filter((g) => opponentSnr && g.opponent?.snr === opponentSnr);
}

/**
 * Head-to-head summary from player A's side. Scores count games played over the board only;
 * forfeits, unplayed and special results are counted but not scored.
 */
export function headToHead(meetings) {
  const s = { played: 0, aWins: 0, draws: 0, bWins: 0, aForfeitWins: 0, bForfeitWins: 0, pending: 0, other: 0, aScore: 0, bScore: 0 };
  for (const g of meetings ?? []) {
    if (g.kind === 'played' && g.outcome === 'win') { s.played++; s.aWins++; s.aScore += 1; }
    else if (g.kind === 'played' && g.outcome === 'loss') { s.played++; s.bWins++; s.bScore += 1; }
    else if (g.kind === 'played' && g.outcome === 'draw') { s.played++; s.draws++; s.aScore += 0.5; s.bScore += 0.5; }
    else if (g.kind === 'forfeit' && g.outcome === 'win') s.aForfeitWins++;
    else if (g.kind === 'forfeit' && g.outcome === 'loss') s.bForfeitWins++;
    else if (g.kind === 'pending') s.pending++;
    else s.other++;
  }
  return s;
}

/** 2.5 → "2½", 0.5 → "½", 3 → "3". */
export function formatScore(n) {
  const whole = Math.floor(n);
  const half = n - whole >= 0.5;
  return half ? `${whole || ''}½` : String(whole);
}

/** Expected score for A against B by the Elo formula, or null without both ratings. */
export function eloExpected(ratingA, ratingB) {
  const a = ratingNumber(ratingA);
  const b = ratingNumber(ratingB);
  if (a === null || b === null) return null;
  return 1 / (1 + 10 ** ((b - a) / 400));
}

/**
 * Tournaments that appear in both players' Chess-Results lists (selectPlayerTournaments()),
 * excluding the current one, with each player's starting number there. Newest first.
 */
export function sharedTournaments(listA, listB, excludeId) {
  const byId = new Map((listB ?? []).filter((t) => t.snr).map((t) => [t.id, t]));
  const out = [];
  for (const t of listA ?? []) {
    const other = byId.get(t.id);
    if (!other || !t.snr || t.id === excludeId) continue;
    out.push({ id: t.id, name: t.name || other.name, endDate: t.endDate || other.endDate || null, snrA: t.snr, snrB: other.snr, asA: t.playedAs, asB: other.playedAs });
  }
  out.sort((x, y) => String(y.endDate ?? '').localeCompare(String(x.endDate ?? '')));
  return out;
}

/** One-letter code and class for a game, for the round-by-round heatmap. Text, not colour, carries the meaning. */
export function outcomeCode(g) {
  if (!g) return { code: '', cls: 'none', label: 'No game' };
  if (g.kind === 'pending') return { code: '·', cls: 'pending', label: 'Not played yet' };
  if (g.kind === 'bye') return { code: 'B', cls: 'bye', label: 'Bye' };
  if (g.kind === 'played' && g.outcome) return { code: { win: 'W', draw: 'D', loss: 'L' }[g.outcome], cls: g.outcome, label: { win: 'Win', draw: 'Draw', loss: 'Loss' }[g.outcome] };
  if (g.kind === 'forfeit' && g.outcome) return { code: g.outcome === 'win' ? '+' : '−', cls: g.outcome === 'win' ? 'fwin' : 'floss', label: g.outcome === 'win' ? 'Win by forfeit' : 'Loss by forfeit' };
  return { code: '?', cls: 'other', label: 'Special result' };
}

export const RATING_BANDS = [
  { label: 'Unrated', test: (r) => r === null },
  { label: '<1400', test: (r) => r !== null && r < 1400 },
  { label: '1400–1599', test: (r) => r >= 1400 && r < 1600 },
  { label: '1600–1799', test: (r) => r >= 1600 && r < 1800 },
  { label: '1800–1999', test: (r) => r >= 1800 && r < 2000 },
  { label: '2000+', test: (r) => r >= 2000 },
];

/**
 * Score against each opponent-rating band, counting games played over the board only
 * (forfeits, byes and unplayed rounds are left out). Returns one entry per band.
 */
export function scoreByRatingBand(games) {
  const out = RATING_BANDS.map((b) => ({ label: b.label, played: 0, score: 0 }));
  for (const g of games ?? []) {
    if (g.kind !== 'played' || !g.outcome) continue;
    const r = ratingNumber(g.opponent?.rating);
    const i = RATING_BANDS.findIndex((b) => b.test(r));
    if (i < 0) continue;
    out[i].played++;
    out[i].score += g.outcome === 'win' ? 1 : g.outcome === 'draw' ? 0.5 : 0;
  }
  return out;
}
