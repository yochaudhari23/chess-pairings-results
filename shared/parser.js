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
function rawCellsOf(rowHtml) {
  const parts = rowHtml.split(/<t[dh]\b[^>]*>/i);
  parts.shift();
  return parts.map((p) => p.replace(/<\/t[dh]>[\s\S]*$/i, ''));
}
function cellsOf(rowHtml) {
  return rawCellsOf(rowHtml).map(text);
}

/** Starting number from a player link (`…art=9…&snr=12`), or null. */
export function snrOf(cellHtml) {
  const m = String(cellHtml ?? '').match(/href="[^"]*?[?&;]snr=([0-9]{1,4})(?:[&"#]|$)/i);
  return m ? Number(m[1]) : null;
}
/** Chess-Results uses 0 (or "-") for "no rating". */
const ratingOrNull = (v) => (/^[1-9][0-9]{2,3}$/.test(v ?? '') ? v : null);

function extractName(html) {
  for (const m of html.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)) {
    const t = text(m[1]);
    if (t && !/^pairings\s*\/\s*results$/i.test(t)) return t;
  }
  return null;
}

function extractRounds(html, label = 'Board Pairings') {
  const i = html.search(new RegExp(label, 'i'));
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

/** "Tournament selection" row: sibling tournaments of the same event. The current one is unlinked. */
export function extractSiblings(html) {
  const i = html.search(/Tournament selection/i);
  if (i < 0) return [];
  const end = html.indexOf('</tr>', i);
  const row = html.slice(i, end < 0 ? undefined : end);
  const out = [];
  const re = /<a\b[^>]*href="[^"]*?(tnr[0-9]+)\.aspx[^"]*"[^>]*>([\s\S]*?)<\/a>|<i>\s*<b>([\s\S]*?)<\/b>\s*<\/i>/gi;
  for (const m of row.matchAll(re)) {
    if (m[1]) out.push({ id: m[1].toLowerCase(), label: text(m[2]), current: false });
    else out.push({ id: null, label: text(m[3]), current: true });
  }
  return out.filter((x) => x.label).slice(0, 50);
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
  const siblings = extractSiblings(html);
  const ctx = { tournament, rounds, siblings };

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
  // Unlabelled column right before a name holds the title (FM, WIM…); the first "Rtg" after a name is its rating.
  const titleIdx = (i) => (i > 0 && headers[i - 1] === '' ? i - 1 : -1);
  const rtgAfter = (i) => headers.findIndex((h, j) => j > i && h === 'rtg');
  const ptsAfter = (i, limit) => { const j = headers.findIndex((h, k) => k > i && /^pts\.?$/.test(h)); return j >= 0 && j < limit ? j : -1; };
  const col = { wTitle: titleIdx(idx.white), bTitle: titleIdx(idx.black), wRtg: rtgAfter(idx.white), bRtg: rtgAfter(idx.black),
    wPts: ptsAfter(idx.white, idx.result), bPts: ptsAfter(idx.result, idx.black) };
  if (col.wRtg > idx.black) col.wRtg = -1;
  const boards = [];
  for (const row of rows.slice(1)) {
    const raw = rawCellsOf(row);
    const c = raw.map(text);
    if (c.length < need || !c[idx.board]) continue;
    const white = c[idx.white];
    const black = c[idx.black];
    const result = c[idx.result];
    const side = (nameI, titleI, rtgI, ptsI) => ({
      snr: snrOf(raw[nameI]),
      title: titleI >= 0 && c[titleI] ? c[titleI] : null,
      rating: rtgI >= 0 ? ratingOrNull(c[rtgI]) : null,
      // Points before this round, as the source lists them (kept as text, e.g. "1,5").
      points: ptsI >= 0 && c[ptsI] !== '' ? c[ptsI] : null,
    });
    boards.push({
      board: c[idx.board], white, black, result, ...classifyResult(result, white, black),
      whiteInfo: side(idx.white, col.wTitle, col.wRtg, col.wPts),
      blackInfo: side(idx.black, col.bTitle, col.bRtg, col.bPts),
    });
  }
  if (boards.length === 0) {
    throw new PairingsError('not_published', `Pairings for round ${round} have not been published yet.`, ctx);
  }

  const upd = html.match(/Last update\s+([^<,]+?)(?:,|<)/i);
  return {
    tournament,
    siblings,
    rounds: rounds.includes(round) ? rounds : [...rounds, round].sort((a, b) => a - b),
    round,
    sourceNote: upd ? `Chess-Results page reports: last update ${upd[1].trim()}` : null,
    boards,
  };
}

/**
 * Ranking after a round (Chess-Results art=1&rd=N, "Rank after Round N").
 * Columns are taken from the source headers; blank-header columns are dropped.
 * @returns {{tournament, siblings, rounds:number[], round:number, columns:{label:string}[], nameCol:number, rows:string[][], sourceNote}}
 */
export function parseRankingPage(html, round) {
  const name = extractName(html);
  const { rounds } = extractRounds(html, 'Ranking list after');
  const siblings = extractSiblings(html);
  if (!name && rounds.length === 0) {
    throw new PairingsError('tournament_not_found', 'Tournament not found on Chess-Results.');
  }
  const tournament = { name: name ?? '', totalRounds: null };
  const ctx = { tournament, rounds, siblings };

  const sec = html.search(/<h2\b[^>]*>\s*(?:Final\s+)?Rank(?:ing)?\s+after\s+(?:Round\s+)?[0-9]/i);
  const scope = sec >= 0 ? html.slice(sec) : '';
  const tableMatch = scope.match(/<table\b[^>]*class="[^"]*\bCRs1\b[^"]*"[^>]*>([\s\S]*?)<\/table>/i);
  if (!tableMatch) {
    if (rounds.includes(round)) {
      throw new PairingsError('unsupported_format', 'This ranking is listed, but its table was not recognised.', ctx);
    }
    const max = rounds.length ? Math.max(...rounds) : 0;
    throw new PairingsError(round > max ? 'not_published' : 'round_not_found',
      round > max ? `The ranking after round ${round} is not available yet.` : `Ranking after round ${round} was not found.`, ctx);
  }
  const h2 = scope.match(/<h2\b[^>]*>[^<]*?after\s+(?:Round\s+)?([0-9]+)/i); // "Rank after Round 3" / "Final Ranking after 6 Rounds"
  if (h2 && Number(h2[1]) !== round) {
    throw new PairingsError('unsupported_format', 'The source returned a different round than requested.', ctx);
  }
  const trs = [...tableMatch[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => m[1]);
  const headers = trs.length ? cellsOf(trs[0]) : [];
  const keep = headers.map((h, i) => (h ? i : -1)).filter((i) => i >= 0);
  const lower = headers.map((h) => h.toLowerCase());
  if (!lower.includes('name') || !lower.some((h) => /^rk\.?$/.test(h))) {
    throw new PairingsError('unsupported_format', 'This ranking layout is not supported yet.', ctx);
  }
  const nameI = lower.indexOf('name');
  const titleI = nameI > 0 && headers[nameI - 1] === '' ? nameI - 1 : -1;
  const rows = [];
  const meta = [];
  for (const tr of trs.slice(1)) {
    const raw = rawCellsOf(tr);
    const c = raw.map(text);
    if (c.length < headers.length) continue;
    rows.push(keep.map((i) => c[i]));
    meta.push({ snr: snrOf(raw[nameI]), title: titleI >= 0 && c[titleI] ? c[titleI] : null });
  }
  if (!rows.length) throw new PairingsError('not_published', `The ranking after round ${round} is not available yet.`, ctx);
  const columns = keep.map((i) => ({ label: headers[i] }));
  const upd = html.match(/Last update\s+([^<,]+?)(?:,|<)/i);
  return {
    tournament,
    siblings,
    rounds,
    round,
    columns,
    nameCol: columns.findIndex((c) => c.label.toLowerCase() === 'name'),
    rows,
    meta,
    sourceNote: upd ? `Chess-Results page reports: last update ${upd[1].trim()}` : null,
  };
}

// ---------- player info (art=9&snr=N) ----------

/** Player result from the player's own perspective, kept as reported. */
export function classifyPlayerResult(result, opponent) {
  if (/^(bye|not paired|spielfrei)$/i.test(opponent) || /^bye$/i.test(opponent)) return { kind: 'bye', note: 'Bye' };
  if (!result) return { kind: 'pending', note: 'Not played yet' };
  if (/^\+$/.test(result)) return { kind: 'forfeit', outcome: 'win', note: 'Won by forfeit' };
  if (/^-$/.test(result)) return { kind: 'forfeit', outcome: 'loss', note: 'Lost by forfeit' };
  if (result === '1') return { kind: 'played', outcome: 'win', note: 'Win' };
  if (result === '0') return { kind: 'played', outcome: 'loss', note: 'Loss' };
  if (result === '½' || result === '1/2' || result === '0.5' || result === '0,5') return { kind: 'played', outcome: 'draw', note: 'Draw' };
  return { kind: 'other', note: 'Special result, shown as reported' };
}

/**
 * @returns {{tournament:{name:string}, player:{name, title, rating, fideId, federation, points, rank, startingRank},
 *            info:{label:string,value:string}[], games:object[], sourceNote}}
 */
export function parsePlayerPage(html, snr) {
  const name = extractName(html);
  const sec = html.search(/<h2\b[^>]*>\s*Player info\s*<\/h2>/i);
  if (!name && sec < 0) throw new PairingsError('tournament_not_found', 'Tournament not found on Chess-Results.');
  const tournament = { name: name ?? '', totalRounds: null };
  if (sec < 0) throw new PairingsError('unsupported_format', 'This page does not have a player info section this site can read.', { tournament });

  // Result cells embed a small table with a colour marker; flatten it before splitting rows.
  let scope = html.slice(sec).replace(
    /<table>\s*<tr>\s*<td>\s*<div class="Farbe([a-z]*)T"><\/div>\s*<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<\/tr>\s*<\/table>/gi,
    (m, colour, res) => `@@${colour || '-'}@@${res}`,
  );
  const end = scope.search(/<\/div>/i);
  if (end > 0) scope = scope.slice(0, end);
  const tables = [...scope.matchAll(/<table\b[^>]*class="[^"]*\bCRs1\b[^"]*"[^>]*>([\s\S]*?)<\/table>/gi)].map((m) => m[1]);
  if (!tables.length) throw new PairingsError('player_not_found', `Player ${snr} was not found in this tournament.`, { tournament });

  const info = [];
  for (const m of tables[0].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const c = cellsOf(m[1]);
    if (c.length >= 2 && c[0]) info.push({ label: c[0].replace(/\s+$/, ''), value: c[1].replace(/,\s*$/, '') });
  }
  const get = (re) => info.find((x) => re.test(x.label))?.value ?? null;
  const player = {
    snr,
    name: get(/^name$/i) ?? '',
    title: get(/^title$/i),
    rating: ratingOrNull(get(/^rating$/i)),
    fideId: /^[1-9][0-9]{3,9}$/.test(get(/^fide-?id$/i) ?? '') ? get(/^fide-?id$/i) : null,
    federation: get(/^federation$/i),
    points: get(/^points$/i),
    rank: get(/^rank$/i),
    startingRank: get(/^starting rank$/i),
  };
  if (!player.name) throw new PairingsError('player_not_found', `Player ${snr} was not found in this tournament.`, { tournament });

  const games = [];
  const gt = tables[1];
  if (gt) {
    const trs = [...gt.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => m[1]);
    const headers = trs.length ? cellsOf(trs[0]).map((h) => h.toLowerCase()) : [];
    const ix = (re) => headers.findIndex((h) => re.test(h));
    const I = { rd: ix(/^rd\.?$/), bo: ix(/^bo\.?$/), sno: ix(/^sno$/), name: ix(/^name$/), rtg: ix(/^rtg$/), fed: ix(/^fed$/), pts: ix(/^pts\.?$/), res: ix(/^res\.?$/) };
    if (I.rd < 0 || I.name < 0 || I.res < 0) {
      throw new PairingsError('unsupported_format', 'The player results table was not recognised.', { tournament });
    }
    const titleI = I.name > 0 && headers[I.name - 1] === '' ? I.name - 1 : -1;
    for (const tr of trs.slice(1)) {
      const raw = rawCellsOf(tr);
      const c = raw.map(text);
      if (c.length <= I.res || !/^[0-9]+$/.test(c[I.rd])) continue;
      let res = c[I.res];
      let colour = null;
      const mk = res.match(/^@@([a-z-]+)@@\s*([\s\S]*)$/);
      if (mk) { colour = mk[1] === 'w' ? 'white' : mk[1] === 's' ? 'black' : null; res = mk[2].trim(); }
      const opp = c[I.name];
      const dash = (v) => (v === '-' || v === '' ? null : v);
      games.push({
        round: Number(c[I.rd]),
        board: I.bo >= 0 ? dash(c[I.bo]) : null,
        colour,
        opponent: {
          name: opp,
          // Some tournaments don't link opponents; their starting number is still in the SNo column.
          snr: snrOf(raw[I.name]) ?? (I.sno >= 0 && /^[0-9]{1,4}$/.test(c[I.sno]) && Number(c[I.sno]) >= 1 ? Number(c[I.sno]) : null),
          title: titleI >= 0 && c[titleI] ? c[titleI] : null,
          rating: I.rtg >= 0 ? ratingOrNull(c[I.rtg]) : null,
          federation: I.fed >= 0 ? dash(c[I.fed]) : null,
          points: I.pts >= 0 ? dash(c[I.pts]) : null,
        },
        result: res,
        ...classifyPlayerResult(res, opp),
      });
    }
  }
  const upd = html.match(/Last update\s+([^<,]+?)(?:,|<)/i);
  return { tournament, player, info, games, sourceNote: upd ? `Chess-Results page reports: last update ${upd[1].trim()}` : null };
}

// ---------- Chess-Results player database search (SpielerSuche.aspx) ----------

/** Hidden ASP.NET form state (__VIEWSTATE, __EVENTVALIDATION, …) needed to submit the search form. */
export function parseSearchForm(html) {
  const hidden = {};
  for (const m of String(html).matchAll(/<input\b[^>]*\btype="hidden"[^>]*>/gi)) {
    const name = m[0].match(/\bname="([^"]+)"/i)?.[1];
    const value = m[0].match(/\bvalue="([^"]*)"/i)?.[1] ?? '';
    if (name) hidden[name] = decodeEntities(value);
  }
  if (!hidden.__VIEWSTATE || !hidden.__EVENTVALIDATION) {
    throw new PairingsError('unsupported_format', 'The Chess-Results player search form was not recognised.');
  }
  return hidden;
}

const tnrOf = (cellHtml) => String(cellHtml ?? '').match(/href="[^"]*?(tnr[0-9]+)\.aspx/i)?.[1]?.toLowerCase() ?? null;

