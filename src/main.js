import './style.css';
import { normalizeTournamentId, parseRound, parseTournamentInput, parsePlayerNo } from '../shared/ids.js';
import { buildSourceUrl, buildPlayerUrl, fideProfileUrl, PLAYER_SEARCH_URL } from '../shared/source.js';
import { fetchData, ApiError } from './api.js';

const $ = (id) => document.getElementById(id);
const el = {
  form: $('tournament-form'), input: $('tournament-input'), tErr: $('tournament-error'), example: $('example'),
  view: $('view'), name: $('t-name'), select: $('round-select'), prev: $('prev'), next: $('next'),
  sibWrap: $('sibling-wrap'), sib: $('sibling-select'), tabs: [...document.querySelectorAll('.view-tabs button')],
  refresh: $('refresh'), copy: $('copy'), copyStatus: $('copy-status'), source: $('source-link'),
  results: $('results'), filterWrap: $('filter-wrap'), filter: $('filter'), clearFilter: $('clear-filter'),
  status: $('status'), list: $('board-list'), retrieved: $('retrieved'),
  back: $('back-to-list'), backLabel: $('back-label'), roundNav: $('round-nav'),
};

const EXAMPLE_ID = 'tnr1550738';
const VIEWS = ['pairings', 'ranking'];
let current = { tournament: null, round: 1, view: 'pairings', player: null };
let data = null; // last successful payload for the current view
let rounds = [];
let seq = 0;
let controller = null;
// The player's other tournaments load separately, after the profile itself is shown.
let pt = null; // { key, status: 'loading' | 'ok' | 'error', data, message, expanded }
const PT_PREVIEW = 10;

// ---------- URL state ----------
// ?tournament=tnr1&round=2[&view=ranking][&player=12][&q=player filter]
// `player` opens that player's profile; round/view are kept so "Back" and the tabs return to the list.
function readUrl() {
  const p = new URLSearchParams(location.search);
  const view = p.get('view');
  return {
    rawTournament: p.get('tournament'), rawRound: p.get('round'), rawPlayer: p.get('player'),
    view: VIEWS.includes(view) ? view : 'pairings', q: (p.get('q') ?? '').slice(0, 100),
  };
}
function urlFor(id, round, view, q, player = null) {
  const u = new URL(location.href);
  u.search = '';
  u.hash = '';
  u.searchParams.set('tournament', id);
  u.searchParams.set('round', String(round));
  if (view === 'ranking') u.searchParams.set('view', 'ranking');
  if (player) u.searchParams.set('player', String(player));
  if (q) u.searchParams.set('q', q);
  return u;
}
const filterValue = () => el.filter.value.trim();
function setUrl(id, round, view, mode, player = current.player) {
  const u = urlFor(id, round, view, filterValue(), player);
  if (u.href === location.href || mode === 'none') return;
  history[mode === 'push' ? 'pushState' : 'replaceState']({}, '', u);
}

// ---------- rendering helpers ----------
function node(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v;
    else if (v !== undefined && v !== null) n.setAttribute(k, v);
  }
  n.append(...kids);
  return n;
}
function setStatus(msg, tone = '') {
  el.status.textContent = msg;
  el.status.className = `status ${tone}`.trim();
}
function showTournamentError(msg) {
  el.tErr.textContent = msg;
  el.tErr.hidden = !msg;
  el.input.setAttribute('aria-invalid', msg ? 'true' : 'false');
}
const KIND_LABEL = { played: 'Completed', pending: 'Pending', bye: 'Bye', forfeit: 'Forfeit', other: 'Special result' };
const displayName = (s) => s || '(no player listed)';
const resultText = (b) => (b.kind === 'pending' ? 'Not yet recorded' : b.result || '—');
const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Player name as a link to their profile (when the source links it), with title and rating if available. */
function playerName(name, info, { rating = true } = {}) {
  const label = displayName(name);
  const kids = [];
  if (info?.title) kids.push(node('abbr', { class: 'title', title: 'Title' }, info.title), ' ');
  if (info?.snr && current.tournament) {
    kids.push(node('a', { class: 'player-link', href: urlFor(current.tournament, current.round, current.view, filterValue(), info.snr).href, 'data-snr': info.snr }, label));
  } else {
    kids.push(label);
  }
  if (rating && info?.rating) kids.push(' ', node('span', { class: 'rtg' }, node('span', { class: 'sr' }, 'rating '), info.rating));
  return node('span', { class: 'pname' }, ...kids);
}

