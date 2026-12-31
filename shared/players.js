// Player search across tournaments: input checks, player keys and the arithmetic behind the
// career and comparison screens. Pure functions; shared by the Worker and the app.
import { nameKey, cleanPlayerName } from './parser.js';
import { sourceNumber, ratingNumber } from './compare.js';

const FED_RE = /^[A-Z]{3}$/;
const FIDE_RE = /^[1-9][0-9]{3,9}$/;
// Letters (any script), marks, spaces, and the punctuation names use. Nothing else reaches the source.
const NAME_RE = /^[\p{L}\p{M}][\p{L}\p{M}\s,.'’-]{1,59}$/u;

/**
 * Validate a free-text player query. A run of digits is a FIDE ID; anything else must look like a name
 * (at least two letters). fed is an optional 3-letter federation. Returns { ok, value } or { ok: false, message }.
 */
export function validatePlayerQuery({ q, fed } = {}) {
  const text = String(q ?? '').replace(/\s+/g, ' ').trim();
  const f = String(fed ?? '').trim().toUpperCase();
  if (f && !FED_RE.test(f)) return { ok: false, message: 'Federation must be a 3-letter code such as IND.' };
  if (FIDE_RE.test(text)) return { ok: true, value: { fide: text, name: null, fed: f } };
  if (!NAME_RE.test(text) || (text.match(/\p{L}/gu) ?? []).length < 2) {
    return { ok: false, message: 'Enter a player name (at least two letters) or a FIDE ID.' };
  }
  return { ok: true, value: { fide: null, name: text, fed: f } };
}

/** The search fields to send for a name: "Rao, Arjun" → surname + first name; "Rao" → surname only. */
export function nameQueryFields(name) {
  const raw = String(name ?? '');
  const i = raw.indexOf(',');
  if (i >= 0) return [{ last: cleanPlayerName(raw.slice(0, i)).slice(0, 30), first: cleanPlayerName(raw.slice(i + 1)).slice(0, 30) }];
  const words = cleanPlayerName(raw).split(' ').filter(Boolean);
  if (words.length <= 1) return words.length ? [{ last: words[0].slice(0, 30), first: '' }] : [];
  // "Arjun Rao" or "Rao Arjun": try the last word as surname, then the first word.
  return [
    { last: words.at(-1).slice(0, 30), first: words.slice(0, -1).join(' ').slice(0, 30) },
    { last: words[0].slice(0, 30), first: words.slice(1).join(' ').slice(0, 30) },
  ];
}

/** A stable, shareable key for one player: "fide:25012345" or "name:Rao, Arjun@IND". */
export function playerKey(p) {
  if (FIDE_RE.test(String(p?.fideId ?? ''))) return `fide:${p.fideId}`;
  const fed = FED_RE.test(String(p?.federation ?? '')) ? `@${p.federation}` : '';
  return `name:${String(p?.name ?? '').replace(/[@]/g, ' ').replace(/\s+/g, ' ').trim()}${fed}`;
}

/** Inverse of playerKey, with the same checks as validatePlayerQuery. Returns { fide } or { name, fed }, or null. */
export function parsePlayerKey(key) {
  const s = String(key ?? '').trim();
  let m = /^fide:([1-9][0-9]{3,9})$/.exec(s);
  if (m) return { fide: m[1], name: null, fed: '' };
  m = /^name:([^@]+?)(?:@([A-Z]{3}))?$/.exec(s);
  if (!m) return null;
  const v = validatePlayerQuery({ q: m[1], fed: m[2] ?? '' });
  return v.ok && v.value.name ? v.value : null;
}

/**
 * Group player-database rows (parsePlayerSearch().rows) into distinct players: one per FIDE ID, otherwise
 * one per name (word order ignored) and federation. Most events first.
 */
export function groupPlayers(rows, limit = 60) {
  const map = new Map();
  for (const r of rows ?? []) {
    const k = r.fideId ? `f:${r.fideId}` : `n:${nameKey(r.name)}|${r.federation ?? ''}`;
    let p = map.get(k);
    if (!p) {
      p = { name: r.name, fideId: r.fideId ?? null, federation: r.federation ?? null, club: r.club ?? null, ids: new Set(), lastEnd: null, lastTournament: null };
      map.set(k, p);
    }
    p.ids.add(r.tournament.id);
    if (!p.club && r.club) p.club = r.club;
    if ((r.endDate ?? '') > (p.lastEnd ?? '')) { p.lastEnd = r.endDate; p.lastTournament = r.tournament.name; p.name = r.name; }
  }
  return [...map.values()]
    .map(({ ids, ...p }) => ({ ...p, key: playerKey(p), events: ids.size }))
    .sort((a, b) => b.events - a.events || String(a.name).localeCompare(String(b.name)))
    .slice(0, limit);
}

/** 1 for a rank of "1" (or "1."), the number for any other rank, null when none is given. */
export function rankNumber(rank) {
  const m = /^\s*([1-9][0-9]*)\.?\s*$/.exec(String(rank ?? ''));
  return m ? Number(m[1]) : null;
}

/** Finish as a share of the field (1st of 100 → 1%, 50th of 100 → 50%); null without both numbers. */
export function finishPercent(t) {
  const r = rankNumber(t.rank);
  const n = Number(t.players);
  return r && n > 0 && r <= n ? Math.max(1, Math.round((r / n) * 100)) : null;
}

/** "1st", "2nd", "3rd", "11th". */
export function ordinal(n) {
  const v = n % 100;
  return `${n}${v >= 11 && v <= 13 ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th'}`;
}

/** Events, events won, best finish and average finish (as % of field) from a tournament list. */
export function careerSummary(tournaments) {
  const ranked = (tournaments ?? []).filter((t) => rankNumber(t.rank));
  const pcts = ranked.map(finishPercent).filter((p) => p !== null);
  const best = ranked.reduce((b, t) => (b === null || rankNumber(t.rank) < b ? rankNumber(t.rank) : b), null);
  return {
    events: (tournaments ?? []).length,
    won: ranked.filter((t) => rankNumber(t.rank) === 1).length,
    best,
    avgFinish: pcts.length ? Math.round(pcts.reduce((a, b) => a + b, 0) / pcts.length) : null,
  };
}

/**
 * Win percentage (draws count as half a win) and games won, over games played on the board only.
 * Forfeits, byes and unplayed rounds are left out.
 */
export function winStats(games) {
  let played = 0, points = 0, won = 0;
  for (const g of games ?? []) {
    if (g.kind !== 'played' || !g.outcome) continue;
    played++;
    if (g.outcome === 'win') { points += 1; won++; } else if (g.outcome === 'draw') points += 0.5;
  }
  return { played, points, won, winPct: played ? Math.round((points / played) * 100) : null, wonPct: played ? Math.round((won / played) * 100) : null };
}

/** The 12 calendar months ending with the month of `today` (YYYY-MM), oldest first. */
export function lastTwelveMonths(today = new Date()) {
  const out = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - i, 1));
    out.push(d.toISOString().slice(0, 7));
  }
  return out;
}

