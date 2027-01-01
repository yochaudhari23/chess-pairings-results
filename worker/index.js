// Cloudflare Worker -> normalized JSON:
//   GET /api/pairings?tournament=tnr123&round=1
//   GET /api/ranking?tournament=tnr123&round=1
//   GET /api/player?tournament=tnr123&player=12              (player = Chess-Results starting number)
//   GET /api/player-tournaments?tournament=tnr123&player=12  (that player's tournaments in the Chess-Results player database)
//   GET /api/player-search?q=Rao&fed=IND                     (players in the Chess-Results player database; q = name or FIDE ID)
//   GET /api/player-career?key=fide:25012345                  (one player's tournaments; key from player-search)
//   GET /api/tournament-stats?tournament=tnr123               (playing schedule + statistics pages, merged)
// Accepts ONLY a validated tournament ID + round/player number and builds every upstream URL itself
// (fixed approved host); never forwards arbitrary URLs. Search terms are validated (shared/search.js,
// shared/players.js) and only ever filled into the source's own fixed search forms.
import { normalizeTournamentId, parseRound, parsePlayerNo } from '../shared/ids.js';
import { validateSearch } from '../shared/search.js';
import { validatePlayerQuery, nameQueryFields, parsePlayerKey, groupPlayers } from '../shared/players.js';
import { buildSourceUrl, buildPlayerUrl, buildDetailsUrl, buildScheduleUrl, buildStatisticsUrl, PLAYER_SEARCH_URL, TOURNAMENT_SEARCH_URL } from '../shared/source.js';
import {
  parsePairingsPage, parseRankingPage, parsePlayerPage, parseDetailsPage, parseSchedulePage, parseStatisticsPage, parseTournamentSearch, parseSearchForm, parsePlayerSearch, decodeEntities,
  selectPlayerTournaments, nameSearchVariants, nameKey, PairingsError,
} from '../shared/parser.js';

const UPSTREAM_TIMEOUT_MS = 8000;
const MAX_UPSTREAM_BYTES = 2_000_000;
const OK_TTL_MS = 60_000; // bounded freshness: a result is at most ~60 s old
const ERR_TTL_MS = 30_000; // deterministic errors only (never upstream failures)
const SEARCH_TTL_MS = 60 * 60_000; // a player's tournament history changes slowly; each search costs 2 upstream requests
const SEARCH_MAX_ROWS = '2'; // the form's "Maximum number of lines" option value for 500
const SEARCH_ROW_CAP = 500;
const CACHE_MAX_ENTRIES = 200;
const USER_AGENT = 'ChessPairingsResults/1.0 (read-only pairings viewer)';

const cache = new Map(); // per-isolate, bounded, TTL

const STATUS = {
  invalid_input: 400,
  tournament_not_found: 404,
  round_not_found: 404,
  player_not_found: 404,
  not_published: 404,
  unsupported_format: 422,
  details_hidden: 403,
  upstream_error: 502,
  upstream_timeout: 504,
};

function corsHeaders(request, env) {
  const allowed = String(env?.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const origin = request.headers.get('Origin');
  const h = { Vary: 'Origin' };
  if (origin && allowed.includes(origin)) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Access-Control-Allow-Methods'] = 'GET, OPTIONS';
    h['Access-Control-Max-Age'] = '86400';
  }
  return h;
}

function json(request, env, status, body, maxAgeSec = 0) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': maxAgeSec ? `public, max-age=${maxAgeSec}` : 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...corsHeaders(request, env),
    },
  });
}

const errBody = (code, message, extra = {}) => ({ error: { code, message }, ...extra });