function resultBlock(b) {
  const note = b.note && b.kind !== 'pending' ? [node('span', { class: 'note' }, b.note)] : b.kind === 'pending' ? [node('span', { class: 'note' }, b.note)] : [];
  return [node('span', { class: 'score' }, resultText(b)), node('span', { class: `chip k-${b.kind}` }, KIND_LABEL[b.kind] ?? 'Result'), ...note];
}

function renderPairings(q) {
  const boards = q ? data.boards.filter((b) => norm(`${b.white} ${b.black}`).includes(q)) : data.boards;
  const total = data.boards.length;
  setStatus(
    q ? `Showing ${boards.length} of ${total} boards for “${filterValue()}”.` : `Round ${data.round}: ${total} board${total === 1 ? '' : 's'}.`,
    boards.length || !q ? '' : 'warn',
  );
  if (!boards.length) return;

  const cards = node('ul', { class: 'cards pair-cards', 'aria-label': `Round ${data.round} boards` });
  for (const b of boards) {
    cards.append(node('li', { class: 'card' },
      node('div', { class: 'bo' }, `Board ${b.board}`),
      node('dl', {},
        node('dt', {}, 'White'), node('dd', {}, playerName(b.white, b.whiteInfo)),
        node('dt', {}, 'Black'), node('dd', {}, playerName(b.black, b.blackInfo))),
      node('div', { class: 'res' }, ...resultBlock(b))));
  }
  const table = node('table', { class: 'data-table pair-table' },
    node('caption', { class: 'sr' }, `Round ${data.round} pairings and results`),
    node('thead', {}, node('tr', {}, ...['Board', 'White', 'Result', 'Black'].map((h) => node('th', { scope: 'col' }, h)))),
    node('tbody', {}, ...boards.map((b) => node('tr', {},
      node('th', { scope: 'row' }, b.board),
      node('td', {}, playerName(b.white, b.whiteInfo)),
      node('td', { class: 'r' }, ...resultBlock(b)),
      node('td', {}, playerName(b.black, b.blackInfo))))));
  el.list.append(cards, table);
}

// Columns the source fills with only 0/blank (e.g. unused tiebreaks) are hidden to save space.
function visibleColumns(d) {
  return d.columns.map((c, i) => i).filter((i) => {
    const label = d.columns[i].label.toLowerCase();
    if (/^rk\.?$|^name$|^pts\.?$/.test(label)) return true;
    return d.rows.some((r) => r[i] && !/^0([.,]0+)?$/.test(r[i]));
  });
}

function renderRanking(q) {
  const all = data.rows.map((r, i) => Object.assign([...r], { meta: data.meta?.[i] ?? null }));
  const rows = q ? all.filter((r) => norm(r[data.nameCol]).includes(q)) : all;
  const total = data.rows.length;
  setStatus(
    q ? `Showing ${rows.length} of ${total} players for “${filterValue()}”.` : `Ranking after round ${data.round}: ${total} players.`,
    rows.length || !q ? '' : 'warn',
  );
  if (!rows.length) return;
  const cols = visibleColumns(data);
  const label = (i) => data.columns[i].label;
  const isRk = (i) => /^rk\.?$/i.test(label(i));
  const isPts = (i) => /^pts\.?$/i.test(label(i));
  const rkIdx = cols.find(isRk);
  const ptsIdx = cols.find(isPts);
  const extra = cols.filter((i) => i !== rkIdx && i !== ptsIdx && i !== data.nameCol);
  // Chess-Results lists unrated players as 0.
  const cell = (r, i) => (/^rtg$/i.test(label(i)) && /^0?$/.test(r[i]) ? node('span', {}, '—', node('span', { class: 'sr' }, ' unrated')) : r[i] || '—');

  const cards = node('ul', { class: 'cards rank-cards', 'aria-label': `Ranking after round ${data.round}` });
  for (const r of rows) {
    cards.append(node('li', { class: 'card rank-card' },
      node('div', { class: 'head' },
        node('span', { class: 'nm' }, node('span', { class: 'rk' }, rkIdx === undefined ? '' : `#${r[rkIdx]}`), playerName(r[data.nameCol], r.meta, { rating: false })),
        ptsIdx === undefined ? '' : node('span', { class: 'pts' }, node('span', { class: 'sr' }, 'Points '), r[ptsIdx])),
      extra.length ? node('dl', {}, ...extra.flatMap((i) => [node('dt', {}, label(i)), node('dd', {}, cell(r, i))])) : ''));
  }
  const table = node('div', { class: 'rank-table-wrap' }, node('table', { class: 'data-table' },
    node('caption', { class: 'sr' }, `Ranking after round ${data.round}`),
    node('thead', {}, node('tr', {}, ...cols.map((i) => node('th', { scope: 'col', class: i === data.nameCol ? '' : 'n' }, label(i))))),
    node('tbody', {}, ...rows.map((r) => node('tr', {}, ...cols.map((i) => (i === data.nameCol
      ? node('td', {}, playerName(r[i], r.meta, { rating: false }))
      : node(isRk(i) ? 'th' : 'td', isRk(i) ? { scope: 'row', class: 'n' } : { class: 'n' }, cell(r, i)))))))));
  el.list.append(cards, table);
}