/** Win percentage per month, from loaded tournaments ({ endDate, games }); a month with no games is null. */
export function winByMonth(loaded, months) {
  return months.map((m) => {
    const games = (loaded ?? []).filter((t) => String(t.endDate ?? '').startsWith(m)).flatMap((t) => t.games ?? []);
    const s = winStats(games);
    return { month: m, played: s.played, winPct: s.winPct };
  });
}

/** Time control named in a tournament's title, or null when the title does not say. */
export function timeControlOf(name) {
  const m = /\b(blitz|rapid|classical|standard)/i.exec(String(name ?? ''));
  if (!m) return null;
  const k = m[1].toLowerCase();
  return k === 'standard' ? 'classical' : k;
}

/** Win percentage per time control (from tournament titles) for loaded tournaments. */
export function winByTimeControl(loaded) {
  const out = {};
  for (const tc of ['classical', 'rapid', 'blitz']) {
    const s = winStats((loaded ?? []).filter((t) => timeControlOf(t.name) === tc).flatMap((t) => t.games ?? []));
    out[tc] = { played: s.played, winPct: s.winPct };
  }
  return out;
}

/** The most recent tournament rating and title among loaded pages (newest first). */
export function latestRating(loaded) {
  for (const t of loaded ?? []) {
    const r = ratingNumber(t.player?.rating);
    if (r) return { rating: r, title: t.player?.title ?? null };
  }
  return { rating: null, title: (loaded ?? []).find((t) => t.player?.title)?.player.title ?? null };
}

/** Points as a number from a loaded page's player block (5,5 → 5.5). */
export const pointsOf = (t) => sourceNumber(t?.player?.points);

// Details that describe one tournament, not the player (shown on the tournament player page instead).
const PER_EVENT = /^(name|title|starting rank|performance|points|rank|rating change|rtg|rp\b|tiebreak)/i;
// The source writes 0 for "none" in rating and ID fields.
const ZERO_NONE = /rating|ident|fide|elo/i;
/**
 * The player's Chess-Results details (club, year of birth, ratings, IDs…), each from the newest loaded
 * tournament page that has a value for it. Returns [{ label, value, from: { id, name, endDate } }].
 */
export function playerDetails(loaded) {
  const pages = [...(loaded ?? [])].sort((a, b) => String(b.endDate ?? '').localeCompare(String(a.endDate ?? '')));
  const out = new Map();
  for (const t of pages) {
    for (const x of t.info ?? []) {
      const label = String(x.label ?? '').trim();
      const value = String(x.value ?? '').trim();
      if (!label || !value || PER_EVENT.test(label) || (ZERO_NONE.test(label) && /^0+$/.test(value))) continue;
      const key = label.toLowerCase();
      if (!out.has(key)) out.set(key, { label, value, from: { id: t.id, name: t.name, endDate: t.endDate ?? null } });
    }
  }
  return [...out.values()];
}

/** A name as an order-free word set: "Maktedar, Shaurya" and "Shaurya Maktedar" give the same key. */
export const nameWords = (n) => String(n ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean).sort().join(' ');
/**
 * Whether player `p` ({ key?, name, fideId?, federation? }) is the saved player `me`.
 * FIDE IDs decide when both have one; otherwise the same words in the name (any order), and the same federation when both are known.
 */
export function samePlayer(me, p) {
  if (!me || !p) return false;
  if (me.key && p.key && me.key === p.key) return true;
  if (me.fideId && p.fideId) return String(me.fideId) === String(p.fideId);
  const a = nameWords(me.name);
  return !!a && a === nameWords(p.name) && (!me.federation || !p.federation || me.federation.toUpperCase() === String(p.federation).toUpperCase());
}