/** One request to the approved host. Blocks, rate limits and redirects are reported, never worked around. */
async function fetchUpstream(url, { method = 'GET', body = null, headers = {} } = {}) {
  let res;
  try {
    res = await fetch(url, {
      method,
      body,
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html', 'Accept-Language': 'en', ...headers },
      redirect: 'manual',
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (e) {
    const timeout = e?.name === 'TimeoutError' || e?.name === 'AbortError';
    throw new PairingsError(timeout ? 'upstream_timeout' : 'upstream_error',
      timeout ? 'Chess-Results took too long to respond.' : 'Could not reach Chess-Results.');
  }
  if (res.status !== 200) {
    throw new PairingsError('upstream_error', `Chess-Results answered with HTTP ${res.status}. Try again later.`);
  }
  const len = Number(res.headers.get('content-length') ?? 0);
  if (len > MAX_UPSTREAM_BYTES) throw new PairingsError('upstream_error', 'Chess-Results response was unexpectedly large.');
  const html = await res.text();
  if (html.length > MAX_UPSTREAM_BYTES) throw new PairingsError('upstream_error', 'Chess-Results response was unexpectedly large.');
  const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean);
  const cookies = setCookies.map((c) => c.split(';')[0]).filter((c) => /^[A-Za-z0-9_.-]+=/.test(c)).join('; ');
  return { html, cookies };
}

const withId = (id, siblings = []) => siblings.map((x) => (x.current ? { ...x, id } : x));

/** Turn a thrown error into a cacheable response record. */
function failure(e, id) {
  if (!(e instanceof PairingsError)) {
    return { status: 502, ttl: 0, body: errBody('upstream_error', 'Unexpected problem reading Chess-Results.') };
  }
  const extra = e.tournament ? { tournament: { id, ...e.tournament }, rounds: e.rounds, siblings: withId(id, e.siblings) } : {};
  const transient = e.code === 'upstream_error' || e.code === 'upstream_timeout';
  return { status: STATUS[e.code] ?? 502, ttl: transient ? 0 : ERR_TTL_MS, body: errBody(e.code, e.message, extra) };
}

/** Bounded per-isolate cache around a compute function that returns { status, ttl, body }. */
async function cached(key, compute) {
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.exp > now) return hit;
  cache.delete(key);
  const r = await compute();
  const entry = { ...r, exp: now + r.ttl };
  if (r.ttl > 0) {
    if (cache.size >= CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value);
    cache.set(key, entry);
  }
  return entry;
}

// Chess-Results shows finished tournaments (ended over 5 days ago) only after a visitor presses its
// "Show tournament details" button. The Worker never presses it on its own: it reports the gate, and the
// app offers the same button. Only when the person presses it there (the request then carries
// `shown=1`) does the Worker submit that one button press for the page being viewed.
const GATE_RE = /<input\b[^>]*\bname="cb_alleDetails"/i;

async function pressShowDetails(url, first) {
  const body = new URLSearchParams(parseSearchForm(first.html));
  body.set('cb_alleDetails', 'Show tournament details');
  const r = await fetchUpstream(url, {
    method: 'POST',
    body: body.toString(),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: url, ...(first.cookies ? { Cookie: first.cookies } : {}) },
  });
  if (GATE_RE.test(r.html)) throw new PairingsError('upstream_error', 'Chess-Results did not show the tournament details. Try again later.');
  return r.html;
}

/** Fetch + parse one Chess-Results page (pairings, ranking or player info). */
function pageRoute(url, parse) {
  return (id, n, shown = false) => cached(`page:${shown ? 'shown:' : ''}${url(id, n)}`, async () => {
    try {
      const first = await fetchUpstream(url(id, n));
      let { html } = first;
      const pressed = GATE_RE.test(html) && shown;
      if (pressed) html = await pressShowDetails(url(id, n), first);
      else if (GATE_RE.test(html)) {
        const err = new PairingsError('details_hidden', 'Chess-Results shows this finished tournament only after you press “Show tournament details”, as on its own website.');
        const name = /<title>[^<]*?\s-\s+([^<]+?)\s*<\/title>/i.exec(html)?.[1];
        if (name) err.tournament = { name: decodeEntities(name) };
        throw err;
      }
      const data = parse(html, n);
      return { status: 200, ttl: pressed ? 30 * 60_000 : OK_TTL_MS, body: { ...data, tournament: { id, ...data.tournament }, siblings: withId(id, data.siblings), retrievedAt: new Date().toISOString() } };
    } catch (e) {
      return failure(e, id);
    }
  });
}

const playerPage = pageRoute(buildPlayerUrl, parsePlayerPage);
const schedulePage = pageRoute((id) => buildScheduleUrl(id), parseSchedulePage);
const statisticsPage = pageRoute((id) => buildStatisticsUrl(id), parseStatisticsPage);

/**
 * Playing schedule and statistics for the Info page, from two fixed pages fetched in parallel.
 * If one of them fails the other is still returned (that part is null); both failing, or the
 * "Show tournament details" gate, is reported as the error.
 */