const PLAYER_KIND = { pending: 'Pending', bye: 'Bye', forfeit: 'Forfeit', other: 'Special result' };
const OUTCOME = { win: 'Win', loss: 'Loss', draw: 'Draw' };
const COLOUR = { white: 'White', black: 'Black' };
// Rating-type rows the source fills with 0 when there is no rating.
const ZERO_MEANS_NONE = /rating|ident|fide/i;

function colourMark(c) {
  if (!c) return node('span', { class: 'colour none' }, '—');
  return node('span', { class: `colour ${c}` }, node('span', { class: 'swatch', 'aria-hidden': 'true' }), COLOUR[c]);
}
function gameResult(g) {
  const chip = g.kind === 'played' ? OUTCOME[g.outcome] : g.kind === 'forfeit' && g.outcome ? `${OUTCOME[g.outcome]} (forfeit)` : PLAYER_KIND[g.kind] ?? 'Result';
  const tone = g.kind === 'pending' ? 'k-pending' : g.outcome === 'win' ? 'k-played' : 'k-other';
  return [node('span', { class: 'score' }, g.kind === 'pending' ? 'Not yet played' : g.result || '—'), node('span', { class: `chip ${tone}` }, chip)];
}

function renderPlayer() {
  const { player, info, games } = data;
  setStatus(`${games.length} round${games.length === 1 ? '' : 's'} in this tournament.`);
  const facts = info.filter((x) => !/^(name|title)$/i.test(x.label) && x.value !== '' && !(ZERO_MEANS_NONE.test(x.label) && /^0$/.test(x.value)));
  const fide = fideProfileUrl(player.fideId);

  const profile = node('section', { class: 'card profile', 'aria-labelledby': 'player-name' },
    node('h3', { id: 'player-name' }, player.title ? node('abbr', { class: 'title', title: 'Title' }, player.title) : '', player.title ? ' ' : '', player.name),
    node('dl', { class: 'facts' }, ...facts.flatMap((x) => [node('dt', {}, x.label), node('dd', {}, x.value)])));

  const label = (g) => `Round ${g.round}`;
  const oppName = (g) => playerName(g.opponent.name, g.opponent);
  const cards = node('ul', { class: 'cards pair-cards', 'aria-label': 'Results by round' }, ...games.map((g) => node('li', { class: 'card' },
    node('div', { class: 'bo' }, label(g), g.board ? ` · Board ${g.board}` : ''),
    node('dl', {},
      node('dt', {}, 'Opponent'), node('dd', {}, oppName(g)),
      node('dt', {}, 'Colour'), node('dd', {}, colourMark(g.colour)),
      ...(g.opponent.points ? [node('dt', {}, 'Opp. pts'), node('dd', {}, g.opponent.points)] : [])),
    node('div', { class: 'res' }, ...gameResult(g)))));
  const table = node('table', { class: 'data-table pair-table' },
    node('caption', { class: 'sr' }, 'Results by round'),
    node('thead', {}, node('tr', {}, ...['Rd.', 'Board', 'Colour', 'Opponent', 'Opp. pts', 'Result'].map((h) => node('th', { scope: 'col' }, h)))),
    node('tbody', {}, ...games.map((g) => node('tr', {},
      node('th', { scope: 'row' }, String(g.round)),
      node('td', {}, g.board ?? '—'),
      node('td', {}, colourMark(g.colour)),
      node('td', {}, oppName(g)),
      node('td', { class: 'n' }, g.opponent.points ?? '—'),
      node('td', { class: 'r' }, ...gameResult(g))))));

  const links = node('section', { class: 'card links', 'aria-labelledby': 'other-t' },
    node('h3', { id: 'other-t' }, 'Other tournaments'),
    node('div', { id: 'pt-body' }),
    node('h4', {}, 'More about this player'),
    node('ul', {},
      ...(fide ? [node('li', {}, node('a', { href: fide, target: '_blank', rel: 'noopener noreferrer' }, 'FIDE profile', node('span', { class: 'sr' }, ' (opens in a new tab)')),
        node('span', { class: 'note' }, ` — FIDE ID ${player.fideId}; lists FIDE-rated events`))] : []),
      node('li', {}, node('a', { href: PLAYER_SEARCH_URL, target: '_blank', rel: 'noopener noreferrer' }, 'Search Chess-Results players', node('span', { class: 'sr' }, ' (opens in a new tab)')),
        node('span', { class: 'note' }, ` — search for “${player.name}”${player.fideId ? ` or FIDE ID ${player.fideId}` : ''}`))),
    fide ? '' : node('p', { class: 'note' }, 'This player has no FIDE ID on Chess-Results, so there is no FIDE profile to link.'));

  el.list.append(profile, node('h3', { class: 'section-title' }, 'Results by round'), cards, table, links);
  renderPlayerTournaments();
}