/**
 * Result table of a player search: one row per (player entry, tournament).
 * Tournament names are shortened by the source (about 30 characters) and kept as reported.
 */
export function parsePlayerSearch(html) {
  const s = String(html);
  const tm = s.match(/<table\b[^>]*class="[^"]*\bCRs2\b[^"]*"[^>]*>([\s\S]*?)<\/table>/i);
  const foundM = s.match(/With this selection\s+([0-9]+)\s+players? (?:were|was) found/i);
  const found = foundM ? Number(foundM[1]) : null;
  if (!tm) {
    if (found === 0 || /With this selection\s+0\b/i.test(s) || /no players? (?:were|was) found/i.test(s)) return { found: 0, rows: [] };
    if (/Player-Database/i.test(s)) return { found: found ?? 0, rows: [] };
    throw new PairingsError('unsupported_format', 'The Chess-Results player search result was not recognised.');
  }
  const trs = [...tm[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => m[1]);
  const headers = trs.length ? cellsOf(trs[0]).map((h) => h.toLowerCase()) : [];
  const ix = (re) => headers.findIndex((h) => re.test(h));
  const I = {
    name: ix(/^name$/), fide: ix(/^fide-?id$/), club: ix(/^club/), fed: ix(/^fed$/), tour: ix(/^tournament$/),
    end: ix(/^end-?date$/), rk: ix(/^rk\.?$/), rd: ix(/^rd\.?$/), n: ix(/^n$/),
  };
  if (I.name < 0 || I.tour < 0) {
    throw new PairingsError('unsupported_format', 'The Chess-Results player search result was not recognised.');
  }
  const val = (c, i) => (i >= 0 && c[i] !== '' ? c[i] : null);
  const rows = [];
  for (const tr of trs.slice(1)) {
    const raw = rawCellsOf(tr);
    const c = raw.map(text);
    if (c.length <= I.tour) continue;
    const id = tnrOf(raw[I.tour]) ?? tnrOf(raw[I.name]);
    if (!id) continue;
    const end = val(c, I.end);
    rows.push({
      name: c[I.name],
      fideId: /^[1-9][0-9]{3,9}$/.test(val(c, I.fide) ?? '') ? c[I.fide] : null,
      federation: val(c, I.fed),
      club: val(c, I.club),
      tournament: { id, name: c[I.tour] },
      snr: snrOf(raw[I.name]),
      endDate: end && /^[0-9]{4}\/[0-9]{2}\/[0-9]{2}$/.test(end) ? end.replaceAll('/', '-') : end,
      rank: val(c, I.rk),
      rounds: val(c, I.rd),
      players: val(c, I.n),
    });
  }
  return { found: found ?? rows.length, rows };
}

/**
 * Drop punctuation that is not normally part of a name (commas, dots, brackets, digits-as-noise stay out too),
 * keeping letters, digits, apostrophes and hyphens. Removed characters become spaces so "Doe,Jan" stays two
 * words; runs of spaces collapse, and only the ends of the whole name are trimmed.
 */
export function cleanPlayerName(name) {
  return String(name ?? '')
    .replace(/[^\p{L}\p{M}\p{N}'’\-\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s'’-]+|[\s'’-]+$/g, '');
}

/** Normalise a player name for exact comparison (case, accents, punctuation, spacing). */
export function normalizePlayerName(name) {
  return cleanPlayerName(name).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/’/g, "'");
}

/** Search form fields for a player: last name before the first comma, first name after it (Chess-Results' own format). */
export function nameSearchFields(name) {
  const raw = String(name ?? '');
  const i = raw.indexOf(',');
  const last = cleanPlayerName(i < 0 ? raw : raw.slice(0, i));
  const first = i < 0 ? '' : cleanPlayerName(raw.slice(i + 1));
  return { last: last.slice(0, 30), first: first.slice(0, 30) };
}

/**
 * Order-free key: the cleaned words of the name, sorted. "Deven Yogesh Chaudhari" and
 * "Chaudhari, Deven Yogesh" give the same key, so either spelling order matches the other.
 */
export function nameKey(name) {
  return normalizePlayerName(name).split(' ').filter(Boolean).sort().join(' ');
}

/**
 * Searches to run so that every way Chess-Results may have stored one name is found. The source filters
 * on a surname prefix, and an entry typed without a comma has its whole name in the surname field:
 *   "Chaudhari, Deven Yogesh"  (surname | first names)
 *   "Deven Yogesh Chaudhari"   (all words as the surname, first-name order)
 *   "Chaudhari Deven Yogesh"   (all words as the surname, surname first)
 * Duplicates are dropped; at most 3 searches.
 */
export function nameSearchVariants(name) {
  const words = normalizePlayerName(name).length ? cleanPlayerName(name).split(' ') : [];
  if (!words.length) return [];
  const { last, first } = nameSearchFields(name);
  const hasComma = String(name ?? '').indexOf(',') >= 0 && first;
  const lastWords = hasComma ? cleanPlayerName(last).split(' ') : [words.at(-1)];
  const firstWords = hasComma ? cleanPlayerName(first).split(' ') : words.slice(0, -1);
  const out = [];
  const add = (l, f = '') => {
    const v = { last: l.slice(0, 30), first: f.slice(0, 30) };
    if (v.last && !out.some((o) => o.last.toLowerCase() === v.last.toLowerCase() && o.first.toLowerCase() === v.first.toLowerCase())) out.push(v);
  };
  add(lastWords.join(' '), firstWords.join(' '));
  if (words.length > 1) {
    add([...firstWords, ...lastWords].join(' '));
    add([...lastWords, ...firstWords].join(' '));
  }
  return out;
}

/**
 * Keep the rows that belong to this player and turn them into a tournament list, newest first.
 * FIDE ID: exact. Name only: exact normalised name and (when known) same federation.
 */
export function selectPlayerTournaments(rows, player) {
  const byFide = !!player.fideId;
  const want = nameKey(player.name);
  const keep = rows.filter((r) => (byFide
    ? r.fideId === player.fideId
    : nameKey(r.name) === want && (!player.federation || !r.federation || r.federation === player.federation)));
  const seen = new Set();
  const list = [];
  for (const r of keep) {
    if (seen.has(r.tournament.id)) continue;
    seen.add(r.tournament.id);
    list.push({ id: r.tournament.id, name: r.tournament.name, endDate: r.endDate, rank: r.rank, rounds: r.rounds, players: r.players, snr: r.snr, playedAs: r.name });
  }
  list.sort((a, b) => String(b.endDate ?? '').localeCompare(String(a.endDate ?? '')));
  return { matchedBy: byFide ? 'fide' : 'name', tournaments: list };
}

// ---------- tournament details (art=4&turdet=YES) ----------

/** http(s) links only, resolved against the source host; anything else (javascript:, data:…) becomes null. */
export function safeLink(href) {
  try {
    const u = new URL(decodeEntities(String(href ?? '').trim()), 'https://s2.chess-results.com/x.aspx');
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
}

function linksIn(html) {
  const out = [];
  for (const m of String(html).matchAll(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = safeLink(m[1] ?? m[2]);
    const label = text(m[3]);
    if (href && label) out.push({ text: label, href });
  }
  return out;
}

/**
 * @returns {{tournament:{name:string,totalRounds:number|null}, rounds:number[], siblings, announcement:string|null,
 *            info:{label:string,value:string,links:{text:string,href:string}[]}[],
 *            linkGroups:{label:string,items:{text:string,href:string}[]}[], sourceNote:string|null}}
 */
export function parseDetailsPage(html) {
  const name = extractName(html);
  const { rounds, totalRounds } = extractRounds(html);
  if (!name && rounds.length === 0) throw new PairingsError('tournament_not_found', 'Tournament not found on Chess-Results.');
  const tournament = { name: name ?? '', totalRounds };

  const msg = html.match(/<h3\b[^>]*class="CRmsg"[^>]*>([\s\S]*?)<\/h3>/i);
  const announcement = msg
    ? decodeEntities(msg[1].replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '')).replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim() || null
    : null;

  // First two-column table after the title heading: organiser, federation, director, time control, dates…
  const h2 = html.search(/<h2\b[^>]*>(?![^<]*Pairings)/i);
  const scope = h2 >= 0 ? html.slice(h2) : html;
  const infoTable = scope.match(/<table\b[^>]*cellspacing="1"[^>]*>([\s\S]*?)<\/table>/i);
  const info = [];
  for (const m of (infoTable ? infoTable[1] : '').matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const raw = rawCellsOf(m[1]);
    if (raw.length < 2) continue;
    const label = text(raw[0]);
    const value = text(raw[1]);
    if (label && (value || linksIn(raw[1]).length)) info.push({ label, value, links: linksIn(raw[1]) });
  }
  if (!info.length) throw new PairingsError('unsupported_format', 'The tournament details table was not recognised.', { tournament });

  // Rows of the navigation table that carry the organiser's links and uploaded files.
  const linkGroups = [];
  for (const m of scope.matchAll(/<tr\b[^>]*>\s*<td\b[^>]*class="[^"]*CRnowrap[^"]*"[^>]*>([\s\S]*?)<\/td>([\s\S]*?)<\/tr>/gi)) {
    const label = text(m[1]);
    if (!/^(links|download files?|files?)$/i.test(label)) continue;
    const items = linksIn(m[2]);
    if (items.length) linkGroups.push({ label, items });
  }
  const upd = html.match(/Last update\s+([^<,]+?)(?:,|<)/i);
  return {
    tournament, rounds, siblings: extractSiblings(html), announcement, info, linkGroups,
    sourceNote: upd ? `Chess-Results page reports: last update ${upd[1].trim()}` : null,
  };
}

// ---------- tournament database search (TurnierSuche.aspx) ----------

/** Result table of the tournament search: one row per tournament, with its ID taken from the link. */
export function parseTournamentSearch(html) {
  const s = String(html);
  const foundM = s.match(/With this selection\s+([0-9]+)\s+tournaments? (?:were|was) found/i);
  const found = foundM ? Number(foundM[1]) : null;
  const tm = s.match(/<table\b[^>]*class="[^"]*\bCRs2\b[^"]*"[^>]*>([\s\S]*?)<\/table>/i);
  if (!tm) {
    if (found === 0 || /Tournament Database/i.test(s)) return { found: found ?? 0, rows: [] };
    throw new PairingsError('unsupported_format', 'The Chess-Results tournament search result was not recognised.');
  }
  const trs = [...tm[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => m[1]);
  const headers = trs.length ? cellsOf(trs[0]).map((h) => h.toLowerCase()) : [];
  const ix = (re) => headers.findIndex((h) => re.test(h));
  const I = {
    name: ix(/^tournament$/), fed: ix(/^fed$/), from: ix(/^from$/), to: ix(/^to$/), director: ix(/^tournament director$/),
    organizer: ix(/^organizer/), arbiter: ix(/^chief arbiter$/), location: ix(/^location$/), time: ix(/^time control$/),
    state: ix(/^state$/), rounds: ix(/^rd\.?$/), players: ix(/^n$/),
  };
  if (I.name < 0) throw new PairingsError('unsupported_format', 'The Chess-Results tournament search result was not recognised.');
  const val = (c, i) => (i >= 0 && c[i] !== '' ? c[i] : null);
  const date = (v) => (v && /^[0-9]{4}\/[0-9]{2}\/[0-9]{2}$/.test(v) ? v.replaceAll('/', '-') : null);
  const rows = [];
  for (const tr of trs.slice(1)) {
    const raw = rawCellsOf(tr);
    const c = raw.map(text);
    if (c.length <= I.name) continue;
    const id = tnrOf(raw[I.name]);
    if (!id) continue;
    const state = val(c, I.state);
    rows.push({
      id,
      name: c[I.name],
      federation: val(c, I.fed),
      from: date(val(c, I.from)),
      to: date(val(c, I.to)),
      director: val(c, I.director),
      organizer: val(c, I.organizer),
      arbiter: val(c, I.arbiter),
      location: val(c, I.location),
      timeControl: val(c, I.time),
      state: state ? state.split('/')[0].trim() : null, // "Maharashtra / <local script>" -> "Maharashtra"
      rounds: val(c, I.rounds),
      players: val(c, I.players),
    });
  }
  return { found, rows };
}

// ---------- playing schedule (art=14) and statistics (art=13) ----------
/** Every `<h2>` section followed by a table: [{ heading, rows: string[][] }] (cell text, header row first). */
function headedTables(html) {
  const out = [];
  for (const m of html.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>\s*<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
    const rows = [...m[2].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((r) => cellsOf(r[1])).filter((r) => r.some(Boolean));
    out.push({ heading: text(m[1]), rows });
  }
  return out;
}
/** Column lookup by header label, so extra or reordered columns do not break parsing. */
const colOf = (header, re) => header.findIndex((h) => re.test(h.trim()));
const num = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(v) : null);

/** A schedule date cell as ISO yyyy-mm-dd when it holds a date ("2027/01/10", "Sat 10.01.2027"…), else null. */
export function scheduleDate(cell) {
  const s = String(cell ?? '');
  let m = s.match(/(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/(\d{1,2})[./](\d{1,2})[./](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

/**
 * Playing schedule: [{ round, date (ISO or null), dateText, time }]. "unknown" dates become null;
 * other text the organiser typed is kept in dateText.
 */
export function parseSchedulePage(html) {
  const name = extractName(html);
  const sec = headedTables(html).find((t) => t.rows.length && colOf(t.rows[0], /^(round|rd\.?)$/i) >= 0 && colOf(t.rows[0], /^date$/i) >= 0);
  if (!sec) return { tournament: { name: name ?? '' }, schedule: null };
  const [head, ...body] = sec.rows;
  const iR = colOf(head, /^(round|rd\.?)$/i);
  const iD = colOf(head, /^date$/i);
  const iT = colOf(head, /^time$/i);
  const schedule = body.map((r) => {
    const dateText = (r[iD] ?? '').trim();
    const known = dateText && !/^(unknown|-|–|\?)$/i.test(dateText);
    return { round: num(r[iR]), date: known ? scheduleDate(dateText) : null, dateText: known ? dateText : null, time: iT >= 0 && r[iT]?.trim() ? r[iT].trim() : null };
  }).filter((x) => x.round);
  return { tournament: { name: name ?? '' }, schedule };
}

/**
 * Statistics: federations [{ code, name, count }], titles [{ title, count }], games per round
 * { rounds: [{ round, white, draws, black, forfeits, total }], total }, and the player count.
 * Sections the page does not have are null.
 */
export function parseStatisticsPage(html) {
  const name = extractName(html);
  const tables = headedTables(html);
  const find = (re) => tables.find((t) => re.test(t.heading) && t.rows.length);
  const isTotal = (r) => r.some((c) => /^total$/i.test(c.trim()));

  let federations = null; let players = null;
  const fed = find(/federation/i);
  if (fed) {
    const [h, ...b] = fed.rows;
    const iCode = colOf(h, /^fed$/i); const iName = colOf(h, /^federation$/i); const iN = colOf(h, /^count$/i);
    if (iN >= 0) {
      federations = b.filter((r) => !isTotal(r)).map((r) => ({ code: iCode >= 0 ? r[iCode] || null : null, name: iName >= 0 ? r[iName] || null : null, count: num(r[iN]) ?? 0 }));
      const tot = b.find(isTotal);
      players = tot ? num(tot[iN]) : federations.reduce((s, f) => s + f.count, 0);
    }
  }
  let titles = null;
  const tit = find(/title/i);
  if (tit) {
    const [h, ...b] = tit.rows;
    const iT = colOf(h, /^title$/i); const iN = colOf(h, /^count$/i);
    if (iT >= 0 && iN >= 0) titles = b.filter((r) => !isTotal(r)).map((r) => ({ title: r[iT], count: num(r[iN]) ?? 0 })).filter((x) => x.title);
  }
  let games = null;
  const gam = find(/game/i);
  if (gam) {
    const [h, ...b] = gam.rows;
    const ix = { round: colOf(h, /^(round|rd\.?)$/i), white: colOf(h, /white/i), draws: colOf(h, /draw/i), black: colOf(h, /black/i), forfeits: colOf(h, /forfeit/i), total: colOf(h, /^total$/i) };
    if (ix.round >= 0 && ix.white >= 0 && ix.black >= 0) {
      const row = (r) => Object.fromEntries(Object.entries(ix).filter(([k]) => k !== 'round').map(([k, i]) => [k, i >= 0 ? num(r[i]) ?? 0 : null]));
      games = {
        rounds: b.filter((r) => !isTotal(r) && num(r[ix.round])).map((r) => ({ round: num(r[ix.round]), ...row(r) })),
        total: b.find(isTotal) ? row(b.find(isTotal)) : null,
      };
    }
  }
  return { tournament: { name: name ?? '' }, players, federations, titles, games };
}