async function tournamentStats(id, _n, shown = false) {
  const [a, b] = await Promise.all([schedulePage(id, 1, shown), statisticsPage(id, 1, shown)]);
  const gated = [a, b].find((r) => r.body?.error?.code === 'details_hidden');
  if (gated) return gated;
  if (a.status !== 200 && b.status !== 200) return a;
  const ok = b.status === 200 ? b : a;
  const s = b.status === 200 ? b.body : null;
  return {
    status: 200, ttl: Math.min(a.ttl, b.ttl), exp: Math.min(a.exp, b.exp),
    body: {
      tournament: ok.body.tournament,
      schedule: a.status === 200 ? a.body.schedule : null,
      statistics: s ? { players: s.players, federations: s.federations, titles: s.titles, games: s.games } : null,
      retrievedAt: ok.body.retrievedAt,
    },
  };
}

const SEARCH_TEXT_FIELDS = ['txt_nachname', 'txt_vorname', 'txt_verein', 'txt_ident', 'txt_fideID', 'txt_von_tag', 'txt_bis_tag', 'txt_GJahr', 'txt_min_elo', 'txt_FED', 'txt_Fed_tur'];

/**
 * The player's tournaments from the Chess-Results player database. The search terms come from the
 * player page (FIDE ID when there is one, otherwise the exact recorded name + federation), never from the client.
 */
/**
 * Run the Chess-Results player-database search once per field set and merge the rows.
 * Each field set is { fide } or { last, first, fed }, already validated.
 */
async function searchPlayerDb(fieldSets, sortByFide = false) {
  const rows = [];
  let capped = false;
  for (const v of fieldSets) {
    const fields = Object.fromEntries(SEARCH_TEXT_FIELDS.map((k) => [k, '']));
    if (v.fide) {
      fields.txt_fideID = v.fide;
    } else {
      fields.txt_nachname = v.last;
      fields.txt_vorname = v.first ?? '';
      if (/^[A-Z]{3}$/.test(v.fed ?? '')) fields.txt_FED = v.fed;
    }
    const form = await fetchUpstream(PLAYER_SEARCH_URL);
    const body = new URLSearchParams(parseSearchForm(form.html));
    for (const [k, val] of Object.entries(fields)) body.set(`ctl00$P1$${k}`, val);
    body.set('ctl00$P1$combo_Sort', sortByFide ? '2' : '0');
    body.set('ctl00$P1$combo_anzahl_zeilen', SEARCH_MAX_ROWS);
    body.set('ctl00$P1$cb_suchen', 'Search');
    const result = await fetchUpstream(PLAYER_SEARCH_URL, {
      method: 'POST',
      body: body.toString(),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: PLAYER_SEARCH_URL, ...(form.cookies ? { Cookie: form.cookies } : {}) },
    });
    const parsed = parsePlayerSearch(result.html);
    rows.push(...parsed.rows);
    if (parsed.rows.length >= SEARCH_ROW_CAP || (parsed.found ?? 0) > parsed.rows.length) capped = true;
  }
  return { rows, capped };
}

/** Field sets for one player: FIDE ID, or every stored spelling of the name (see nameSearchVariants). */
function playerFieldSets(player) {
  if (player.fideId) return [{ fide: player.fideId }];
  return nameSearchVariants(player.name).map((v) => ({ ...v, fed: player.federation ?? '' }));
}

/** A player's tournament list, newest first, cached by search terms. */
function careerOf(player) {
  const terms = player.fideId ? `fide:${player.fideId}` : `name:${nameKey(player.name)}|${player.federation ?? ''}`;
  return cached(`search:${terms}`, async () => {
    try {
      const sets = playerFieldSets(player);
      if (!sets.length) throw new PairingsError('player_not_found', 'This player has no name to search for.');
      const { rows, capped } = await searchPlayerDb(sets, !!player.fideId);
      const { matchedBy, tournaments } = selectPlayerTournaments(rows, player);
      const first = rows.find((r) => (player.fideId ? r.fideId === player.fideId : true));
      return {
        status: 200,
        ttl: SEARCH_TTL_MS,
        body: {
          player: { name: player.name, fideId: player.fideId, federation: player.federation ?? first?.federation ?? null, club: first?.club ?? null },
          matchedBy,
          truncated: capped,
          tournaments,
          retrievedAt: new Date().toISOString(),
        },
      };
    } catch (e) {
      return failure(e, null);
    }
  });
}