const fmtDate = (d) => {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(d ?? '')) return d ?? '';
  return new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
};
const sameName = (a, b) => norm(String(a ?? '')).replace(/[\s,]+$/, '').replace(/\s+/g, ' ') === norm(String(b ?? '')).replace(/[\s,]+$/, '').replace(/\s+/g, ' ');

/** Fill the "Other tournaments" list from the current `pt` state. */
function renderPlayerTournaments() {
  const box = document.getElementById('pt-body');
  if (!box || !data?.player) return;
  if (!pt || pt.status === 'loading') {
    box.replaceChildren(node('p', { class: 'note', role: 'status' }, 'Looking up this player’s tournaments in the Chess-Results player database…'));
    return;
  }
  if (pt.status === 'error') {
    box.replaceChildren(node('p', { class: 'status err', role: 'status' }, `Couldn’t load the tournament list. ${pt.message}`),
      node('button', { type: 'button', class: 'secondary', id: 'pt-retry' }, 'Try again'));
    return;
  }
  const d = pt.data;
  const list = d.tournaments;
  const how = d.matchedBy === 'fide'
    ? node('p', { class: 'note' }, `${list.length} tournament${list.length === 1 ? '' : 's'} found by FIDE ID ${d.player.fideId} in the Chess-Results player database, newest first. Chess-Results shortens tournament names in this list.`)
    : node('p', { class: 'note' }, `${list.length} tournament${list.length === 1 ? '' : 's'} found by the exact name “${d.player.name}”${d.player.federation ? ` (${d.player.federation})` : ''}, newest first. This player has no FIDE ID, so the list can include a different player with the same name and misses tournaments where the name was spelled differently. Chess-Results shortens tournament names in this list.`);
  const kids = [how];
  if (d.truncated) kids.push(node('p', { class: 'status warn' }, 'Chess-Results returned its maximum number of rows, so older tournaments may be missing. Use the player search below to see more.'));
  if (!list.length) {
    kids.push(node('p', {}, 'No tournaments found.'));
    box.replaceChildren(...kids);
    return;
  }
  const shown = pt.expanded ? list : list.slice(0, PT_PREVIEW);
  const q = filterValue();
  kids.push(node('ol', { class: 't-list', 'aria-label': 'Tournaments' }, ...shown.map((t) => {
    const here = t.id === current.tournament;
    const meta = [
      t.endDate ? `Ended ${fmtDate(t.endDate)}` : null,
      t.rank ? `Rank ${t.rank}${t.players ? ` of ${t.players}` : ''}` : null,
      t.rounds ? `${t.rounds} rounds` : null,
    ].filter(Boolean).join(' · ');
    return node('li', {},
      node('div', { class: 't-name' },
        node('a', { href: urlFor(t.id, 1, 'pairings', q, t.snr).href, 'data-internal': '' }, t.name || t.id),
        here ? node('span', { class: 'chip k-bye' }, 'This tournament') : ''),
      node('div', { class: 'note' }, meta),
      sameName(t.playedAs, data.player.name) ? '' : node('div', { class: 'note' }, `Listed as ${String(t.playedAs).replace(/,\s*$/, '')}`));
  })));
  if (list.length > PT_PREVIEW) {
    kids.push(node('button', { type: 'button', class: 'secondary', id: 'pt-more', 'aria-expanded': String(!!pt.expanded) },
      pt.expanded ? 'Show fewer' : `Show all ${list.length}`));
  }
  box.replaceChildren(...kids);
}

