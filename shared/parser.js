// Pure HTML -> normalized JSON parser for a Chess-Results "Board Pairings" page
// (art=2). No DOM, no network: runs in Node, Workers and tests.

export class PairingsError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.code = code; // tournament_not_found | round_not_found | not_published | unsupported_format
    Object.assign(this, extra);
  }
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', frac12: '½' };

export function decodeEntities(s) {
  return s.replace(/&(#x?[0-9a-f]+|[a-z0-9]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const cp = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const text = (html) =>
  decodeEntities(html.replace(/<[^>]*>/g, ''))
    .replace(/[\s ]+/g, ' ')
    .trim();

// Tolerant cell splitting: the source emits malformed cells such as
// `<td & colsp & class="CRc">`, so we split on any `<td`/`<th` opener.
function cellsOf(rowHtml) {
  const parts = rowHtml.split(/<t[dh]\b[^>]*>/i);
  parts.shift();
  return parts.map((p) => text(p.replace(/<\/t[dh]>[\s\S]*$/i, '')));
}

function extractName(html) {
  for (const m of html.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)) {
    const t = text(m[1]);
    if (t && !/^pairings\s*\/\s*results$/i.test(t)) return t;
  }
  return null;
}

function extractRounds(html) {
  const i = html.search(/Board Pairings/i);
  if (i < 0) return { rounds: [], totalRounds: null };
  const end = html.indexOf('</tr>', i);
  const t = decodeEntities(html.slice(i, end < 0 ? undefined : end).replace(/<[^>]*>/g, ' '));
  const rounds = new Set();
  let total = null;
  for (const m of t.matchAll(/\bRd\.\s*([0-9]{1,3})(?:\s*\/\s*([0-9]{1,3}))?/g)) {
    rounds.add(Number(m[1]));
    if (m[2]) total = Math.max(total ?? 0, Number(m[2]));
  }
  return { rounds: [...rounds].sort((a, b) => a - b), totalRounds: total };
}

const SCORE = '(?:1\\/2|0\\.5|½|1|0)';
const PLAYED_RE = new RegExp(`^(${SCORE})\\s*[-:]\\s*(${SCORE})$`);
const FORFEIT_RE = /^([+-])\s*[-:]\s*([+-])$/;
const isBye = (s) => /^bye$/i.test(s);
const half = (s) => s === '½' || s === '1/2' || s === '0.5';

/** Classify a result string without altering it. */
export function classifyResult(result, white, black) {
  if (isBye(black) || isBye(white)) {
    return { kind: 'bye', note: `Bye for ${isBye(black) ? 'White' : 'Black'} player` };
  }
  if (!result) return { kind: 'pending', note: 'No result recorded yet' };
  const f = result.match(FORFEIT_RE);
  if (f) {
    const [, w, b] = f;
    if (w === '+') return { kind: 'forfeit', note: 'Forfeit – White awarded the win' };
    if (b === '+') return { kind: 'forfeit', note: 'Forfeit – Black awarded the win' };
    return { kind: 'forfeit', note: 'Double forfeit – neither player awarded a win' };
  }
  const p = result.match(PLAYED_RE);
  if (p) {
    const [, a, b] = p;
    if (a === '1' && b === '0') return { kind: 'played', outcome: 'white', note: 'White won' };
    if (a === '0' && b === '1') return { kind: 'played', outcome: 'black', note: 'Black won' };
    if (half(a) && half(b)) return { kind: 'played', outcome: 'draw', note: 'Draw' };
  }
  return { kind: 'other', note: 'Special result, shown as reported' };
}

/**
 * @param {string} html  Raw page HTML for art=2&rd=<round>
 * @param {number} round Requested round
 * @returns {{tournament:{name:string,totalRounds:number|null}, rounds:number[], round:number,
 *            sourceNote:string|null, boards:object[]}}
 */
export function parsePairingsPage(html, round) {
  const name = extractName(html);
  const { rounds, totalRounds } = extractRounds(html);
  if (!name && rounds.length === 0) {
    throw new PairingsError('tournament_not_found', 'Tournament not found on Chess-Results.');
  }
  const tournament = { name: name ?? '', totalRounds };
  const ctx = { tournament, rounds };

  const sec = html.search(/<h2\b[^>]*>\s*Pairings\s*\/\s*Results\s*<\/h2>/i);
  const scope = sec >= 0 ? html.slice(sec) : '';
  const tableMatch = scope.match(/<table\b[^>]*class="[^"]*\bCRs1\b[^"]*"[^>]*>([\s\S]*?)<\/table>/i);

  if (!tableMatch) {
    if (rounds.includes(round)) {
      throw new PairingsError('unsupported_format', 'This round is listed, but its pairing table was not recognised.', ctx);
    }
    if (totalRounds && round > totalRounds) {
      throw new PairingsError('round_not_found', `This tournament has ${totalRounds} rounds; round ${round} does not exist.`, ctx);
    }
    const max = rounds.length ? Math.max(...rounds) : 0;
    if (round > max) {
      throw new PairingsError('not_published', `Pairings for round ${round} have not been published yet.`, ctx);
    }
    throw new PairingsError('round_not_found', `Round ${round} was not found for this tournament.`, ctx);
  }

  const rows = [...tableMatch[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => m[1]);
  const headers = rows.length ? cellsOf(rows[0]).map((h) => h.toLowerCase()) : [];
  const idx = {
    board: headers.findIndex((h) => /^bo\.?$|^board$/.test(h)),
    white: headers.indexOf('white'),
    result: headers.indexOf('result'),
    black: headers.indexOf('black'),
  };
  if (Object.values(idx).some((i) => i < 0)) {
    throw new PairingsError(
      'unsupported_format',
      'This tournament uses a pairing layout (for example team events) that this site does not support yet.',
      ctx,
    );
  }
  const h3 = scope.match(/<h3\b[^>]*>\s*Round\s+([0-9]+)/i);
  if (h3 && Number(h3[1]) !== round) {
    throw new PairingsError('unsupported_format', 'The source returned a different round than requested.', ctx);
  }

  const need = Math.max(...Object.values(idx)) + 1;
  const boards = [];
  for (const row of rows.slice(1)) {
    const c = cellsOf(row);
    if (c.length < need || !c[idx.board]) continue;
    const white = c[idx.white];
    const black = c[idx.black];
    const result = c[idx.result];
    boards.push({ board: c[idx.board], white, black, result, ...classifyResult(result, white, black) });
  }
  if (boards.length === 0) {
    throw new PairingsError('not_published', `Pairings for round ${round} have not been published yet.`, ctx);
  }

  const upd = html.match(/Last update\s+([^<,]+?)(?:,|<)/i);
  return {
    tournament,
    rounds: rounds.includes(round) ? rounds : [...rounds, round].sort((a, b) => a - b),
    round,
    sourceNote: upd ? `Chess-Results page reports: last update ${upd[1].trim()}` : null,
    boards,
  };
}