/**
 * The player's tournaments from the Chess-Results player database. The search terms come from the
 * player page (FIDE ID when there is one, otherwise the exact recorded name + federation), never from the client.
 */
async function playerTournaments(id, n, shown = false) {
  const p = await playerPage(id, n, shown);
  if (p.status !== 200) return { ...p, ttl: Math.min(p.ttl, ERR_TTL_MS) };
  const player = p.body.player;
  const r = await careerOf({ name: player.name, fideId: player.fideId, federation: player.federation });
  if (r.status !== 200) return r;
  return { ...r, body: { ...r.body, tournament: p.body.tournament, player: { snr: n, name: player.name, fideId: player.fideId, federation: player.federation } } };
}

/** Free-text player search (validated name or FIDE ID), grouped into distinct players. */
function playerSearch(v) {
  return cached(`psearch:${JSON.stringify(v)}`, async () => {
    try {
      const sets = v.fide ? [{ fide: v.fide }] : nameQueryFields(v.name).map((f) => ({ ...f, fed: v.fed }));
      const { rows, capped } = await searchPlayerDb(sets, !!v.fide);
      const players = groupPlayers(rows);
      return { status: 200, ttl: SEARCH_TTL_MS, body: { query: v, players, truncated: capped, retrievedAt: new Date().toISOString() } };
    } catch (e) {
      return failure(e, null);
    }
  });
}

/** One player's career by key: FIDE ID, or name + federation. */
async function playerCareer(key) {
  const r = await careerOf({ name: key.name ?? '', fideId: key.fide, federation: key.fed || null });
  if (r.status === 200 && !r.body.tournaments.length) {
    return { ...r, status: 404, ttl: ERR_TTL_MS, body: errBody('player_not_found', 'No tournaments were found for this player on Chess-Results.') };
  }
  // A FIDE search learns the name from the rows.
  if (r.status === 200 && key.fide) {
    const name = r.body.tournaments[0]?.playedAs ?? r.body.player.name;
    return { ...r, body: { ...r.body, player: { ...r.body.player, name } } };
  }
  return r;
}

/**
 * Tournament database search. Only validated text/date/country values are sent, to the one fixed search form.
 * The source has no state filter, so a state is applied to the returned rows' State column.
 */
function tournamentSearch(v) {
  return cached(`tsearch:${JSON.stringify(v)}`, async () => {
    try {
      const cap = v.state ? 1000 : 500;
      const run = async (from, to) => {
        const form = await fetchUpstream(TOURNAMENT_SEARCH_URL);
        const body = new URLSearchParams(parseSearchForm(form.html));
        const f = {
          txt_bez: v.name, txt_ort: v.location, txt_von_tag: from, txt_bis_tag: to, combo_land: v.country || '-',
          combo_art: '5', combo_sort: '4', combo_bedenkzeit: '0', combo_anzahl_zeilen: cap === 1000 ? '3' : '2',
          txt_leiter: '', txt_tnr: '', txt_veranstalter: '', txt_Hauptschiedsrichter: '', txt_Schiedsrichter: '', txt_eventid: '',
        };
        for (const [k, val] of Object.entries(f)) body.set(`ctl00$P1$${k}`, val);
        body.set('ctl00$P1$cb_suchen', 'Search');
        const result = await fetchUpstream(TOURNAMENT_SEARCH_URL, {
          method: 'POST',
          body: body.toString(),
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: TOURNAMENT_SEARCH_URL, ...(form.cookies ? { Cookie: form.cookies } : {}) },
        });
        const { found, rows } = parseTournamentSearch(result.html);
        return { found: found ?? rows.length, rows };
      };
      let { found, rows } = await run(v.from, v.to);
      let truncated = found >= cap;
      // The state is filtered after the search, so a capped result could hide matches. With a known date
      // range, search each half of it separately and merge (two more requests, still bounded).
      if (truncated && v.state && v.from && v.to && v.from < v.to) {
        const day = 86400000;
        const a = Date.parse(`${v.from}T00:00:00Z`);
        const mid = new Date(a + Math.floor((Date.parse(`${v.to}T00:00:00Z`) - a) / 2 / day) * day).toISOString().slice(0, 10);
        const next = new Date(Date.parse(`${mid}T00:00:00Z`) + day).toISOString().slice(0, 10);
        const h1 = await run(v.from, mid);
        const h2 = await run(next, v.to);
        const seen = new Set();
        rows = [...h1.rows, ...h2.rows].filter((r) => !seen.has(r.id) && seen.add(r.id));
        found = h1.found + h2.found;
        truncated = h1.found >= cap || h2.found >= cap;
      }
      const want = v.state.toLowerCase();
      const kept = (want ? rows.filter((r) => (r.state ?? '').toLowerCase().includes(want)) : rows)
        .map(({ id, name, federation, from, to, location, state, rounds, players, timeControl }) => ({ id, name, federation, from, to, location, state, rounds, players, timeControl }));
      return { status: 200, ttl: 10 * 60_000, body: { query: v, found, tournaments: kept, truncated, cap, retrievedAt: new Date().toISOString() } };
    } catch (e) {
      return failure(e, null);
    }
  });
}