async function loadPlayerTournaments(id, snr) {
  const key = `${id}:${snr}`;
  if (pt?.key === key && pt.status === 'ok') { renderPlayerTournaments(); return; }
  pt = { key, status: 'loading' };
  renderPlayerTournaments();
  try {
    const d = await fetchData('player-tournaments', id, snr);
    if (pt?.key !== key) return;
    pt = { key, status: 'ok', data: d, expanded: false };
  } catch (e) {
    if (pt?.key !== key) return;
    pt = { key, status: 'error', message: e?.message || 'Please try again later.' };
  }
  if (current.tournament === id && current.player === snr) renderPlayerTournaments();
}

function renderBoards() {
  el.list.replaceChildren();
  el.clearFilter.hidden = !filterValue();
  if (!data) return;
  if (current.player) return renderPlayer();
  const q = norm(filterValue());
  (current.view === 'ranking' ? renderRanking : renderPairings)(q);
}

function fillRounds(list, selected, missing) {
  rounds = list;
  el.select.replaceChildren(...list.map((r) => node('option', { value: r }, `Round ${r}`)));
  if (missing && !list.includes(missing)) {
    el.select.prepend(node('option', { value: '', disabled: '', selected: '' }, `Round ${missing} (not available)`));
  } else {
    el.select.value = String(selected);
  }
  const idx = list.indexOf(selected);
  el.prev.disabled = idx <= 0 && !(missing && list.length && missing > Math.min(...list));
  el.next.disabled = !list.length || (idx >= 0 ? idx >= list.length - 1 : !(missing && missing < Math.max(...list)));
}

function fillSiblings(list, currentId) {
  const sibs = (list ?? []).filter((x) => x.id);
  el.sibWrap.hidden = sibs.length < 2;
  el.sib.replaceChildren(...sibs.map((x) => node('option', { value: x.id }, x.label)));
  if (sibs.some((x) => x.id === currentId)) el.sib.value = currentId;
}

function updateChrome(id, round, view, player) {
  el.view.hidden = false;
  el.source.href = player ? buildPlayerUrl(id, player) : buildSourceUrl(id, round, view);
  el.copyStatus.textContent = '';
  for (const t of el.tabs) t.setAttribute('aria-pressed', String(!player && t.dataset.view === view));
  // On a profile the round and tournament pickers don't apply; offer a way back instead.
  el.roundNav.hidden = !!player;
  el.back.hidden = !player;
  el.backLabel.textContent = `Back to ${view === 'ranking' ? 'ranking after' : 'round'} ${round}`;
  if (player) el.sibWrap.hidden = true;
}

const MESSAGES = {
  tournament_not_found: ['err', 'Tournament not found. Check the ID or link and try again.'],
  not_published: ['warn', null],
  unsupported_format: ['warn', null],
  upstream_timeout: ['err', 'Chess-Results took too long to respond. Please try again in a moment.'],
  player_not_found: ['err', 'Player not found in this tournament.'],
};
const NOT_AVAILABLE = ['not_published', 'round_not_found'];

