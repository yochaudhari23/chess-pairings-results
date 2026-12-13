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
  const col = { wTitle: titleIdx(idx.white), bTitle: titleIdx(idx.black), wRtg: rtgAfter(idx.white), bRtg: rtgAfter(idx.black) };
  if (col.wRtg > idx.black) col.wRtg = -1;
  const boards = [];
  for (const row of rows.slice(1)) {
    const raw = rawCellsOf(row);
    const c = raw.map(text);
    if (c.length < need || !c[idx.board]) continue;
    const white = c[idx.white];
    const black = c[idx.black];
    const result = c[idx.result];
    const side = (nameI, titleI, rtgI) => ({
      snr: snrOf(raw[nameI]),
      title: titleI >= 0 && c[titleI] ? c[titleI] : null,
      rating: rtgI >= 0 ? ratingOrNull(c[rtgI]) : null,
    });
    boards.push({
      board: c[idx.board], white, black, result, ...classifyResult(result, white, black),
      whiteInfo: side(idx.white, col.wTitle, col.wRtg),
      blackInfo: side(idx.black, col.bTitle, col.bRtg),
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
          snr: snrOf(raw[I.name]),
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