// Each route: which query parameter it takes, how it is validated, and how it is answered.
const ROUTES = {
  '/api/pairings': { param: 'round', fallback: '1', check: parseRound, run: pageRoute((id, n) => buildSourceUrl(id, n, 'pairings'), parsePairingsPage),
    invalid: 'Round must be a positive whole number.' },
  '/api/ranking': { param: 'round', fallback: '1', check: parseRound, run: pageRoute((id, n) => buildSourceUrl(id, n, 'ranking'), parseRankingPage),
    invalid: 'Round must be a positive whole number.' },
  '/api/details': { param: 'round', fallback: '1', check: parseRound, run: pageRoute((id) => buildDetailsUrl(id), parseDetailsPage),
    invalid: 'Round must be a positive whole number.' },
  '/api/tournament-stats': { param: 'round', fallback: '1', check: parseRound, run: tournamentStats,
    invalid: 'Round must be a positive whole number.' },
  '/api/player': { param: 'player', fallback: null, check: parsePlayerNo, run: playerPage,
    invalid: 'Player must be a positive whole number (the starting number).' },
  '/api/player-tournaments': { param: 'player', fallback: null, check: parsePlayerNo, run: playerTournaments,
    invalid: 'Player must be a positive whole number (the starting number).' },
};

export async function handle(request, env = {}) {
  const url = new URL(request.url);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return json(request, env, 405, errBody('invalid_input', 'Method not allowed.'));
  }
  if (url.pathname === '/api/player-search') {
    const p = validatePlayerQuery({ q: url.searchParams.get('q'), fed: url.searchParams.get('fed') });
    if (!p.ok) return json(request, env, 400, errBody('invalid_input', p.message));
    const r = await playerSearch(p.value);
    return json(request, env, r.status, r.body, Math.min(r.ttl ? Math.floor(Math.max(0, r.exp - Date.now()) / 1000) : 0, 60));
  }
  if (url.pathname === '/api/player-career') {
    const key = parsePlayerKey(url.searchParams.get('key'));
    if (!key) return json(request, env, 400, errBody('invalid_input', 'Player must be a FIDE ID or a name.'));
    const r = await playerCareer(key);
    return json(request, env, r.status, r.body, Math.min(r.ttl && r.exp ? Math.floor(Math.max(0, r.exp - Date.now()) / 1000) : 0, 60));
  }
  if (url.pathname === '/api/tournament-search') {
    const p = validateSearch(Object.fromEntries(['name', 'location', 'from', 'to', 'country', 'state'].map((k) => [k, url.searchParams.get(k)])));
    if (!p.ok) return json(request, env, 400, errBody('invalid_input', p.message));
    const r = await tournamentSearch(p.value);
    return json(request, env, r.status, r.body, Math.min(r.ttl ? Math.floor(Math.max(0, r.exp - Date.now()) / 1000) : 0, 60));
  }
  const route = ROUTES[url.pathname];
  if (!route) return json(request, env, 404, errBody('invalid_input', 'Not found.'));

  const id = normalizeTournamentId(url.searchParams.get('tournament'));
  const n = route.check(url.searchParams.get(route.param) ?? route.fallback);
  if (!id) return json(request, env, 400, errBody('invalid_input', 'Tournament must look like tnr1550738.'));
  if (!n) return json(request, env, 400, errBody('invalid_input', route.invalid));

  const r = await route.run(id, n, url.searchParams.get('shown') === '1');
  const left = r.ttl ? Math.floor(Math.max(0, r.exp - Date.now()) / 1000) : 0;
  return json(request, env, r.status, r.body, Math.min(left, 60));
}

export default { fetch: (request, env) => handle(request, env) };