// ---------- load ----------
async function load(id, round, view, { url = 'push', focus = false, fallbackRound = null, player = null } = {}) {
  current = { tournament: id, round, view, player };
  setUrl(id, round, view, url, player);
  document.title = player ? `Player ${player} · ${id} · Chess Pairings & Results` : `${view === 'ranking' ? 'Ranking' : 'Round'} ${round} · ${id} · Chess Pairings & Results`;
  el.input.value = id;
  showTournamentError('');
  updateChrome(id, round, view, player);
  const mine = ++seq;
  controller?.abort();
  controller = new AbortController();
  el.list.replaceChildren();
  el.retrieved.textContent = '';
  el.filterWrap.hidden = true;
  el.refresh.disabled = true;
  setStatus(player ? 'Loading player…' : view === 'ranking' ? 'Loading ranking…' : 'Loading pairings…');

  try {
    const d = await fetchData(player ? 'player' : view, id, player ?? round, controller.signal);
    if (mine !== seq) return;
    data = d;
    el.name.textContent = d.tournament.name || id;
    if (player) {
      document.title = `${d.player.name} · ${d.tournament.name || id} · Chess Pairings & Results`;
      renderBoards();
      loadPlayerTournaments(id, player);
      el.retrieved.textContent = `Data retrieved from Chess-Results at ${new Date(d.retrievedAt).toLocaleString()}. This is when this site fetched it, not when results were published.${d.sourceNote ? ` ${d.sourceNote}.` : ''}`;
      return;
    }
    document.title = `${d.tournament.name || id} · ${view === 'ranking' ? 'Ranking after' : 'Round'} ${round} · Chess Pairings & Results`;
    fillRounds(d.rounds, round);
    fillSiblings(d.siblings, id);
    el.filterWrap.hidden = false;
    renderBoards();
    el.retrieved.textContent = `Data retrieved from Chess-Results at ${new Date(d.retrievedAt).toLocaleString()}. This is when this site fetched it, not when results were published.${d.sourceNote ? ` ${d.sourceNote}.` : ''}`;
  } catch (e) {
    if (e?.name === 'AbortError' || mine !== seq) return;
    const code = e instanceof ApiError ? e.code : 'upstream_error';
    if (fallbackRound && fallbackRound !== round && NOT_AVAILABLE.includes(code)) {
      return load(id, fallbackRound, view, { url: 'replace', focus, fallbackRound: null });
    }
    data = null;
    const t = e.data?.tournament;
    el.name.textContent = t?.name || id;
    if (e.data?.siblings && !player) fillSiblings(e.data.siblings, id);
    if (player) { /* round controls are hidden on a profile */ } else if (t && e.data.rounds) fillRounds(e.data.rounds, round, round);
    else { rounds = []; el.select.replaceChildren(node('option', { value: '' }, `Round ${round}`)); el.prev.disabled = el.next.disabled = true; }
    const [tone, fixed] = MESSAGES[code] ?? ['err', null];
    let msg = fixed ?? e.message;
    if (code === 'not_published' && e.data?.rounds?.length) msg += ` Available rounds: ${e.data.rounds.join(', ')}.`;
    if (code === 'unsupported_format') msg = `Unsupported tournament format. ${msg}`;
    if (code === 'tournament_not_found') { el.view.hidden = true; showTournamentError(msg); setStatus(''); }
    else setStatus(msg, tone);
  } finally {
    if (mine === seq) el.refresh.disabled = false;
    if (focus && mine === seq) el.results.focus({ preventScroll: false });
  }
}

// ---------- startup / routing ----------
function route(urlMode) {
  const { rawTournament, rawRound, rawPlayer, view, q } = readUrl();
  el.filter.value = q;
  el.clearFilter.hidden = !q;
  if (rawTournament === null) {
    seq++; controller?.abort(); data = null;
    el.view.hidden = true; el.filterWrap.hidden = true; el.list.replaceChildren();
    el.retrieved.textContent = ''; setStatus('');
    el.input.value = ''; showTournamentError('');
    document.title = 'Chess Pairings & Results';
    return;
  }
  const id = normalizeTournamentId(rawTournament);
  if (!id) {
    el.view.hidden = true; el.list.replaceChildren(); setStatus('');
    el.input.value = rawTournament;
    showTournamentError('Invalid tournament. Use an ID like tnr1550738 or a chess-results.com link.');
    return;
  }
  const round = rawRound === null || rawRound === '' ? 1 : parseRound(rawRound);
  if (!round) {
    el.view.hidden = false; el.name.textContent = id; el.list.replaceChildren(); el.filterWrap.hidden = true;
    el.input.value = id; showTournamentError('');
    el.source.href = buildSourceUrl(id, 1, view);
    for (const t of el.tabs) t.setAttribute('aria-pressed', String(t.dataset.view === view));
    fillRounds([], 1);
    setStatus(`Invalid round “${rawRound}”. Round must be a positive whole number.`, 'err');
    return;
  }
  let player = null;
  if (rawPlayer !== null) {
    player = parsePlayerNo(rawPlayer);
    if (!player) {
      el.view.hidden = false; el.name.textContent = id; el.list.replaceChildren(); el.filterWrap.hidden = true;
      el.input.value = id; showTournamentError('');
      setStatus(`Invalid player “${rawPlayer}”. Player must be a positive whole number.`, 'err');
      return;
    }
  }
  load(id, round, view, { url: rawRound === null ? 'replace' : urlMode, player });
}

