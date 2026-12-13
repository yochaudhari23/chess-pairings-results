// Cloudflare Worker -> normalized JSON:
//   GET /api/pairings?tournament=tnr123&round=1
//   GET /api/ranking?tournament=tnr123&round=1
//   GET /api/player?tournament=tnr123&player=12      (player = Chess-Results starting number)
// Accepts ONLY a validated tournament ID + round/player number and builds the upstream URL itself
// (fixed approved host); never forwards arbitrary URLs.
import { normalizeTournamentId, parseRound, parsePlayerNo } from '../shared/ids.js';
import { buildSourceUrl, buildPlayerUrl } from '../shared/source.js';
import { parsePairingsPage, parseRankingPage, parsePlayerPage, PairingsError } from '../shared/parser.js';

const UPSTREAM_TIMEOUT_MS = 8000;
const MAX_UPSTREAM_BYTES = 2_000_000;
const OK_TTL_MS = 60_000; // bounded freshness: a result is at most ~60 s old
const ERR_TTL_MS = 30_000; // deterministic errors only (never upstream failures)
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

async function fetchUpstream(url) {
  let res;
  try {
    res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html', 'Accept-Language': 'en' },
      redirect: 'manual',
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (e) {
    const timeout = e?.name === 'TimeoutError' || e?.name === 'AbortError';
    throw new PairingsError(timeout ? 'upstream_timeout' : 'upstream_error',
      timeout ? 'Chess-Results took too long to respond.' : 'Could not reach Chess-Results.');
  }
  // Blocks, rate limits and redirects are reported, never worked around.
  if (res.status !== 200) {
    throw new PairingsError('upstream_error', `Chess-Results answered with HTTP ${res.status}. Try again later.`);
  }
  const len = Number(res.headers.get('content-length') ?? 0);
  if (len > MAX_UPSTREAM_BYTES) throw new PairingsError('upstream_error', 'Chess-Results response was unexpectedly large.');
  const html = await res.text();
  if (html.length > MAX_UPSTREAM_BYTES) throw new PairingsError('upstream_error', 'Chess-Results response was unexpectedly large.');
  return html;
}

const withId = (id, siblings = []) => siblings.map((x) => (x.current ? { ...x, id } : x));
// Each route: which query parameter it takes, how it is validated, the upstream URL (host is a constant) and the parser.
const ROUTES = {
  '/api/pairings': { param: 'round', fallback: '1', check: parseRound, url: (id, n) => buildSourceUrl(id, n, 'pairings'), parse: parsePairingsPage,
    invalid: 'Round must be a positive whole number.' },
  '/api/ranking': { param: 'round', fallback: '1', check: parseRound, url: (id, n) => buildSourceUrl(id, n, 'ranking'), parse: parseRankingPage,
    invalid: 'Round must be a positive whole number.' },
  '/api/player': { param: 'player', fallback: null, check: parsePlayerNo, url: buildPlayerUrl, parse: parsePlayerPage,
    invalid: 'Player must be a positive whole number (the starting number).' },
};

async function compute(id, n, route) {
  try {
    const html = await fetchUpstream(route.url(id, n));
    const data = route.parse(html, n);
    return { status: 200, ttl: OK_TTL_MS, body: { ...data, tournament: { id, ...data.tournament }, siblings: withId(id, data.siblings), retrievedAt: new Date().toISOString() } };
  } catch (e) {
    if (!(e instanceof PairingsError)) {
      return { status: 502, ttl: 0, body: errBody('upstream_error', 'Unexpected problem reading Chess-Results.') };
    }
    const extra = e.tournament ? { tournament: { id, ...e.tournament }, rounds: e.rounds, siblings: withId(id, e.siblings) } : {};
    const transient = e.code === 'upstream_error' || e.code === 'upstream_timeout';
    return { status: STATUS[e.code] ?? 502, ttl: transient ? 0 : ERR_TTL_MS, body: errBody(e.code, e.message, extra) };
  }
}

export async function handle(request, env = {}) {
  const url = new URL(request.url);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return json(request, env, 405, errBody('invalid_input', 'Method not allowed.'));
  }
  const route = ROUTES[url.pathname];
  if (!route) return json(request, env, 404, errBody('invalid_input', 'Not found.'));

  const id = normalizeTournamentId(url.searchParams.get('tournament'));
  const n = route.check(url.searchParams.get(route.param) ?? route.fallback);
  if (!id) return json(request, env, 400, errBody('invalid_input', 'Tournament must look like tnr1550738.'));
  if (!n) return json(request, env, 400, errBody('invalid_input', route.invalid));

  const key = `${url.pathname}:${id}:${n}`;
  const now = Date.now();
  let hit = cache.get(key);
  if (!hit || hit.exp <= now) {
    cache.delete(key);
    const r = await compute(id, n, route);
    hit = { ...r, exp: now + r.ttl };
    if (r.ttl > 0) {
      if (cache.size >= CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value);
      cache.set(key, hit);
    }
  }
  return json(request, env, hit.status, hit.body, hit.ttl ? Math.floor(Math.min(hit.ttl, hit.exp - now) / 1000) : 0);
}

export default { fetch: (request, env) => handle(request, env) };