// The player filter is deliberately NOT cleared when tournament, round or page changes.
el.form.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const parsed = parseTournamentInput(el.input.value);
  if (!parsed) {
    showTournamentError('Invalid input. Enter an ID like tnr1550738 or paste a chess-results.com tournament link.');
    el.input.focus();
    return;
  }
  load(parsed.id, parsed.round ?? 1, current.view, { url: 'push', focus: true });
});
el.example.addEventListener('click', () => {
  el.input.value = EXAMPLE_ID;
  load(EXAMPLE_ID, 1, current.view, { url: 'push', focus: true });
});
el.select.addEventListener('change', () => {
  const r = parseRound(el.select.value);
  if (r && current.tournament) load(current.tournament, r, current.view, { url: 'push' });
});
el.sib.addEventListener('change', () => {
  const id = normalizeTournamentId(el.sib.value);
  // Same round if the other tournament has it, otherwise fall back to round 1.
  if (id && id !== current.tournament) load(id, current.round, current.view, { url: 'push', fallbackRound: 1 });
});
for (const t of el.tabs) {
  t.addEventListener('click', () => {
    if (current.tournament && (current.player || t.dataset.view !== current.view)) load(current.tournament, current.round, t.dataset.view, { url: 'push' });
  });
}
el.back.addEventListener('click', () => {
  if (current.tournament) load(current.tournament, current.round, current.view, { url: 'push', focus: true });
});
// Player links are real links (open in new tab works); a plain click navigates in place.
el.list.addEventListener('click', (ev) => {
  if (ev.target.closest('#pt-more')) { pt.expanded = !pt.expanded; renderPlayerTournaments(); return; }
  if (ev.target.closest('#pt-retry')) { pt = null; loadPlayerTournaments(current.tournament, current.player); return; }
  const internal = ev.target.closest('a[data-internal]');
  if (internal && ev.button === 0 && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
    ev.preventDefault();
    history.pushState({}, '', internal.href);
    route('none');
    window.scrollTo({ top: 0 });
    return;
  }
  const a = ev.target.closest('a[data-snr]');
  if (!a || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
  const snr = parsePlayerNo(a.dataset.snr);
  if (!snr || !current.tournament) return;
  ev.preventDefault();
  load(current.tournament, current.round, current.view, { url: 'push', focus: true, player: snr });
  window.scrollTo({ top: 0 });
});
const step = (d) => {
  const next = d < 0 ? [...rounds].reverse().find((r) => r < current.round) : rounds.find((r) => r > current.round);
  if (next && current.tournament) load(current.tournament, next, current.view, { url: 'push' });
};
el.prev.addEventListener('click', () => step(-1));
el.next.addEventListener('click', () => step(1));
el.refresh.addEventListener('click', () => current.tournament && load(current.tournament, current.round, current.view, { url: 'none', player: current.player }));
el.filter.addEventListener('input', () => {
  renderBoards();
  if (current.tournament) setUrl(current.tournament, current.round, current.view, 'replace');
});
el.clearFilter.addEventListener('click', () => {
  el.filter.value = '';
  renderBoards();
  if (current.tournament) setUrl(current.tournament, current.round, current.view, 'replace');
  el.filter.focus();
});
el.copy.addEventListener('click', async () => {
  if (!current.tournament) return;
  const link = urlFor(current.tournament, current.round, current.view, filterValue(), current.player).href;
  try {
    await navigator.clipboard.writeText(link);
    el.copyStatus.textContent = 'Link copied.';
  } catch {
    el.copyStatus.textContent = 'Copy failed. Link: ';
    el.copyStatus.append(node('a', { href: link }, link));
  }
});
window.addEventListener('popstate', () => route('none'));
route('replace');
