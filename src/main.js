import { tournamentFilterBar, FILTER_MIN } from './tfilter-ui.js';
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import './style.css';
import { normalizeTournamentId, parseRound, parseTournamentInput, parsePlayerNo, parseComparePair } from '../shared/ids.js';
import { buildSourceUrl, buildPlayerUrl, buildDetailsUrl, fideProfileUrl } from '../shared/source.js';
import { recordFromGames, meetingsIn, headToHead, formatScore, eloExpected, sharedTournaments, sourceNumber, ratingNumber, outcomeCode, scoreByRatingBand } from '../shared/compare.js';
import { fetchData, searchTournaments, ApiError, markDetailsShown } from './api.js';
import { node, icon, applyWidths } from './dom.js';
import { initPlayers, showPlayers, hidePlayers, isPlayersUrl, searchHref, careerHref, vsHref, playerKey, careerParts, startCompare } from './players.js';
import { SEARCH_DEFAULTS, validateSearch } from '../shared/search.js';
import { validatePlayerQuery, winStats } from '../shared/players.js';
import { getMe, isMe, onMeChange } from './me.js';
import { initHome, showHome, hideHome } from './home.js';
import { chessAvatar, setAvatarPiece } from './avatars.js';
import { timeControlInfo, averagesInfo } from '../shared/tinfo.js';

const $ = (id) => document.getElementById(id);
const el = {
  form: $('tournament-form'), input: $('tournament-input'), tErr: $('tournament-error'),
  view: $('view'), name: $('t-name'), select: $('round-select'), prev: $('prev'), next: $('next'),
  sibWrap: $('sibling-wrap'), sib: $('sibling-select'), tabs: [...document.querySelectorAll('.view-tabs button[data-view]')],
  refresh: $('refresh'), copy: $('copy'), copyStatus: $('copy-status'), source: $('source-link'),
  results: $('results'), filterWrap: $('filter-wrap'), filter: $('filter'), clearFilter: $('clear-filter'), meFilter: $('me-filter'), myCareer: $('my-career'),
  status: $('status'), list: $('board-list'), retrieved: $('retrieved'),
  fab: $('tab-fab'), change: $('change-tournament'), back: $('back-to-list'), backLabel: $('back-label'), roundNav: $('round-nav'),
  pills: $('round-pills'), tStatus: $('t-status'), tMeta: $('t-meta'),
};

// After a tournament has loaded the ID form folds away behind one "Load another tournament" button.
let formOpen = false;
$('finder-close').addEventListener('click', () => { formOpen = false; syncForm(); el.change.focus(); });
let playersMode = false;
const homeEl = $('home');
// With no tournament open, home shows your tournaments (or asks who you are); the finder opens only on request.
function syncForm() {
  if (playersMode) {
    $('tabbar').hidden = true; el.form.hidden = true; el.change.hidden = false; $('finder-close').hidden = true;
    if (!homeEl.hidden) hideHome();
    return;
  }
  const loaded = !el.view.hidden;
  const home = !loaded && !formOpen;
  $('tabbar').hidden = !loaded;
  el.form.hidden = !formOpen;
  el.change.hidden = formOpen;
  $('finder-close').hidden = false;
  if (home && homeEl.hidden) showHome();
  else if (!home && !homeEl.hidden) hideHome();
  // The finder lists nearby tournaments as soon as it is shown (once per visit).
  if (!el.form.hidden) queueMicrotask(autoSearch);
}
new MutationObserver(syncForm).observe(el.view, { attributes: true, attributeFilter: ['hidden'] });

// Long tournament names are cut to two lines on phones; a button shows the rest.
const nameMore = $('t-more');
function syncNameClamp() {
  el.name.classList.remove('open');
  nameMore.setAttribute('aria-expanded', 'false');
  nameMore.textContent = 'Show full name';
  requestAnimationFrame(() => { nameMore.hidden = el.name.scrollHeight <= el.name.clientHeight + 2; });
}
new MutationObserver(syncNameClamp).observe(el.name, { childList: true, characterData: true, subtree: true });
nameMore.addEventListener('click', () => {
  const open = el.name.classList.toggle('open');
  nameMore.setAttribute('aria-expanded', String(open));
  nameMore.textContent = open ? 'Show less' : 'Show full name';
});
function openFinder() {
  if (playersMode) { history.pushState({}, '', location.pathname); route('none'); }
  formOpen = true; syncForm(); el.form.scrollIntoView({ block: 'start' }); el.input.focus(); el.input.select(); }
el.change.addEventListener('click', openFinder);

// ---------- pinned bars sit under the sticky header: publish both heights for CSS ----------
{
  const rootStyle = document.documentElement.style;
  const watch = (elm, prop, dim = 'height') => {
    if (!elm) return;
    const set = () => { const v = elm.getBoundingClientRect()[dim]; if (v || dim === 'height') rootStyle.setProperty(prop, `${Math.round(v)}px`); };
    set();
    if ('ResizeObserver' in window) new ResizeObserver(set).observe(elm);
  };
  watch(document.querySelector('header.site'), '--hdr-h');
  watch($('pinbar'), '--pin-h');
  watch($('back-to-list'), '--back-w', 'width');
  // A list filter pinned at the header line on a page with Back (a player's page) shares its row with Back.
  let queued = false;
  // Also: once any pinned bar reaches the header line, the two join and turn opaque (html.pin-joined);
  // until then the header alone stays frosted.
  const atLine = (elm, hdr) => elm.offsetParent !== null && elm.getBoundingClientRect().height > 24 && Math.abs(elm.getBoundingClientRect().top - hdr) < 2;
  const markStuck = () => {
    queued = false;
    const back = $('back-to-list');
    const hdr = parseFloat(rootStyle.getPropertyValue('--hdr-h')) || 0;
    // The Back row alone stays frosted; it turns opaque with the header only once a list filter joins it.
    let joined = back.hidden && atLine($('pinbar'), hdr);
    for (const bar of document.querySelectorAll('.tf-bar')) {
      const here = atLine(bar, hdr);
      joined ||= here;
      if (bar.closest('#results')) bar.classList.toggle('stuck', !back.hidden && here);
    }
    document.documentElement.classList.toggle('pin-joined', joined);
  };
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(markStuck); } };
  addEventListener('scroll', queue, { passive: true });
  addEventListener('resize', queue);
  // Pages change without scrolling (new round, new tab): look again when the page's content changes.
  new MutationObserver(queue).observe(document.querySelector('main'), { childList: true, subtree: true });
}

// ---------- theme: Cool (white), Linen (warm white), AMOLED (graphite), Material (slate grey), Warm (walnut) ----------
const THEMES = {
  light: { label: 'Cool', bar: '#F3F4F8', mode: 'light' },
  linen: { label: 'Linen', bar: '#F5F1EA', mode: 'light' },
  dark: { label: 'AMOLED', bar: '#000000', mode: 'dark' },
  material: { label: 'Material', bar: '#1A1E24', mode: 'dark' },
  warm: { label: 'Warm', bar: '#15120E', mode: 'dark' },
};
const themeBtn = $('theme-toggle');
const themeMenu = $('theme-menu');
const themeOpts = [...themeMenu.querySelectorAll('[data-theme-opt]')];
function applyTheme(t, save) {
  if (!THEMES[t]) t = 'dark';
  const root = document.documentElement;
  root.setAttribute('data-palette', t);
  root.setAttribute('data-theme', THEMES[t].mode);
  themeBtn.setAttribute('aria-label', `Theme: ${THEMES[t].label}`);
  themeBtn.title = themeBtn.getAttribute('aria-label');
  for (const o of themeOpts) o.setAttribute('aria-checked', String(o.dataset.themeOpt === t));
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEMES[t].bar);
  // Tab and home-screen icons: the knight on this theme's colours
  $('tab-icon')?.setAttribute('href', `${import.meta.env.BASE_URL}icons/fav-${t}.png`);
  $('touch-icon')?.setAttribute('href', `${import.meta.env.BASE_URL}icons/touch-${t}.png`);
  if (save) { try { localStorage.setItem('theme', t); } catch { /* storage unavailable */ } }
}
// The saved choice wins; theme.js may be an older cached copy that only knew light and dark.
function initialTheme() {
  let t = null;
  try { t = localStorage.getItem('theme'); } catch { /* storage unavailable */ }
  if (THEMES[t]) return t;
  const p = document.documentElement.getAttribute('data-palette');
  if (THEMES[p]) return p;
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
applyTheme(initialTheme(), false);
function openThemeMenu(focusFirst) {
  themeMenu.hidden = false;
  themeBtn.setAttribute('aria-expanded', 'true');
  const cur = themeOpts.find((o) => o.getAttribute('aria-checked') === 'true') || themeOpts[0];
  if (focusFirst) cur.focus();
}
function closeThemeMenu(refocus) {
  if (themeMenu.hidden) return;
  themeMenu.hidden = true;
  themeBtn.setAttribute('aria-expanded', 'false');
  if (refocus) themeBtn.focus();
}
themeBtn.addEventListener('click', () => (themeMenu.hidden ? openThemeMenu(true) : closeThemeMenu(false)));
themeBtn.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); openThemeMenu(true); } });
themeMenu.addEventListener('click', (e) => {
  const o = e.target.closest('[data-theme-opt]');
  if (!o) return;
  applyTheme(o.dataset.themeOpt, true);
  closeThemeMenu(true);
});
themeMenu.addEventListener('keydown', (e) => {
  const i = themeOpts.indexOf(document.activeElement);
  const go = (n) => { e.preventDefault(); themeOpts[(n + themeOpts.length) % themeOpts.length].focus(); };
  if (e.key === 'ArrowDown') go(i + 1);
  else if (e.key === 'ArrowUp') go(i - 1);
  else if (e.key === 'Home') go(0);
  else if (e.key === 'End') go(themeOpts.length - 1);
  else if (e.key === 'Escape') { e.preventDefault(); closeThemeMenu(true); }
  else if (e.key === 'Tab') closeThemeMenu(false);
});
document.addEventListener('pointerdown', (e) => { if (!themeMenu.hidden && !e.target.closest('.theme-wrap')) closeThemeMenu(false); });

const VIEWS = ['pairings', 'ranking', 'players', 'details'];
// The players list is read from the ranking page (it lists every player with number, rating and federation).
const apiView = (view) => (view === 'players' ? 'ranking' : view);
let current = { tournament: null, round: 1, view: 'pairings', player: null, compare: null };
let data = null; // last successful payload for the current view
let rounds = [];
let seq = 0;
let controller = null;
// The player's other tournaments load separately, after the profile itself is shown.
let pt = null; // { key, status: 'loading' | 'ok' | 'error', data, message, expanded }
let ts = null; // Info page: { id, status: 'loading' | 'ok' | 'error', data, message } from /api/tournament-stats
// Head-to-head: earlier games are looked for in shared tournaments, a few at a time.
let ch = null; // { key, status: 'loading' | 'ok' | 'error', ctrl, la, lb, shared, results: Map, running, message }
const CH_BATCH = 10;
const CH_PARALLEL = 3;

// ---------- URL state ----------
// ?tournament=tnr1&round=2[&view=ranking][&player=12 | &compare=24-1][&q=player filter]
// `player` opens that player's profile and `compare` two players side by side;
// round/view are kept so "Back" and the tabs return to the list.
function readUrl() {
  const p = new URLSearchParams(location.search);
  const view = p.get('view');
  return {
    rawTournament: p.get('tournament'), rawRound: p.get('round'), rawPlayer: p.get('player'), rawCompare: p.get('compare'),
    view: VIEWS.includes(view) ? view : 'pairings', q: (p.get('q') ?? '').slice(0, 100),
  };
}
function urlFor(id, round, view, q, { player = null, compare = null } = {}) {
  const u = new URL(location.href);
  u.search = '';
  u.hash = '';
  u.searchParams.set('tournament', id);
  u.searchParams.set('round', String(round));
  if (view !== 'pairings') u.searchParams.set('view', view);
  if (compare) u.searchParams.set('compare', `${compare.a}-${compare.b}`);
  else if (player) u.searchParams.set('player', String(player));
  if (q) u.searchParams.set('q', q);
  return u;
}
const filterValue = () => el.filter.value.trim();
const compareKey = (id, c) => (id && c ? `${id}:${c.a}-${c.b}` : null);
function setUrl(id, round, view, mode, extra = { player: current.player, compare: current.compare }) {
  const u = urlFor(id, round, view, filterValue(), extra);
  if (u.href === location.href || mode === 'none') return;
  history[mode === 'push' ? 'pushState' : 'replaceState']({}, '', u);
}

// ---------- rendering helpers ----------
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
// Chess-Results sometimes leaves a trailing comma when a player has no first name; drop it for display only.
/** Show a half point as ½ ("5,5" or "5.5" → "5½"); any other text is shown as published. */
const showPts = (p) => { const t = String(p ?? '').trim(); return /^\d+[.,]5$/.test(t) ? formatScore(sourceNumber(t)) : t; };
const displayName = (s) => (s || '').replace(/[\s,]+$/, '') || '(no player listed)';
const resultText = (b) => (b.kind === 'pending' ? 'Not yet recorded' : b.result || '—');
const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Player name as a link to their profile (when the source links it), with title and rating if available. */
function playerName(name, info, { rating = true, points = false } = {}) {
  const label = displayName(name);
  const kids = [];
  if (info?.title) kids.push(node('abbr', { class: 'title', title: 'Title' }, info.title), ' ');
  if (info?.snr && current.tournament) {
    kids.push(node('a', { class: 'player-link', href: urlFor(current.tournament, current.round, current.view, filterValue(), { player: info.snr }).href, 'data-snr': info.snr }, label));
  } else {
    kids.push(label);
  }
  // Rating and points stay together on one line (they wrap as a unit, never one under the other).
  const meta = [];
  if (rating && info?.rating) meta.push(node('span', { class: 'rtg' }, node('span', { class: 'sr' }, 'rating '), info.rating));
  if (points && info?.points != null) meta.push(node('span', { class: 'pts-tag' }, node('span', { class: 'sr' }, 'points before this round '), `${showPts(info.points)} ${info.points === '1' ? 'pt' : 'pts'}`));
  if (isMe({ name, federation: info?.federation, fideId: info?.fideId })) kids.push(' ', careerParts.youTag());
  const nm = node('span', { class: 'pn', title: label }, ...kids);
  return node('span', { class: 'pname' }, nm, ...(meta.length ? [' ', node('span', { class: 'meta' }, ...meta)] : []));
}

function resultBlock(b) {
  const note = b.note && b.kind !== 'pending' ? [node('span', { class: 'note' }, b.note)] : b.kind === 'pending' ? [node('span', { class: 'note' }, b.note)] : [];
  return [node('span', { class: 'score' }, resultText(b)), node('span', { class: `chip k-${b.kind}` }, KIND_LABEL[b.kind] ?? 'Result'), ...note];
}


/** "Compare" link for a board where both sides are players with a profile (not byes). */
function compareLink(b) {
  const a = b.whiteInfo?.snr;
  const c = b.blackInfo?.snr;
  if (!a || !c || a === c) return '';
  const pair = { a, b: c };
  return node('a', { class: 'secondary cmp-link', title: 'Compare these players', href: urlFor(current.tournament, current.round, current.view, filterValue(), { compare: pair }).href, 'data-compare': `${a}-${c}` },
    icon('M8 3 4 7l4 4', 'M4 7h16', 'm16 21 4-4-4-4', 'M20 17H4'),
    node('span', { class: 'lbl' }, 'Compare'), node('span', { class: 'sr' }, ` ${displayName(b.white).replace(/,\s*$/, '')} and ${displayName(b.black).replace(/,\s*$/, '')}`));
}

// ---------- board rows (phones) ----------
/** Split "1 - 0", "½ - ½", "+ - -" into the two players' scores; null if the source used another form. */
function splitResult(r) {
  const m = /^\s*(\S+)\s+-\s+(\S+)\s*$/.exec(r || '');
  return m ? [m[1], m[2]] : null;
}
const isWinScore = (x) => x === '1' || x === '+';
function sideLine(name, info, colour, won) {
  return node('div', { class: `side${won ? ' won' : ''}` },
    node('span', { class: `disc ${colour}`, title: colour === 'w' ? 'White' : 'Black' }, node('span', { class: 'sr' }, colour === 'w' ? 'White: ' : 'Black: ')),
    playerName(name, info, { points: true }),
    won ? node('span', { class: 'sr' }, ' (won)') : '');
}
function boardRow(b) {
  const parts = b.kind === 'pending' ? null : splitResult(b.result);
  const a = b.whiteInfo?.snr;
  const c = b.blackInfo?.snr;
  const tileKids = [node('span', { class: 'bd-l', 'aria-hidden': 'true' }, 'BD'), node('span', { class: 'bd-n' }, String(b.board))];
  const tile = a && c && a !== c
    ? node('a', { class: 'bd-tile cmp', href: urlFor(current.tournament, current.round, current.view, filterValue(), { compare: { a, b: c } }).href, 'data-compare': `${a}-${c}`,
      title: 'Compare these players', 'aria-label': `Board ${b.board}: compare ${displayName(b.white).replace(/,\s*$/, '')} and ${displayName(b.black).replace(/,\s*$/, '')}` },
      ...tileKids, icon('M8 3 4 7l4 4', 'M4 7h16', 'm16 21 4-4-4-4', 'M20 17H4'))
    : node('div', { class: 'bd-tile' }, node('span', { class: 'sr' }, 'Board '), ...tileKids);
  let res;
  if (b.kind === 'pending') res = node('div', { class: 'res-tile pending' }, node('span', { 'aria-hidden': 'true' }, '·'), node('span', { 'aria-hidden': 'true' }, '·'), node('span', { class: 'sr' }, 'Result not yet recorded'));
  else if (parts) res = node('div', { class: `res-tile${isWinScore(parts[0]) || isWinScore(parts[1]) ? ' decisive' : ''}`, title: b.result }, node('span', { class: 'sr' }, 'Result '), node('span', {}, parts[0]), node('span', {}, parts[1]));
  else res = node('div', { class: 'res-tile text' }, node('span', { class: 'sr' }, 'Result '), b.result || '—');
  const extra = [];
  if (b.kind !== 'played' && b.kind !== 'pending') extra.push(node('span', { class: `chip k-${b.kind}` }, KIND_LABEL[b.kind] ?? 'Result'));
  // "White won" / "Black won" is already shown by the bold name and the scores; keep it for screen readers only.
  if (b.note) extra.push(node('span', { class: /^(white|black) won\.?$/i.test(b.note) ? 'sr' : 'note' }, b.note));
  return node('li', { class: 'board' }, tile,
    node('div', { class: 'sides' },
      sideLine(b.white, b.whiteInfo, 'w', parts && isWinScore(parts[0])),
      sideLine(b.black, b.blackInfo, 'b', parts && isWinScore(parts[1])),
      extra.length ? node('div', { class: 'board-extra' }, ...extra) : ''),
    res);
}

function renderPairings(q) {
  const boards = q ? data.boards.filter((b) => norm(`${b.white} ${b.black}`).includes(q)) : data.boards;
  const total = data.boards.length;
  setStatus(
    (q ? `Showing ${boards.length} of ${total} boards for “${filterValue()}”.` : `Round ${data.round} · ${total} board${total === 1 ? '' : 's'}`) + ' · pts = score before this round',
    boards.length || !q ? '' : 'warn',
  );
  if (!boards.length) return;

  const cards = node('ul', { class: 'cards pair-cards', 'aria-label': `Round ${data.round} boards` });
  for (const b of boards) cards.append(boardRow(b));
  const table = node('table', { class: 'data-table pair-table' },
    node('caption', { class: 'sr' }, `Round ${data.round} pairings and results`),
    node('thead', {}, node('tr', {}, ...['Board', 'White', 'Result', 'Black'].map((h) => node('th', { scope: 'col' }, h)),
      node('th', { scope: 'col', class: 'c' }, node('span', { class: 'sr' }, 'Head-to-head')))),
    node('tbody', {}, ...boards.map((b) => node('tr', {},
      node('th', { scope: 'row' }, b.board),
      node('td', {}, playerName(b.white, b.whiteInfo, { points: true })),
      node('td', { class: 'r' }, ...resultBlock(b)),
      node('td', {}, playerName(b.black, b.blackInfo, { points: true })),
      node('td', { class: 'c' }, compareLink(b))))));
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

  // Phone rows skip the start number and sex columns (the table on wide screens keeps every column).
  const cardExtra = extra.filter((i) => !/^(sno\.?|no\.?|sex|typ(e)?|club\/?city)$/i.test(label(i).trim()));
  const cards = node('ul', { class: 'cards rank-cards', 'aria-label': `Standings after round ${data.round}` });
  for (const r of rows) {
    cards.append(node('li', { class: 'rank-row' },
      node('span', { class: 'rk' }, rkIdx === undefined ? '' : r[rkIdx]),
      chessAvatar(r[data.nameCol], 'sm', '', { rank: rkIdx === undefined ? null : r[rkIdx] }),
      node('div', { class: 'nm' }, playerName(r[data.nameCol], r.meta, { rating: false }),
        cardExtra.some((i) => r[i]) ? node('dl', { class: 'rank-extra' }, ...cardExtra.filter((i) => r[i] && !/^0?$/.test(r[i]) || false).map((i) => node('div', {}, node('dt', {}, label(i)), node('dd', {}, cell(r, i))))) : ''),
      ptsIdx === undefined ? '' : node('span', { class: 'pts' }, node('span', { class: 'sr' }, 'Points '), showPts(r[ptsIdx]))));
  }
  // Podium for the top three (only on the unfiltered list, where ranks 1–3 are the first rows).
  if (!q && rkIdx !== undefined && ptsIdx !== undefined && rows.length >= 3 && ['1', '2', '3'].every((n, i) => String(rows[i][rkIdx]).replace(/\.$/, '') === n)) {
    const step = (r, place) => node('li', { class: `step p${place}` },
      place === 1 ? icon('M3 8l4 4 5-7 5 7 4-4-2 11H5z') : '',
      chessAvatar(r[data.nameCol], 'pod', '', { rank: place }),
      node('span', { class: 'who' }, playerName(r[data.nameCol], r.meta, { rating: false })),
      node('span', { class: 'block' }, node('span', { class: 'place' }, node('span', { class: 'sr' }, 'Rank '), String(place)),
        node('span', { class: 'ppts' }, `${showPts(r[ptsIdx])} pts`)));
    el.list.append(node('ol', { class: 'podium', 'aria-label': 'Top three' }, step(rows[1], 2), step(rows[0], 1), step(rows[2], 3)));
  }
  const table = node('div', { class: 'rank-table-wrap' }, node('table', { class: 'data-table' },
    node('caption', { class: 'sr' }, `Ranking after round ${data.round}`),
    node('thead', {}, node('tr', {}, ...cols.map((i) => node('th', { scope: 'col', class: i === data.nameCol ? '' : 'n' }, label(i))))),
    node('tbody', {}, ...rows.map((r) => node('tr', {}, ...cols.map((i) => (i === data.nameCol
      ? node('td', {}, node('span', { class: 'td-player' }, chessAvatar(r[i], 'xs', '', { rank: rkIdx === undefined ? null : r[rkIdx] }), playerName(r[i], r.meta, { rating: false })))
      : node(isRk(i) ? 'th' : 'td', isRk(i) ? { scope: 'row', class: 'n' } : { class: 'n' }, cell(r, i)))))))));
  el.list.append(cards, table);
}

/** Players tab: search every Chess-Results tournament (career, heatmaps, compare), carrying the filter text over. */
function globalSearchLink() {
  const fq = filterValue();
  const usable = fq && validatePlayerQuery({ q: fq }).ok;
  return node('a', { class: 'pl-global', href: searchHref(usable ? fq : ''), 'data-internal': '' },
    node('span', { class: 'pl-global-ic', 'aria-hidden': 'true' }, icon('M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8', 'M3 21a7 7 0 0 1 10.5-6', 'M17.5 19a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5', 'm21 21-1.7-1.7')),
    node('span', { class: 'pl-global-tx' },
      node('strong', {}, usable ? `Search “${fq}” in all tournaments` : 'Search players in all tournaments'),
      node('span', { class: 'note' }, 'Career, results heatmaps and compare')),
    node('span', { class: 'pl-global-go', 'aria-hidden': 'true' }, icon('m9 18 6-6-6-6')));
}

/** Every player in the tournament, A–Z, each linking to their profile. */
function renderPlayers(q) {
  const col = (re) => data.columns.findIndex((c) => re.test(c.label.trim()));
  const iRtg = col(/^(rtg|elo|rating)\.?$/i);
  const iFed = col(/^(fed|fide)\.?$/i);
  const iPts = col(/^pts\.?$/i);
  const iRk = col(/^rk\.?$/i);
  const all = data.rows.map((r, i) => ({ r, meta: data.meta?.[i] ?? null }))
    .sort((x, y) => norm(x.r[data.nameCol] || '').localeCompare(norm(y.r[data.nameCol] || '')));
  const list = q ? all.filter((x) => norm(x.r[data.nameCol]).includes(q)) : all;
  const asOf = data.round && data.round < current.round ? ` Points after round ${data.round} (round ${current.round} standings are not out yet).` : '';
  setStatus(q ? `Showing ${list.length} of ${all.length} players for “${filterValue()}”.${asOf}` : `${all.length} players, A–Z. Tap a name for their games.${asOf}`, list.length || !q ? '' : 'warn');
  el.list.append(globalSearchLink());
  if (!list.length) return;
  el.list.append(node('ul', { class: 'cards rank-cards players-list', 'aria-label': 'Players' }, ...list.map(({ r, meta }) => {
    const rtg = iRtg >= 0 && !/^0?$/.test(r[iRtg] || '') ? r[iRtg] : 'Unrated';
    const bits = [rtg, iFed >= 0 ? r[iFed] : '', iPts >= 0 && r[iPts] ? `${r[iPts]} ${r[iPts] === '1' ? 'pt' : 'pts'}` : ''].filter(Boolean).join(' · ');
    return node('li', { class: 'player-row' },
      chessAvatar(r[data.nameCol], 'md', '', { rank: iRk >= 0 ? r[iRk] : null }),
      node('div', { class: 'nm' }, playerName(r[data.nameCol], meta ? { ...meta, rating: '' } : meta, { rating: false }), node('div', { class: 'note' }, bits)));
  })));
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

/** Player page inside a tournament, laid out like the career page: profile with stat tiles, rounds, opponents, tournaments. */
function renderPlayer() {
  const { player, info, games } = data;
  const C = careerParts;
  setStatus('');
  const facts = info.filter((x) => !/^(name|title)$/i.test(x.label) && x.value !== '' && !(ZERO_MEANS_NONE.test(x.label) && /^0$/.test(x.value)));
  const fide = fideProfileUrl(player.fideId);
  const club = infoValue(data, /^club/i);
  const perf = infoValue(data, /^(performance|rp\b)/i);
  const rtgChange = infoValue(data, /^(rating change|rtg\s*\+\/-|rating \+\/-)/i);
  const w = winStats(games);
  const key = playerKey({ fideId: player.fideId, name: player.name, federation: player.federation });
  // Tiles with nothing to show are left out; words (Unrated) get a smaller face than numbers.
  const tile = (label, value, hot) => (value ? node('div', { class: `stat${hot ? ' hot' : ''}` }, node('span', { class: `v${/\d/.test(value) ? '' : ' txt'}` }, value), node('span', { class: 'l' }, label)) : '');
  const formOf = (g) => (g.kind === 'pending' ? ['·', 'Not played yet', 'f-p']
    : (g.kind === 'played' || (g.kind === 'forfeit' && g.outcome)) && g.outcome ? [{ win: 'W', draw: 'D', loss: 'L' }[g.outcome], OUTCOME[g.outcome], `f-${g.outcome}`]
      : [g.kind === 'bye' ? 'B' : '–', PLAYER_KIND[g.kind] ?? 'Result', 'f-o']);

  const profile = node('section', { class: 'card profile', 'aria-labelledby': 'player-name' },
    node('div', { class: 'p-head' }, chessAvatar(player.name, 'lg', 'avatar', { rank: player.rank }),
      C.meToggle({ key, name: player.name, fideId: player.fideId, federation: player.federation }),
      node('div', { class: 'p-id' },
        node('h2', { id: 'player-name' }, player.title ? node('abbr', { class: 'title', title: 'Title' }, player.title) : '', player.title ? ' ' : '', player.name),
        node('p', { class: 'note' }, [player.federation, player.fideId ? `FIDE ${player.fideId}` : 'No FIDE ID', club].filter(Boolean).join(' · ')))),
    node('div', { class: 'stats' },
      tile('Rating', ratingNumber(player.rating) ? player.rating : 'Unrated', true),
      tile('Points', showPts(player.points), true),
      tile('Rank', player.rank),
      tile('Performance', perf && perf !== '0' ? perf : '')),
    node('div', { class: 'stats' },
      tile('Games', String(w.played)),
      tile('Win percentage', C.pct(w.winPct), true),
      tile('Games won', C.pct(w.wonPct)),
      tile('Rating ±', rtgChange && rtgChange !== '0' ? rtgChange : '')),
    games.length ? node('div', { class: 'form-strip' }, node('span', { class: 'note' }, 'Form'),
      node('ol', { 'aria-label': 'Results by round, in order' }, ...games.map((g) => { const [t, l, c] = formOf(g); return node('li', { class: `form ${c}`, title: `Round ${g.round}: ${l}` }, node('span', { 'aria-hidden': 'true' }, t), node('span', { class: 'sr' }, `Round ${g.round}: ${l}`)); }))) : '',
    node('p', { class: 'note pl-sub' }, 'Games and win percentage count games played over the board in this tournament; draws count as half a win.'));

  const oppName = (g) => playerName(g.opponent.name, g.opponent);
  const cards = node('ul', { class: 'cards game-cards', 'aria-label': 'Results by round' }, ...games.map((g) => {
    const [, l, c] = formOf(g);
    return node('li', { class: 'game' },
      node('span', { class: 'g-rd' }, node('span', { class: 'sr' }, 'Round '), `R${g.round}`),
      g.colour ? node('span', { class: `disc ${g.colour === 'white' ? 'w' : 'b'}`, title: COLOUR[g.colour] }, node('span', { class: 'sr' }, `${COLOUR[g.colour]}: `)) : node('span', { class: 'disc none', title: 'No colour' }),
      node('div', { class: 'g-opp' }, oppName(g), node('div', { class: 'note' }, [g.board ? `Board ${g.board}` : '', g.opponent.points ? `opp. ${showPts(g.opponent.points)} pts` : ''].filter(Boolean).join(' · '))),
      node('span', { class: `g-res ${c}` }, g.kind === 'pending' ? 'Live' : g.result || '—', node('span', { class: 'sr' }, ` (${l})`)));
  }));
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
  const played = games.filter((g) => g.kind !== 'pending').length;
  const rounds = C.card('Results by round', games.length ? `${played} of ${games.length} round${games.length === 1 ? '' : 's'} with a result · results as reported by Chess-Results` : 'No rounds yet',
    ...(games.length ? [cards, table] : []));

  const me = getMe();
  const vsMe = me && !isMe({ key, name: player.name, fideId: player.fideId, federation: player.federation })
    ? node('a', { class: 'button primary', href: vsHref(me.key, key), 'data-internal': '' }, C.icon('swords'), 'Compare with me') : '';
  const compare = node('button', { type: 'button', class: 'secondary' }, C.icon('swords'), 'Compare with…');
  compare.addEventListener('click', () => { history.pushState({}, '', startCompare({ key, name: player.name })); route('none'); window.scrollTo({ top: 0 }); });
  const actions = node('div', { class: 'pl-actions' },
    vsMe,
    node('a', { class: `button ${vsMe ? 'secondary' : 'primary'}`, href: careerHref(key), 'data-internal': '' }, C.icon('chart'), 'Career'),
    compare,
    fide ? node('a', { class: 'button secondary', href: fide, target: '_blank', rel: 'noopener noreferrer' }, C.icon('info'), 'FIDE profile', node('span', { class: 'sr' }, ' (opens in a new tab)')) : '');

  const details = facts.length ? C.card('Player details', '', node('dl', { class: 'facts' }, ...facts.flatMap((x) => [node('dt', {}, x.label), node('dd', {}, x.value)]))) : '';
  el.list.append(node('div', { class: 'pl-page' }, profile, actions, rounds, C.bandsCard(games, 'Games over the board in this tournament · points / games'), node('div', { id: 'pt-body' }), details));
  renderPlayerTournaments();
}

const fmtDate = (d) => {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(d ?? '')) return d ?? '';
  return new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
};

/** Fill the tournament list (career-page style) from the current `pt` state. */
function renderPlayerTournaments() {
  const box = document.getElementById('pt-body');
  if (!box || !data?.player) return;
  const head = () => careerParts.sectionTitle('Tournaments', 'h3', 'pl-h');
  if (!pt || pt.status === 'loading') {
    box.replaceChildren(head(), node('p', { class: 'note', role: 'status' }, 'Looking up this player’s tournaments in the Chess-Results player database…'));
    return;
  }
  if (pt.status === 'error') {
    box.replaceChildren(head(), node('p', { class: 'status err', role: 'status' }, `Couldn’t load the tournament list. ${pt.message}`),
      node('button', { type: 'button', class: 'secondary', id: 'pt-retry' }, 'Try again'));
    return;
  }
  const d = pt.data;
  const list = d.tournaments;
  if (!list.length) { box.replaceChildren(head(), node('p', {}, 'No tournaments found.')); return; }
  const sec = careerParts.tournamentList(list, current.tournament);
  sec.append(d.truncated ? node('p', { class: 'status warn' }, 'Chess-Results returned its maximum number of rows, so older tournaments may be missing.') : '');
  box.replaceChildren(sec);
  applyWidths(box);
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

// ---------- head-to-head ----------
// A is the first player of the pairing (White), B the opponent; everything is shown from the source.
const infoValue = (P, re) => P.info.find((x) => re.test(x.label))?.value ?? '';
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One matrix cell; `lead` marks the better value in bold with a text equivalent. */
function cmpCell(value, lead, why) {
  if (!lead) return node('td', {}, value);
  return node('td', { class: 'lead' }, value, node('span', { class: 'sr' }, ` (${why})`));
}
function better(x, y, higher = true) {
  if (x === null || y === null || x === y) return [false, false];
  return higher ? [x > y, y > x] : [x < y, y < x];
}

const surname = (n) => String(n || '').split(',')[0].trim();
const monShort = (d) => (/^\d{4}-\d{2}/.test(d ?? '') ? new Date(`${d.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' }) : '');
/** One game between the two players as a card (same look as the career comparison page), from A's side. */
function meetCard(g, A, B, { when, event, href, year }) {
  const aName = A.player.name;
  const o = outcomeCode(g);
  const cls = g.kind === 'pending' ? 'f-p' : g.outcome ? `f-${g.outcome}` : 'f-o';
  const sides = g.colour === 'white' ? [aName, B.player.name] : g.colour === 'black' ? [B.player.name, aName] : null;
  const meta = [year, `Round ${g.round}`, g.board ? `Board ${g.board}` : '', sides ? `${surname(sides[0])} (W) – ${surname(sides[1])} (B)` : ''].filter(Boolean).join(' · ');
  return node('li', { class: 'g-card' },
    node('span', { class: 'g-rd' }, when),
    node('span', { class: `disc ${g.colour === 'white' ? 'w' : g.colour === 'black' ? 'b' : 'none'}`, title: g.colour ? `${surname(aName)} had ${COLOUR[g.colour]}` : 'Colour not given' },
      node('span', { class: 'sr' }, g.colour ? `${aName} had ${COLOUR[g.colour]}. ` : '')),
    node('span', { class: 'g-opp' }, event ? (href ? node('a', { href, 'data-internal': '' }, event) : node('strong', {}, event)) : '', node('span', { class: 'note' }, meta)),
    node('span', { class: `g-res ${cls}` }, g.kind === 'pending' ? 'Live' : g.result || o.code || '—', node('span', { class: 'sr' }, ` ${o.label} for ${aName}`)));
}

async function fetchPair(id, { a, b }, signal) {
  const [A, B] = await Promise.all([fetchData('player', id, a, signal), fetchData('player', id, b, signal)]);
  return { a: A, b: B, tournament: A.tournament, retrievedAt: [A.retrievedAt, B.retrievedAt].sort()[0], sourceNote: A.sourceNote };
}

function renderCompare() {
  const { a: A, b: B } = data;
  const { a: snrA, b: snrB } = current.compare;
  const pairing = A.games.find((g) => g.round === current.round && g.opponent.snr === snrB) ?? null;
  const ra = recordFromGames(A.games);
  const rb = recordFromGames(B.games);
  setStatus('');
  const colourA = pairing?.colour ?? null;
  const colourB = colourA === 'white' ? 'black' : colourA === 'black' ? 'white' : null;
  const initials = (n) => String(n || '').replace(/,/g, ' ').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

  // ---- versus header ----
  const side = (P, snr, colour, cls) => node('div', { class: `vs-side ${cls}` },
    node('span', { class: 'vs-av-wrap' }, chessAvatar(P.player.name, 'vs', 'vs-avatar', { piece: 'king' }), colour ? node('span', { class: `disc ${colour === 'white' ? 'w' : 'b'}` }) : ''),
    node('div', { class: 'vs-name' }, P.player.title ? node('abbr', { class: 'title', title: 'Title' }, P.player.title) : '', P.player.title ? ' ' : '',
      playerName(P.player.name, { snr }, { rating: false })),
    node('div', { class: 'vs-meta' }, [ratingNumber(P.player.rating) ? P.player.rating : 'Unrated', P.player.federation].filter(Boolean).join(' · ')),
    colour ? node('div', { class: 'vs-colour' }, `${COLOUR[colour]} in round ${pairing.round}`) : '');
  const header = node('section', { class: 'vs-card', 'aria-labelledby': 'cmp-title' },
    node('h3', { id: 'cmp-title', class: 'sr' }, `${A.player.name} versus ${B.player.name}`),
    node('div', { class: 'vs-row' },
      side(A, snrA, colourA, 'a'),
      node('div', { class: 'vs-mid' },
        node('span', { class: 'vs-label' }, 'Head-to-head'),
        node('div', { class: 'vs-score' }, node('span', { id: 'h2h-a' }, '–'), node('span', { class: 'dash', 'aria-hidden': 'true' }, ':'), node('span', { id: 'h2h-b' }, '–')),
        node('span', { class: 'vs-sub' }, pairing ? `Round ${pairing.round}${pairing.board ? ` · Board ${pairing.board}` : ''}` : 'This tournament')),
      side(B, snrB, colourB, 'b')),
    node('div', { id: 'h2h-strip', class: 'pl-strip', hidden: '' }),
    node('p', { id: 'h2h-sum', class: 'vs-sum', role: 'status' }));

  const titled = (t, id) => { const h = careerParts.sectionTitle(t); h.id = id; return h; };
  // ---- expected score (Elo) ----
  const na = ratingNumber(A.player.rating);
  const nb = ratingNumber(B.player.rating);
  const ea = eloExpected(A.player.rating, B.player.rating);
  const odds = ea === null
    ? node('p', { class: 'note' }, na === null && nb === null ? 'Neither player has a rating here, so there is no expected score.' : `${(na === null ? A : B).player.name} is unrated here, so there is no expected score.`)
    : node('div', { class: 'odds' },
      node('div', { class: 'odds-bar', role: 'img', 'aria-label': `Expected score per game by the Elo formula: ${A.player.name} ${Math.round(ea * 100)}%, ${B.player.name} ${Math.round((1 - ea) * 100)}%` },
        node('span', { class: 'oa', style: null, 'data-w': String(Math.round(ea * 100)) }, `${Math.round(ea * 100)}%`),
        node('span', { class: 'ob', 'data-w': String(Math.round((1 - ea) * 100)) }, `${Math.round((1 - ea) * 100)}%`)),
      node('p', { class: 'note' }, na === nb ? 'Same rating: each is expected to score half.' : `${(na > nb ? A : B).player.name} is rated ${Math.abs(na - nb)} higher. Expected score per game (Elo formula), not a prediction of this game.`));

  // ---- mirrored stat bars ----
  const games = (r) => r.win + r.draw + r.loss;
  const pct = (r) => (games(r) ? Math.round(((r.win + r.draw / 2) / games(r)) * 100) : null);
  const pa = ratingNumber(infoValue(A, /^performance/i));
  const pb = ratingNumber(infoValue(B, /^performance/i));
  const stats = [
    ['Rating', na, nb, true, (v) => v ?? '–'],
    ...(pa || pb ? [[node('abbr', { title: 'Performance rating' }, 'Perf.'), pa, pb, true, (v) => v ?? '—']] : []),
    ['Points', sourceNumber(A.player.points), sourceNumber(B.player.points), true, (v) => (v === null ? '—' : formatScore(v))],
    ['Rank', sourceNumber(A.player.rank), sourceNumber(B.player.rank), false, (v) => v ?? '—'],
    ['Score %', pct(ra), pct(rb), true, (v) => (v === null ? '—' : `${v}%`)],
    ['Wins', ra.win + ra.forfeitWin, rb.win + rb.forfeitWin, true, (v) => v],
    ['Draws', ra.draw, rb.draw, null, (v) => v],
    ['Losses', ra.loss + ra.forfeitLoss, rb.loss + rb.forfeitLoss, false, (v) => v],
  ];
  const statRow = ([label, x, y, higher, fmt]) => {
    const [lx, ly] = higher === null ? [false, false] : better(x, y, higher);
    // Bar length: share of the pair (rank and losses are inverted so a longer bar is always better).
    let wx = 0; let wy = 0;
    if (x !== null && y !== null && (x || y)) {
      if (higher === false) { wx = y / (x + y); wy = x / (x + y); } else { wx = x / (x + y); wy = y / (x + y); }
    }
    const val = (v, lead) => node('span', { class: `sv${lead ? ' lead' : ''}` }, String(fmt(v)), lead ? node('span', { class: 'sr' }, ' (better)') : '');
    return node('li', { class: 'stat-row' },
      val(x, lx),
      node('span', { class: `bar a${lx ? ' lead' : ''}`, 'aria-hidden': 'true' }, node('i', { 'data-w': String(Math.round(wx * 100)) })),
      node('span', { class: 'sl' }, label),
      node('span', { class: `bar b${ly ? ' lead' : ''}`, 'aria-hidden': 'true' }, node('i', { 'data-w': String(Math.round(wy * 100)) })),
      val(y, ly));
  };
  const statCard = node('section', { class: 'card cmp-block', 'aria-labelledby': 'cmp-stats' },
    titled('This tournament', 'cmp-stats'),
    odds,
    node('ul', { class: 'stat-list', 'aria-label': `${A.player.name} (left) and ${B.player.name} (right)` }, ...stats.map(statRow)),
    node('p', { class: 'note' }, 'Brass marks the better figure. Wins and losses include forfeits; score % counts games played over the board.',
      ' Tournaments on Chess-Results: ', node('span', { id: 'cnt-a' }, '…'), ' vs ', node('span', { id: 'cnt-b' }, '…'), '.'));

  // ---- round-by-round heatmap ----
  const maxRound = Math.max(0, ...A.games.map((g) => g.round), ...B.games.map((g) => g.round));
  const rounds = Array.from({ length: maxRound }, (_, i) => i + 1);
  const cell = (P, r) => {
    const g = P.games.find((x) => x.round === r);
    const o = outcomeCode(g);
    const vsB = P === A && g?.opponent?.snr === snrB;
    const opp = g?.opponent?.name ? `${g.opponent.name}${ratingNumber(g.opponent.rating) ? ` (${g.opponent.rating})` : ''}` : '';
    return node('td', { class: `hm ${o.cls}${vsB || (P === B && g?.opponent?.snr === snrA) ? ' meet' : ''}`, title: `Round ${r}: ${o.label}${opp ? ` vs ${opp}` : ''}` },
      node('span', { 'aria-hidden': 'true' }, o.code), node('span', { class: 'sr' }, `${o.label}${opp ? ` against ${opp}` : ''}`));
  };
  const heat = node('section', { class: 'card cmp-block', 'aria-labelledby': 'cmp-heat' },
    titled('Round by round', 'cmp-heat'),
    node('div', { class: 'hm-wrap' }, node('table', { class: 'hm-table' },
      node('caption', { class: 'sr' }, 'Result of each round for both players'),
      node('thead', {}, node('tr', {}, node('th', { scope: 'col' }, node('span', { class: 'sr' }, 'Player')), ...rounds.map((r) => node('th', { scope: 'col' }, `R${r}`)))),
      node('tbody', {}, ...[[A, snrA], [B, snrB]].map(([P]) => node('tr', {},
        node('th', { scope: 'row' }, initials(P.player.name), node('span', { class: 'sr' }, ` ${P.player.name}`)),
        ...rounds.map((r) => cell(P, r))))))),
    node('p', { class: 'hm-key note' }, 'W win · D draw · L loss · + / − forfeit · B bye · · not played yet. The outlined square is their game against each other.'));

  // ---- score by opponent rating heatmap ----
  const ba = scoreByRatingBand(A.games);
  const bb = scoreByRatingBand(B.games);
  const usedBands = ba.map((x, i) => i).filter((i) => ba[i].played || bb[i].played);
  const bandCell = (x) => {
    if (!x.played) return node('td', { class: 'bh empty' }, node('span', { 'aria-hidden': 'true' }, '–'), node('span', { class: 'sr' }, 'no games'));
    const p = x.score / x.played;
    const tier = p >= 0.75 ? 4 : p >= 0.5 ? 3 : p >= 0.25 ? 2 : p > 0 ? 1 : 0;
    return node('td', { class: `bh t${tier}`, title: `${formatScore(x.score)} from ${plural(x.played, 'game')} (${Math.round(p * 100)}%)` },
      node('span', { class: 'bs' }, `${formatScore(x.score) || '0'}/${x.played}`), node('span', { class: 'bp' }, `${Math.round(p * 100)}%`));
  };
  const bands = usedBands.length ? node('section', { class: 'card cmp-block', 'aria-labelledby': 'cmp-bands' },
    titled('Score by opponent rating', 'cmp-bands'),
    node('div', { class: 'hm-wrap' }, node('table', { class: 'bh-table' },
      node('caption', { class: 'sr' }, 'Points scored against each opponent rating band, games played over the board'),
      node('thead', {}, node('tr', {}, node('th', { scope: 'col' }, node('span', { class: 'sr' }, 'Player')), ...usedBands.map((i) => node('th', { scope: 'col' }, ba[i].label)))),
      node('tbody', {}, ...[[A, ba], [B, bb]].map(([P, list]) => node('tr', {},
        node('th', { scope: 'row' }, initials(P.player.name), node('span', { class: 'sr' }, ` ${P.player.name}`)),
        ...usedBands.map((i) => bandCell(list[i]))))))),
    node('p', { class: 'note' }, 'Points / games against opponents in each rating band; darker brass = higher score.')) : '';

  // ---- meetings ----
  const here = meetingsIn(A.games, snrB);
  const gamesTitle = careerParts.sectionTitle('Games between them');
  gamesTitle.id = 'cmp-games-t';
  const meet = node('section', { class: 'card cmp-block cmp-games', 'aria-labelledby': 'cmp-games-t' },
    gamesTitle,
    node('p', { class: 'note pl-sub' }, `Results from ${surname(A.player.name)}’s side; the disc is ${surname(A.player.name)}’s colour.`),
    node('h4', { class: 'g-sub' }, 'This tournament'),
    here.length
      ? node('ul', { class: 'cards game-cards', 'aria-label': 'Games in this tournament' }, ...here.map((g) => meetCard(g, A, B, { when: `R${g.round}` })))
      : node('p', { class: 'note g-none' }, 'Not paired with each other in this tournament.'),
    node('h4', { class: 'g-sub' }, 'Other tournaments'),
    node('div', { id: 'ch-body' }));

  el.list.append(header, statCard, heat, bands, meet);
  // Bar widths are set through CSSOM (the CSP allows no inline style attributes).
  for (const i of el.list.querySelectorAll('[data-w]')) i.style.setProperty('--w', `${i.dataset.w}%`);
  renderCompareHistory();
}

/** All games found between the two players so far: this tournament plus the shared ones checked. */
function updateHeadToHead() {
  const { a: A, b: B } = data;
  const all = meetingsIn(A.games, current.compare.b);
  const live = ch?.key === compareKey(current.tournament, current.compare) && ch.status === 'ok';
  let checked = 0;
  if (live) for (const r of ch.results.values()) if (r.status === 'ok') { checked++; all.push(...r.meetings); }
  const s = headToHead(all);
  const [la, lb] = better(s.aScore, s.bScore);
  const setCell = (id, text, lead) => {
    const c = document.getElementById(id);
    if (!c) return;
    c.className = lead ? 'lead' : '';
    c.replaceChildren(text, lead ? node('span', { class: 'sr' }, ' (higher)') : '');
  };
  // Avatars: the head-to-head leader is the king, the other the queen. Level (or no games): the better
  // placed player in this tournament is the king; still level, both are kings.
  const [ka, kb] = s.played && (la || lb) ? [la, lb]
    : Number(A.player.rank) && Number(B.player.rank) && Number(A.player.rank) !== Number(B.player.rank) ? [Number(A.player.rank) < Number(B.player.rank), Number(B.player.rank) < Number(A.player.rank)] : [true, true];
  const avs = document.querySelectorAll('.vs-side .vs-avatar');
  if (avs.length === 2) { setAvatarPiece(avs[0], ka ? 'king' : 'queen'); setAvatarPiece(avs[1], kb ? 'king' : 'queen'); }
  setCell('h2h-a', s.played ? formatScore(s.aScore) : '—', la);
  setCell('h2h-b', s.played ? formatScore(s.bScore) : '—', lb);
  if (live) {
    document.getElementById('cnt-a')?.replaceChildren(String(ch.la.tournaments.length));
    document.getElementById('cnt-b')?.replaceChildren(String(ch.lb.tournaments.length));
  } else if (ch?.status === 'error') {
    for (const id of ['cnt-a', 'cnt-b']) document.getElementById(id)?.replaceChildren('—');
  }
  // W/D/L squares from A's side, oldest first: other tournaments by end date, then this one by round.
  const strip = document.getElementById('h2h-strip');
  if (strip) {
    const dated = [];
    if (live) for (const t of ch.shared) { const r = ch.results.get(t.id); if (r?.status === 'ok') for (const g of r.meetings) dated.push([t.endDate || '', g, r.name || t.name]); }
    dated.sort((x, y) => x[0].localeCompare(y[0]) || x[1].round - y[1].round);
    for (const g of meetingsIn(A.games, current.compare.b)) dated.push(['~', g, 'This tournament']);
    const chips = dated.filter(([, g]) => g.kind === 'played' || (g.kind === 'forfeit' && g.outcome)).map(([, g, name]) => {
      const o = outcomeCode(g);
      return node('span', { class: `hm ${o.cls} pl-chip`, title: `${name} · round ${g.round}: ${o.label} for ${A.player.name}` }, o.code, node('span', { class: 'sr' }, ` ${o.label}`));
    });
    strip.hidden = !chips.length;
    strip.setAttribute('aria-label', `Results between them from ${A.player.name}'s side, oldest first`);
    strip.replaceChildren(...chips);
  }
  const sum = document.getElementById('h2h-sum');
  if (!sum) return;
  const scope = live && checked ? `this tournament and ${plural(checked, 'other tournament')} checked` : 'this tournament';
  const extras = [
    s.aForfeitWins + s.bForfeitWins && plural(s.aForfeitWins + s.bForfeitWins, 'forfeit'),
    s.pending && `${s.pending} not played yet`,
    s.other && plural(s.other, 'special result'),
  ].filter(Boolean);
  sum.replaceChildren(s.played
    ? `${A.player.name} ${formatScore(s.aScore)} – ${formatScore(s.bScore)} ${B.player.name} from ${plural(s.played, 'completed game')} found in ${scope} (wins ${s.aWins} – ${s.bWins}, ${plural(s.draws, 'draw')}).`
    : `No completed games between them found in ${scope}.`,
  extras.length ? ` Not scored: ${extras.join(', ')}.` : '');
}

/** Fill "In other tournaments" from the current `ch` state. */
function renderCompareHistory() {
  const box = document.getElementById('ch-body');
  if (!box || !data?.a || !current.compare) return;
  updateHeadToHead();
  if (!ch || ch.key !== compareKey(current.tournament, current.compare) || ch.status === 'loading') {
    box.replaceChildren(node('p', { class: 'note', role: 'status' }, 'Looking up both players’ tournaments in the Chess-Results player database…'));
    return;
  }
  if (ch.status === 'error') {
    box.replaceChildren(node('p', { class: 'status err', role: 'status' }, `Couldn’t load the players’ tournament lists. ${ch.message}`),
      node('button', { type: 'button', class: 'secondary', id: 'ch-retry' }, 'Try again'));
    return;
  }
  const { a: A, b: B } = data;
  const { la, lb, shared, results } = ch;
  const kids = [];
  for (const [P, l] of [[A, la], [B, lb]]) {
    if (l.truncated) kids.push(node('p', { class: 'status warn' }, `Chess-Results returned its maximum number of rows for ${P.player.name}, so older tournaments may be missing.`));
  }
  if (!shared.length) {
    kids.push(node('p', { class: 'note g-none' }, 'No other tournaments with both players were found.'));
    box.replaceChildren(...kids);
    return;
  }
  const done = shared.filter((t) => ['ok', 'error'].includes(results.get(t.id)?.status)).length;
  // Finished tournaments Chess-Results hides behind its button: offered as the same button, not as failures.
  const isHidden = (t) => results.get(t.id)?.status === 'error' && results.get(t.id).hidden;
  const remaining = shared.filter((t) => (!results.has(t.id) || results.get(t.id).status === 'error') && !isHidden(t)).length;
  kids.push(node('div', { class: 'ch-prog', role: 'status' },
    node('span', { class: 'note' }, `${plural(shared.length, 'shared tournament')} · checked ${done} of ${shared.length}${ch.running ? '…' : ''}`),
    node('span', { class: 'ch-bar', 'aria-hidden': 'true' }, node('i', { 'data-w': String(Math.round((done / shared.length) * 100)) }))));

  const found = [];
  for (const t of shared) {
    const r = results.get(t.id);
    if (r?.status !== 'ok') continue;
    for (const g of r.meetings) {
      // The tournament page gives the full name; the player-database list shortens it.
      found.push(meetCard(g, A, B, { when: monShort(t.endDate) || '—', year: (t.endDate || '').slice(0, 4), event: r.name || t.name || t.id, href: urlFor(t.id, g.round, 'pairings', filterValue()).href }));
    }
  }
  if (found.length) kids.push(node('ul', { class: 'cards game-cards', 'aria-label': 'Games in other tournaments' }, ...found));
  else if (!ch.running) kids.push(node('p', { class: 'note g-none' }, `No games between them in the ${plural(done, 'tournament')} checked.`));

  const hiddenTs = shared.filter(isHidden);
  if (hiddenTs.length && !ch.running) {
    const key = ch.key;
    kids.push(careerParts.gateCard(hiddenTs.map((t) => ({ id: t.id, name: t.name || t.id })), () => {
      for (const t of hiddenTs) results.delete(t.id);
      checkShared(key);
    }));
  }
  const failed = shared.filter((t) => results.get(t.id)?.status === 'error' && !isHidden(t));
  if (failed.length && !ch.running) {
    kids.push(node('p', { class: 'status warn' }, `Couldn’t check ${plural(failed.length, 'tournament')}: ${failed.map((t) => t.name || t.id).join('; ')}.`));
  }
  if (remaining && !ch.running) {
    kids.push(node('button', { type: 'button', class: 'secondary', id: 'ch-more' }, failed.length && remaining === failed.length
      ? 'Try those again'
      : `Check ${Math.min(CH_BATCH, remaining)} more`));
  }
  box.replaceChildren(...kids);
  applyWidths(box);
}

async function loadCompareHistory(id, pair) {
  const key = compareKey(id, pair);
  if (ch?.key === key && ch.status !== 'error') { renderCompareHistory(); return; }
  ch?.ctrl?.abort();
  const ctrl = new AbortController();
  ch = { key, status: 'loading', ctrl };
  renderCompareHistory();
  try {
    const [la, lb] = await Promise.all([fetchData('player-tournaments', id, pair.a, ctrl.signal), fetchData('player-tournaments', id, pair.b, ctrl.signal)]);
    if (ch?.key !== key) return;
    ch = { key, status: 'ok', ctrl, la, lb, shared: sharedTournaments(la.tournaments, lb.tournaments, id), results: new Map(), running: 0 };
  } catch (e) {
    if (ch?.key !== key) return;
    ch = { key, status: 'error', message: e?.name === 'AbortError' ? 'The lookup was interrupted.' : e?.message || 'Please try again later.' };
  }
  renderCompareHistory();
  checkShared(key);
}

/** Check the next batch of shared tournaments for games between the two players. */
async function checkShared(key) {
  const state = ch;
  if (state?.key !== key || state.status !== 'ok' || state.running) return;
  const todo = state.shared.filter((t) => !state.results.has(t.id) || state.results.get(t.id).status === 'error').slice(0, CH_BATCH);
  if (!todo.length) return;
  if (state.ctrl.signal.aborted) state.ctrl = new AbortController();
  const { signal } = state.ctrl;
  for (const t of todo) state.results.set(t.id, { status: 'loading' });
  state.running = todo.length;
  renderCompareHistory();
  let next = 0;
  const work = async () => {
    while (next < todo.length && !signal.aborted) {
      const t = todo[next++];
      try {
        const d = await fetchData('player', t.id, t.snrA, signal);
        state.results.set(t.id, { status: 'ok', meetings: meetingsIn(d.games, t.snrB), name: d.tournament?.name || null });
      } catch (e) {
        if (e?.name === 'AbortError') { state.results.delete(t.id); continue; }
        state.results.set(t.id, { status: 'error', message: e?.message, hidden: e?.code === 'details_hidden' });
      }
      if (ch === state) renderCompareHistory();
    }
  };
  await Promise.all(Array.from({ length: CH_PARALLEL }, work));
  for (const t of todo) if (state.results.get(t.id)?.status === 'loading') state.results.delete(t.id);
  state.running = 0;
  if (ch === state) renderCompareHistory();
}

// ---------- tournament details ----------
/** Text with http(s) addresses turned into links (nothing else is interpreted as markup). */
function linkified(str) {
  const out = [];
  let last = 0;
  for (const m of str.matchAll(/https?:\/\/[^\s<>"']+/g)) {
    const url = m[0].replace(/[.,;:!?)\]]+$/, '');
    out.push(str.slice(last, m.index), node('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, url));
    last = m.index + url.length;
  }
  out.push(str.slice(last));
  return out;
}
const extLink = (l) => node('a', { href: l.href, target: '_blank', rel: 'noopener noreferrer' }, l.text, node('span', { class: 'sr' }, ' (opens in a new tab)'));

/** Schedule and statistics for the Info page (two more Chess-Results pages, fetched after the details). */
async function loadTournamentStats(id) {
  if (ts?.id === id && ts.status !== 'error') return;
  ts = { id, status: 'loading' };
  try {
    const d = await fetchData('tournament-stats', id, 1);
    if (ts?.id !== id) return;
    ts = { id, status: 'ok', data: d };
  } catch (e) {
    if (ts?.id !== id) return;
    ts = { id, status: 'error', message: e?.message || 'Please try again later.' };
  }
  if (current.tournament === id && current.view === 'details' && !current.player && !current.compare) renderBoards();
}

const pctOf = (n, t) => (t ? Math.round((n / t) * 100) : 0);
const todayIso = () => new Date().toLocaleDateString('en-CA');
const dayLabel = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

function renderDetails() {
  const { info, announcement, linkGroups } = data;
  const C = careerParts;
  setStatus('');
  const st = ts?.id === current.tournament ? ts : null;
  const stats = st?.status === 'ok' ? st.data.statistics : null;
  const sched = st?.status === 'ok' ? st.data.schedule : null;
  const wait = !st || st.status === 'loading';
  const titled = (t, id) => { const h = C.sectionTitle(t); h.id = id; return h; };
  const kids = [];
  if (announcement) {
    kids.push(node('section', { class: 'card details-card', 'aria-labelledby': 'd-ann' },
      node('h3', { id: 'd-ann' }, 'Announcement'), node('p', { class: 'announce' }, ...linkified(announcement))));
  }

  // ---- at a glance: time control + key numbers ----
  const tc = timeControlInfo(info);
  const av = averagesInfo(info);
  const rounds = data.tournament.totalRounds ?? (data.rounds.length || null);
  const type = info.find((x) => /^tournament type$/i.test(x.label))?.value;
  const tile = (label, value, hot) => node('div', { class: `stat${hot ? ' hot' : ''}` }, node('span', { class: `v${/\d/.test(value) ? '' : ' txt'}` }, value), node('span', { class: 'l' }, label));
  const perPlayer = tc?.short ? tc.base + tc.inc : null; // minutes on one clock for a 60-move game
  kids.push(node('section', { class: 'card cmp-block glance', 'aria-labelledby': 'd-glance' },
    titled('At a glance', 'd-glance'),
    tc ? node('div', { class: 'tc-hero' },
      node('div', { class: 'tc-main' },
        node('span', { class: 'tc-big' }, tc.short ?? tc.text),
        tc.short ? node('span', { class: 'tc-unit' }, 'min + sec increment') : ''),
      tc.category ? node('span', { class: `tc-cat tc-${tc.category.toLowerCase()}` }, tc.category) : '',
      node('p', { class: 'note tc-text' }, tc.short ? tc.text : '', perPlayer ? `${tc.short ? ' · ' : ''}about ${perPlayer} min per player for a 60-move game` : '')) : '',
    node('div', { class: 'stats' },
      tile('Players', stats?.players ? String(stats.players) : wait ? '…' : '–', true),
      tile('Avg rating', av.avgRating ? String(av.avgRating) : '–'),
      tile('Avg age', av.avgAge ? String(av.avgAge) : '–'),
      tile('Rounds', rounds ? String(rounds) : '–')),
    type ? node('p', { class: 'note pl-sub' }, type) : ''));

  // ---- playing schedule ----
  const published = new Set(data.rounds);
  let schedBody;
  if (wait) schedBody = [node('p', { class: 'note' }, 'Loading the playing schedule…')];
  else if (st.status === 'error') schedBody = [node('p', { class: 'note' }, `Couldn’t load the playing schedule. ${st.message}`)];
  else if (!sched?.length) schedBody = [node('p', { class: 'note' }, 'This tournament has no playing schedule on Chess-Results.')];
  else {
    const known = sched.some((r) => r.date || r.dateText || r.time);
    const today = todayIso();
    const next = sched.find((r) => !published.has(r.round));
    schedBody = [
      known ? '' : node('p', { class: 'note sched-note' }, 'Round dates and times haven’t been published on Chess-Results yet.'),
      node('div', { class: 'hm-wrap' }, node('table', { class: 'sched-table' },
        node('caption', { class: 'sr' }, 'Playing schedule'),
        node('thead', {}, node('tr', {}, ...['Round', 'Date', 'Time', 'Pairings'].map((h) => node('th', { scope: 'col' }, h)))),
        node('tbody', {}, ...sched.map((r) => {
          const out = published.has(r.round);
          const isToday = r.date === today;
          return node('tr', { class: `${out ? 'done' : ''}${r === next ? ' next' : ''}`.trim() },
            node('th', { scope: 'row' }, node('span', { class: 'sched-rd' }, String(r.round))),
            node('td', {}, r.date ? dayLabel(r.date) : r.dateText ?? node('span', { class: 'muted' }, 'TBA'), ...(isToday ? [' ', node('span', { class: 'sched-today' }, 'Today')] : [])),
            node('td', {}, r.time ?? node('span', { class: 'muted' }, '—')),
            node('td', {}, out
              ? node('a', { class: 'sched-link', href: urlFor(current.tournament, r.round, 'pairings', filterValue()).href, 'data-internal': '' }, 'View', node('span', { class: 'sr' }, ` round ${r.round} pairings`))
              : node('span', { class: 'muted' }, r === next ? 'Next' : 'Not yet')));
        })))),
    ];
  }
  kids.push(node('section', { class: 'card cmp-block', 'aria-labelledby': 'd-sched' }, titled('Playing schedule', 'd-sched'), ...schedBody));

  // ---- statistics ----
  if (stats && (stats.games?.total?.total || stats.titles?.length || (stats.federations?.length ?? 0) > 1)) {
    const parts = [];
    const g = stats.games;
    const T = g?.total;
    if (T?.total) {
      const seg = [['white', 'White wins', T.white], ['draws', 'Draws', T.draws], ['black', 'Black wins', T.black], ['forfeits', 'Forfeits', T.forfeits ?? 0]];
      parts.push(node('div', { class: 'rs-bar', role: 'img', 'aria-label': seg.map(([, l, n]) => `${l} ${n} (${pctOf(n, T.total)}%)`).join(', ') },
        ...seg.filter(([, , n]) => n).map(([k, , n]) => node('i', { class: `rs-${k}`, 'data-w': String(pctOf(n, T.total)) }))));
      parts.push(node('ul', { class: 'rs-legend' }, ...seg.map(([k, l, n]) => node('li', {},
        node('span', { class: `rs-dot rs-${k}`, 'aria-hidden': 'true' }), node('span', { class: 'rs-l' }, l),
        node('strong', {}, String(n)), node('span', { class: 'rs-p' }, `${pctOf(n, T.total)}%`)))));
      parts.push(node('p', { class: 'note' }, `${T.total} games in ${g.rounds.length} round${g.rounds.length === 1 ? '' : 's'}${T.forfeits ? '; forfeits include unplayed games' : ''}.`));
      parts.push(node('div', { class: 'hm-wrap' }, node('table', { class: 'rs-table' },
        node('caption', { class: 'sr' }, 'Results per round'),
        node('thead', {}, node('tr', {}, node('th', { scope: 'col' }, 'Rd'), node('th', { scope: 'col', class: 'rs-col-bar' }, node('span', { class: 'sr' }, 'Split')),
          ...[['W', 'White wins'], ['D', 'Draws'], ['B', 'Black wins'], ['F', 'Forfeits']].map(([s, l]) => node('th', { scope: 'col', title: l }, node('abbr', { title: l }, s))))),
        node('tbody', {}, ...g.rounds.map((r) => node('tr', {},
          node('th', { scope: 'row' }, String(r.round)),
          node('td', { class: 'rs-col-bar' }, node('span', { class: 'rs-bar sm', 'aria-hidden': 'true' },
            ...[['white', r.white], ['draws', r.draws], ['black', r.black], ['forfeits', r.forfeits ?? 0]].filter(([, n]) => n).map(([k, n]) => node('i', { class: `rs-${k}`, 'data-w': String(pctOf(n, r.total)) })))),
          node('td', {}, String(r.white)), node('td', {}, String(r.draws)), node('td', {}, String(r.black)), node('td', {}, String(r.forfeits ?? 0))))))));
    }
    if (stats.titles?.length) {
      parts.push(node('h4', { class: 'g-sub' }, 'Titled players'),
        node('ul', { class: 'title-chips' }, ...stats.titles.map((t) => node('li', {}, node('abbr', { class: 'title', title: 'Title' }, t.title), ` × ${t.count}`))));
    }
    const feds = stats.federations ?? [];
    if (feds.length > 1) {
      const max = Math.max(...feds.map((f) => f.count));
      parts.push(node('h4', { class: 'g-sub' }, 'Federations'),
        node('ul', { class: 'fed-list' }, ...feds.slice(0, 12).map((f) => node('li', {},
          node('span', { class: 'fed-n' }, f.name || f.code || '—'),
          node('span', { class: 'fed-bar', 'aria-hidden': 'true' }, node('i', { 'data-w': String(pctOf(f.count, max)) })),
          node('strong', {}, String(f.count))))));
    } else if (feds.length === 1 && stats.players) {
      parts.push(node('p', { class: 'note' }, `All ${stats.players} players are from ${feds[0].name || feds[0].code}.`));
    }
    kids.push(node('section', { class: 'card cmp-block', 'aria-labelledby': 'd-stats' }, titled('Statistics', 'd-stats'), ...parts));
  }

  // ---- the rest of the organiser's information (time control and averages are shown above) ----
  const rest = info.filter((x) => !/^time control|rating.?(ø|Ø|avg)|average age/i.test(x.label));
  kids.push(node('section', { class: 'card cmp-block', 'aria-labelledby': 'd-info' },
    titled('Tournament information', 'd-info'),
    node('dl', { class: 'facts' }, ...rest.flatMap((x) => [node('dt', {}, x.label),
      node('dd', {}, ...(x.links.length ? x.links.flatMap((l, i) => [i ? ', ' : '', extLink(l)]) : [x.value]))]))));
  for (const gr of linkGroups) {
    kids.push(node('section', { class: 'card links', 'aria-labelledby': `d-${gr.label.replace(/\W+/g, '')}` },
      node('h3', { id: `d-${gr.label.replace(/\W+/g, '')}` }, gr.label),
      node('ul', {}, ...gr.items.map((l) => node('li', {}, extLink(l)))),
      /download/i.test(gr.label) ? node('p', { class: 'note' }, 'Files are uploaded by the organiser and open from Chess-Results in a new tab.') : ''));
  }
  el.list.append(node('div', { class: 'pl-page info-page' }, ...kids));
  applyWidths(el.list);
}

/** The saved player's name as written in the loaded tournament data, or null when they are not in it. */
function myNameHere() {
  if (!getMe() || !data) return null;
  const names = data.boards ? data.boards.flatMap((b) => [b.white, b.black])
    : data.rows && data.nameCol >= 0 ? data.rows.map((r) => r[data.nameCol]) : [];
  const n = names.find((x) => x && isMe({ name: x }));
  return n ? n.replace(/,\s*$/, '').trim() : null;
}
function syncMeFilter() {
  const mine = current.player || current.compare ? null : myNameHere();
  el.meFilter.hidden = !mine;
  el.meFilter.dataset.name = mine ?? '';
  const on = !!mine && filterValue() === mine;
  el.meFilter.setAttribute('aria-pressed', String(on));
  el.meFilter.title = on ? 'Show everyone again' : `Show only ${mine ?? 'you'}`;
}
function syncMyCareer() {
  const me = getMe();
  el.myCareer.hidden = !me;
  if (me) { el.myCareer.href = careerHref(me.key); el.myCareer.title = `Your career: ${me.name}`; el.myCareer.setAttribute('aria-label', `Your career (${me.name})`); }
}

// ---------- "next round is out" badge on the Info tab ----------
// While a tournament is running, the newest published round whose results are still coming in is shown
// as a number on Info. Known from the pairings page in view, else from one background fetch per tournament.
const liveRound = new Map(); // id -> { round, pending }
function showInfoBadge(id) {
  const b = $('info-badge');
  const v = id === current.tournament ? liveRound.get(id) : null;
  const on = fabMode === 'info' && !!(v && v.pending > 0);
  b.hidden = !on;
  b.textContent = on ? String(v.round) : '';
  if (fabMode === 'info') {
    const label = on ? `Tournament info. Round ${v.round} pairings are out` : 'Tournament info';
    el.fab.setAttribute('aria-label', label); el.fab.title = label;
  }
}

// ---------- round button beside the tabs: Info on Pairings/Standings, player search on Players, tournament search on Info ----------
const FAB = {
  info: { label: 'Tournament info', paths: [['circle', { cx: 12, cy: 12, r: 9.2 }], ['path', { d: 'M12 11v5.5M12 7.6v.2' }]] },
  psearch: { label: 'Find a player in all tournaments', paths: [['path', { d: 'M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8' }], ['path', { d: 'M3 21a7 7 0 0 1 10.5-6' }], ['circle', { cx: 17.5, cy: 16.5, r: 2.7 }], ['path', { d: 'm21.2 20.2-1.8-1.8' }]] },
  tsearch: { label: 'Find another tournament', paths: [['circle', { cx: 11, cy: 11, r: 7 }], ['path', { d: 'm20 20-3.6-3.6' }]] },
};
let fabMode = null;
function syncFab(view) {
  const mode = view === 'details' ? 'tsearch' : view === 'players' ? 'psearch' : 'info';
  if (mode === fabMode) return;
  fabMode = mode;
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({ class: 'ic', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' })) svg.setAttribute(k, v);
  for (const [tag, attrs] of FAB[mode].paths) { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v)); svg.append(n); }
  $('fab-icon').replaceChildren(svg);
  el.fab.dataset.mode = mode;
  el.fab.setAttribute('aria-label', FAB[mode].label); el.fab.title = FAB[mode].label;
  showInfoBadge(current.tournament);
}
function openInfo() {
  if (!current.tournament || (current.view === 'details' && !current.player && !current.compare)) return;
  load(current.tournament, current.round, 'details', { url: 'push', focus: true });
  window.scrollTo({ top: 0 });
}
el.fab.addEventListener('click', () => {
  if (fabMode === 'info') openInfo();
  else if (fabMode === 'psearch') { history.pushState({}, '', searchHref()); route('none'); window.scrollTo({ top: 0 }); }
  else openFinder();
});
// The tournament name opens its Info page.
el.name.addEventListener('click', openInfo);
el.name.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openInfo(); } });

async function updateInfoBadge(id, d, view, round) {
  // The pairings pages list every round with pairings (the standings can lag a round behind).
  const count = (p) => (p.boards ?? []).filter((b) => b.kind === 'pending').length;
  const newest = (p) => (p?.rounds?.length ? Math.max(...p.rounds) : null);
  let last = newest(d);
  if (!last) { showInfoBadge(id); return; }
  const known = liveRound.get(id);
  if (view === 'pairings' && d.boards && round === last) {
    liveRound.set(id, { round: last, pending: count(d) });
  } else if (!known || known.round < last) {
    try {
      let p = await fetchData('pairings', id, last);
      if (newest(p) > last) { last = newest(p); p = await fetchData('pairings', id, last); }
      liveRound.set(id, { round: last, pending: count(p) });
    } catch { liveRound.set(id, { round: last, pending: 0 }); }
  }
  showInfoBadge(id);
}

function renderBoards() {
  el.list.replaceChildren();
  el.clearFilter.hidden = !filterValue();
  syncMeFilter();
  if (!data) return;
  if (current.compare) return data.a ? renderCompare() : undefined;
  if (current.player) return renderPlayer();
  const q = norm(filterValue());
  ({ ranking: renderRanking, players: renderPlayers, details: renderDetails }[current.view] ?? renderPairings)(q);
}

function fillRounds(list, selected, missing) {
  rounds = list;
  el.select.replaceChildren(...list.map((r) => node('option', { value: r }, `Round ${r}`)));
  if (missing && !list.includes(missing)) {
    el.select.prepend(node('option', { value: '', disabled: '', selected: '' }, `Round ${missing} (not available)`));
  } else {
    el.select.value = String(selected);
  }
  const shown = missing && !list.includes(missing) ? [...list, missing].sort((x, y) => x - y) : list;
  el.pills.replaceChildren(...shown.map((r) => {
    const here = r === (missing ?? selected);
    const b = node('button', { type: 'button', class: `pill${here ? ' on' : ''}${list.includes(r) ? '' : ' na'}`, 'data-round': r,
      'aria-label': `Round ${r}${list.includes(r) ? '' : ' (not available)'}` }, node('span', { class: 'pl', 'aria-hidden': 'true' }, 'RD'), String(r));
    if (here) b.setAttribute('aria-current', 'true');
    return b;
  }));
  requestAnimationFrame(() => el.pills.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'center' }));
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

/** "Last updated" = when this app fetched the page from Chess-Results (the tooltip says so). */
function showUpdated(at) {
  const t = new Date(at);
  el.retrieved.textContent = Number.isNaN(t.getTime()) ? '' : `Last updated: ${t.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`;
  el.retrieved.title = 'When Hall of Heroes last fetched this page from Chess-Results';
}

/** Status chip and one meta line in the tournament card (only facts the page itself shows). */
function setHero(d, view, round) {
  const chip = (txt, live) => { el.tStatus.hidden = !txt; el.tStatus.textContent = txt; el.tStatus.classList.toggle('live', !!live); };
  const meta = [];
  if (d?.rounds?.length) meta.push(`${d.rounds.length} round${d.rounds.length === 1 ? '' : 's'} published`);
  if (!d) { chip(''); el.tMeta.textContent = ''; return; }
  if (view === 'pairings' && d.boards) {
    const pending = d.boards.filter((b) => b.kind === 'pending').length;
    chip(pending ? `Round ${round} · ${pending} to finish` : `Round ${round} · complete`, pending > 0);
    meta.push(`${d.boards.length} boards`);
  } else if (view === 'ranking') chip(`After round ${round}`);
  else chip('');
  el.tMeta.textContent = meta.join(' · ');
}

const sourceHref = (id, round, view) => (view === 'details' ? buildDetailsUrl(id) : buildSourceUrl(id, round, apiView(view)));

function updateChrome(id, round, view, player, compare) {
  const sub = !!(player || compare);
  el.view.hidden = false;
  el.source.href = player ? buildPlayerUrl(id, player) : sourceHref(id, round, compare ? 'pairings' : view);
  el.copyStatus.textContent = '';
  for (const t of el.tabs) t.setAttribute('aria-pressed', String(sub ? t.dataset.view === 'players' : t.dataset.view === view));
  syncFab(sub && view !== 'pairings' && view !== 'ranking' ? 'players' : view);
  // On a profile or comparison the round and tournament pickers don't apply; offer a way back instead.
  el.roundNav.hidden = sub || view === 'details' || view === 'players';
  // Refresh, copy link, Chess-Results link, status and counts live on the Info page only.
  $('t-tools').hidden = sub || view !== 'details';
  el.back.hidden = !sub;
  el.backLabel.replaceChildren('Back', node('span', { class: 'more' }, view === 'players' ? ' to players' : view === 'details' ? ' to details' : ` to ${view === 'ranking' ? 'standings after' : 'round'} ${round}`));
  if (sub) el.sibWrap.hidden = true;
}

const MESSAGES = {
  tournament_not_found: ['err', 'Tournament not found. Check the ID or link and try again.'],
  not_published: ['warn', null],
  details_hidden: ['warn', null],
  unsupported_format: ['warn', null],
  upstream_timeout: ['err', 'Chess-Results took too long to respond. Please try again in a moment.'],
  player_not_found: ['err', 'Player not found in this tournament.'],
};
const NOT_AVAILABLE = ['not_published', 'round_not_found'];

// The Players list comes from the standings. While a round is being played its standings are not out yet,
// so fall back to the newest standings that are (the round in the link stays as it is).
async function playersData(id, round, signal) {
  try {
    return await fetchData(apiView('players'), id, round, signal);
  } catch (e) {
    const code = e instanceof ApiError ? e.code : null;
    const have = (e.data?.rounds ?? []).filter((r) => r < round);
    if (!NOT_AVAILABLE.includes(code) || !have.length) throw e;
    return fetchData(apiView('players'), id, Math.max(...have), signal);
  }
}

// ---------- load ----------
async function load(id, round, view, { url = 'push', focus = false, fallbackRound = null, player = null, compare = null } = {}) {
  if (compare) player = null;
  current = { tournament: id, round, view, player, compare };
  setUrl(id, round, view, url, { player, compare });
  // Leaving a comparison stops its background checks of other tournaments.
  if (ch && ch.key !== compareKey(id, compare)) ch.ctrl?.abort();
  document.title = compare ? `Compare players ${compare.a} and ${compare.b} · ${id} · Hall of Heroes`
    : player ? `Player ${player} · ${id} · Hall of Heroes` : `${view === 'ranking' ? 'Standings' : view === 'players' ? 'Players' : view === 'details' ? 'Details' : 'Round'}${view === 'details' || view === 'players' ? '' : ` ${round}`} · ${id} · Hall of Heroes`;
  el.input.value = id;
  showTournamentError('');
  updateChrome(id, round, view, player, compare);
  const mine = ++seq;
  controller?.abort();
  controller = new AbortController();
  el.list.replaceChildren();
  el.retrieved.textContent = '';
  el.filterWrap.hidden = true;
  el.refresh.disabled = true;
  setStatus(compare ? 'Loading both players…' : player ? 'Loading player…' : view === 'ranking' ? 'Loading standings…' : view === 'players' ? 'Loading players…' : view === 'details' ? 'Loading details…' : 'Loading pairings…');

  try {
    const d = compare ? await fetchPair(id, compare, controller.signal)
      : player ? await fetchData('player', id, player, controller.signal)
        : view === 'players' ? await playersData(id, round, controller.signal)
          : await fetchData(apiView(view), id, round, controller.signal);
    if (mine !== seq) return;
    data = d;
    el.name.textContent = d.tournament.name || id;
    if (player || compare) {
      setHero(null);
      document.title = compare
        ? `${d.a.player.name} vs ${d.b.player.name} · ${d.tournament.name || id} · Hall of Heroes`
        : `${d.player.name} · ${d.tournament.name || id} · Hall of Heroes`;
      renderBoards();
      if (compare) loadCompareHistory(id, compare);
      else loadPlayerTournaments(id, player);
      showUpdated(d.retrievedAt);
      return;
    }
    document.title = `${d.tournament.name || id} · ${view === 'ranking' ? `Standings after ${round}` : view === 'players' ? 'Players' : view === 'details' ? 'Details' : `Round ${round}`} · Hall of Heroes`;
    fillRounds(d.rounds, round);
    fillSiblings(d.siblings, id);
    setHero(d, view, round);
    el.filterWrap.hidden = view === 'details';
    renderBoards();
    if (view === 'details') loadTournamentStats(id);
    updateInfoBadge(id, d, view, round);
    showUpdated(d.retrievedAt);
  } catch (e) {
    if (e?.name === 'AbortError' || mine !== seq) return;
    const code = e instanceof ApiError ? e.code : 'upstream_error';
    if (fallbackRound && fallbackRound !== round && NOT_AVAILABLE.includes(code)) {
      return load(id, fallbackRound, view, { url: 'replace', focus, fallbackRound: null });
    }
    data = null;
    setHero(null);
    const t = e.data?.tournament;
    el.name.textContent = t?.name || id;
    if (e.data?.siblings && !player && !compare) fillSiblings(e.data.siblings, id);
    if (player || compare) { /* round controls are hidden on a profile or comparison */ } else if (t && e.data.rounds) fillRounds(e.data.rounds, round, round);
    else { rounds = []; el.select.replaceChildren(node('option', { value: '' }, `Round ${round}`)); el.prev.disabled = el.next.disabled = true; }
    const [tone, fixed] = MESSAGES[code] ?? ['err', null];
    let msg = fixed ?? e.message;
    if (code === 'not_published' && e.data?.rounds?.length) msg += ` Available rounds: ${e.data.rounds.join(', ')}.`;
    if (code === 'unsupported_format') msg = `Unsupported tournament format. ${msg}`;
    if (code === 'tournament_not_found') { el.view.hidden = true; showTournamentError(msg); setStatus(''); }
    else setStatus(msg, tone);
    if (code === 'details_hidden') {
      // Same button as on Chess-Results; pressing it here is the person's own request to see the details.
      const btn = node('button', { type: 'button', class: 'primary show-details' }, 'Show tournament details');
      btn.addEventListener('click', () => { markDetailsShown(id); load(id, round, view, { url: 'none', player, compare, focus: true }); });
      el.list.replaceChildren(node('div', { class: 'gate' },
        node('p', { class: 'note' }, 'Chess-Results keeps finished tournaments (ended more than 5 days ago) behind this button to reduce automatic scanning. Press it once to load this tournament for your visit.'), btn));
    }
  } finally {
    if (mine === seq) el.refresh.disabled = false;
    if (focus && mine === seq) el.results.focus({ preventScroll: false });
  }
}

// ---------- startup / routing ----------
function route(urlMode) {
  formOpen = false;
  const sp = new URLSearchParams(location.search);
  playersMode = isPlayersUrl(sp);
  document.body.classList.toggle('pl-mode', playersMode);
  syncForm();
  if (playersMode) {
    seq++; controller?.abort(); ch?.ctrl?.abort();
    showPlayers(sp);
    return;
  }
  hidePlayers();
  const { rawTournament, rawRound, rawPlayer, rawCompare, view, q } = readUrl();
  el.filter.value = q;
  el.clearFilter.hidden = !q;
  if (rawTournament === null) {
    seq++; controller?.abort(); ch?.ctrl?.abort(); data = null;
    el.view.hidden = true; el.filterWrap.hidden = true; el.list.replaceChildren();
    el.retrieved.textContent = ''; setStatus('');
    el.input.value = ''; showTournamentError('');
    document.title = 'Hall of Heroes';
    return;
  }
  const id = normalizeTournamentId(rawTournament);
  if (!id) {
    el.view.hidden = true; el.list.replaceChildren(); setStatus('');
    el.input.value = rawTournament;
    formOpen = true; syncForm();
    showTournamentError('Invalid tournament. Use an ID like tnr1550738 or a chess-results.com link.');
    return;
  }
  const round = rawRound === null || rawRound === '' ? 1 : parseRound(rawRound);
  if (!round) {
    el.view.hidden = false; el.name.textContent = id; el.list.replaceChildren(); el.filterWrap.hidden = true;
    el.input.value = id; showTournamentError('');
    el.source.href = sourceHref(id, 1, view);
    for (const t of el.tabs) t.setAttribute('aria-pressed', String(t.dataset.view === view));
    fillRounds([], 1);
    setStatus(`Invalid round “${rawRound}”. Round must be a positive whole number.`, 'err');
    return;
  }
  const invalid = (msg) => {
    seq++; controller?.abort(); ch?.ctrl?.abort(); data = null;
    el.view.hidden = false; el.name.textContent = id; el.list.replaceChildren(); el.filterWrap.hidden = true;
    el.retrieved.textContent = ''; el.input.value = id; showTournamentError('');
    setStatus(msg, 'err');
  };
  let compare = null;
  if (rawCompare !== null) {
    compare = parseComparePair(rawCompare);
    if (!compare) return invalid(`Invalid comparison “${rawCompare}”. Use two different player numbers, like 24-1.`);
  }
  let player = null;
  if (rawPlayer !== null && !compare) {
    player = parsePlayerNo(rawPlayer);
    if (!player) return invalid(`Invalid player “${rawPlayer}”. Player must be a positive whole number.`);
  }
  load(id, round, view, { url: rawRound === null ? 'replace' : urlMode, player, compare });
}

// ---------- advanced tournament search ----------
const adv = {
  box: $('adv'), chips: $('s-chips'), loc: $('s-location'), from: $('s-from'), to: $('s-to'),
  country: $('s-country'), state: $('s-state'), go: $('s-go'), reset: $('s-reset'), status: $('s-status'), list: $('s-results'), filter: $('s-filter'),
};
const two = (n) => String(n).padStart(2, '0');
const isoDay = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
/** Tournaments ending from 15 days ago to 15 days ahead, in the visitor's local time. */
function defaultDateRange() {
  const now = new Date();
  const y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
  return { from: isoDay(new Date(y, m, d - 15)), to: isoDay(new Date(y, m, d + 15)) };
}
function resetSearchFields() {
  const r = defaultDateRange();
  adv.loc.value = '';
  adv.from.value = r.from; adv.to.value = r.to;
  adv.country.value = SEARCH_DEFAULTS.country; adv.state.value = SEARCH_DEFAULTS.state;
}

const COUNTRY_NAMES = { IND: 'India', USA: 'USA', ENG: 'England', GER: 'Germany', FRA: 'France', ESP: 'Spain', UAE: 'UAE', SGP: 'Singapore' };
const shortDay = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '');
/** One chip per filter: filled when it has a value, dashed "+ …" when it does not. Tapping a chip opens the filter fields. */
function renderChips() {
  const from = shortDay(adv.from.value), to = shortDay(adv.to.value);
  const country = adv.country.value.trim().toUpperCase();
  const chips = [
    ['s-from', from || to ? `Ends ${from || '…'} – ${to || '…'}` : '', 'Dates'],
    ['s-country', country ? COUNTRY_NAMES[country] || country : '', 'Country'],
    ...(!country || country === 'IND' ? [['s-state', adv.state.value.trim(), 'State']] : []),
    ['s-location', adv.loc.value.trim(), 'Location'],
  ];
  adv.chips.replaceChildren(...chips.map(([field, value, label]) => node('button', {
    type: 'button', class: `s-chip${value ? ' on' : ''}`, 'data-field': field, 'aria-expanded': String(!adv.box.hidden), 'aria-controls': 'adv',
    'aria-label': value ? `${label}: ${value}. Change filters` : `Add ${label.toLowerCase()} filter`,
  }, value || `+ ${label}`)));
}
adv.chips.addEventListener('click', (ev) => {
  const c = ev.target.closest('button[data-field]');
  if (!c) return;
  adv.box.hidden = false; renderChips();
  $(c.dataset.field).focus();
});
resetSearchFields(); renderChips();
adv.reset.addEventListener('click', () => { resetSearchFields(); renderChips(); });
let searchedOnce = false;
function autoSearch() { if (!searchedOnce && !el.form.hidden) runSearch(); }

/** The search list sometimes runs an organiser note into the (already shortened) name: "… BLITZOrganised by". */
function cleanTournamentName(name) {
  return String(name || '').replace(/(?:organi[sz]\w*|presented)(?:\s+b\w*)?\s*$/i, '').replace(/[\s\-–,:]+$/, '').trim();
}

/**
 * The source cuts long names, so sibling tournaments (e.g. Under 9 / Under 11 events) can look identical.
 * Append the first detail that tells duplicates apart: time control, then dates, then size, then the ID.
 */
function disambiguate(list) {
  const base = list.map((t) => cleanTournamentName(t.name) || t.id);
  const out = base.slice();
  const dupes = () => { const c = new Map(); out.forEach((n) => c.set(n, (c.get(n) || 0) + 1)); return (i) => c.get(out[i]) > 1; };
  const steps = [
    (t) => (t.timeControl || '').slice(0, 40),
    (t) => (t.from ? fmtDate(t.from) : ''),
    (t) => (Number(t.players) > 0 ? `${t.players} players` : ''),
    (t) => t.id,
  ];
  for (const step of steps) {
    const isDup = dupes();
    list.forEach((t, i) => {
      if (!isDup(i)) return;
      const extra = step(t);
      if (extra && !out[i].includes(extra)) out[i] = `${out[i]} — ${extra}`;
    });
  }
  return out;
}

/** A short category tag from a tournament name (time control or section), when the name states one. */
function categoryOf(name) {
  const n = String(name || '');
  const br = /^\s*\[([^\]]{1,16})\]/.exec(n);
  if (br) {
    const inner = br[1].trim();
    const k = /blitz|rapid|classical|standard/i.exec(inner);
    const u = /(?:u|under)[\s-]?(\d{1,2})|below\s*\d+/i.exec(inner);
    return { kind: k ? (k[0].toLowerCase() === 'standard' ? 'classical' : k[0].toLowerCase()) : u && u[1] ? 'age' : 'open',
      label: u && u[1] ? `U-${u[1]}` : inner.toUpperCase() };
  }
  const m = /\b(blitz|rapid|classical|standard)/i.exec(n);
  if (m) return { kind: m[1].toLowerCase() === 'standard' ? 'classical' : m[1].toLowerCase(), label: m[1].toUpperCase() };
  const u = /\b(?:u|under)[\s-]?(\d{1,2})\b/i.exec(n);
  if (u) return { kind: 'age', label: `U-${u[1]}` };
  const o = /\b(open|women|girls|boys|veterans?|seniors?)\b/i.exec(n);
  if (o) return { kind: 'open', label: o[1].toUpperCase() };
  return null;
}

let searchCtl = null;
async function runSearch() {
  searchedOnce = true;
  const name = parseTournamentInput(el.input.value) ? '' : el.input.value;
  const v = validateSearch({ name, location: adv.loc.value, from: adv.from.value, to: adv.to.value, country: adv.country.value, state: adv.state.value });
  adv.list.replaceChildren();
  adv.filter.replaceChildren();
  if (!v.ok) { adv.status.textContent = v.message; return; }
  searchCtl?.abort();
  searchCtl = new AbortController();
  adv.go.disabled = true;
  adv.status.textContent = 'Searching Chess-Results… this can take a few seconds.';
  try {
    const d = await searchTournaments(v.value, searchCtl.signal);
    const n = d.tournaments.length;
    const notes = [];
    if (!n) notes.push('No tournaments matched. Try a wider date range or fewer filters.');
    else notes.push(`${n} tournament${n === 1 ? '' : 's'} · tap one to open its pairings`);
    if (d.truncated) notes.push('· search limit reached, narrow the dates to see all');
    adv.status.textContent = notes.join(' ');
    const labels = disambiguate(d.tournaments);
    const rows = new Map();
    d.tournaments.forEach((t, i) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button'; b.className = 's-item';
      const end = /^\d{4}-\d{2}-\d{2}$/.test(t.to || '') ? new Date(`${t.to}T00:00:00Z`) : null;
      const date = node('span', { class: 's-date', 'aria-hidden': 'true' },
        node('span', { class: 'mon' }, end ? end.toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' }).toUpperCase() : '—'),
        node('span', { class: 'day' }, end ? String(end.getUTCDate()) : ''));
      const cat = categoryOf(t.name);
      const when = t.from && t.to && t.from !== t.to ? `${fmtDate(t.from)} – ${fmtDate(t.to)}` : fmtDate(t.to || t.from);
      const body = node('span', { class: 's-body' },
        node('span', { class: 's-title' }, cat ? node('span', { class: `s-tag t-${cat.kind}` }, cat.label) : '', node('span', { class: 's-name' }, cat ? labels[i].replace(/^\s*\[[^\]]{1,16}\]\s*/, '') : labels[i])),
        node('span', { class: 's-meta' }, [t.location || t.state, Number(t.rounds) > 0 ? `${t.rounds} rounds` : '', Number(t.players) > 0 ? `${t.players} players` : ''].filter(Boolean).join(' · ')));
      b.setAttribute('aria-label', `${labels[i]}, ends ${when || 'date not listed'}${t.location ? `, ${t.location}` : ''}`);
      b.append(date, body, icon('m9 6 6 6-6 6'));
      b.title = t.id;
      b.addEventListener('click', () => { formOpen = false; syncForm(); el.input.value = t.id; load(t.id, 1, 'pairings', { url: 'push', focus: true }); });
      li.append(b);
      rows.set(t, li);
      adv.list.append(li);
    });
    // Narrow the results without a new search: name or place, live / upcoming / finished, year.
    if (n >= FILTER_MIN) {
      adv.filter.replaceChildren(tournamentFilterBar(d.tournaments, (t) => ({ name: t.name, place: [t.location, t.state].filter(Boolean).join(' '), start: t.from, end: t.to }),
        (items) => adv.list.replaceChildren(...items.map((t) => rows.get(t)))));
    }
  } catch (e) {
    if (e?.name !== 'AbortError') adv.status.textContent = e instanceof ApiError ? e.message : 'Search failed. Try again.';
  } finally {
    adv.go.disabled = false;
  }
}
adv.go.addEventListener('click', () => { adv.box.hidden = true; renderChips(); runSearch(); });
adv.box.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target.tagName === 'INPUT' && ev.target !== el.input) { ev.preventDefault(); runSearch(); } });

// The player filter is deliberately NOT cleared when tournament, round or page changes.
el.form.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const parsed = parseTournamentInput(el.input.value);
  if (!parsed) {
    // Anything that is not a link or ID is a tournament name to search for.
    if (/^\s*tnr|chess-results|https?:/i.test(el.input.value)) {
      showTournamentError('Invalid input. Enter an ID like tnr1550738 or paste a chess-results.com tournament link.');
      el.input.focus();
      return;
    }
    showTournamentError('');
    runSearch();
    return;
  }
  formOpen = false; syncForm();
  load(parsed.id, parsed.round ?? 1, current.view, { url: 'push', focus: true });
});
el.pills.addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-round]');
  const r = b && parseRound(b.dataset.round);
  if (r && current.tournament && r !== current.round) load(current.tournament, r, current.view, { url: 'push' });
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
    if (current.tournament && (current.player || current.compare || t.dataset.view !== current.view)) load(current.tournament, current.round, t.dataset.view, { url: 'push' });
  });
}
el.back.addEventListener('click', () => {
  if (current.tournament) load(current.tournament, current.round, current.view, { url: 'push', focus: true });
});
// Player links are real links (open in new tab works); a plain click navigates in place.
el.list.addEventListener('click', (ev) => {
  if (ev.target.closest('#pt-retry')) { pt = null; loadPlayerTournaments(current.tournament, current.player); return; }
  if (ev.target.closest('#ch-retry')) { ch = null; loadCompareHistory(current.tournament, current.compare); return; }
  if (ev.target.closest('#ch-more')) { checkShared(compareKey(current.tournament, current.compare)); return; }
  const cmp = ev.target.closest('a[data-compare]');
  if (cmp && ev.button === 0 && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
    const pair = parseComparePair(cmp.dataset.compare);
    if (!pair || !current.tournament) return;
    ev.preventDefault();
    load(current.tournament, current.round, current.view, { url: 'push', focus: true, compare: pair });
    window.scrollTo({ top: 0 });
    return;
  }
  // Links from the player screens' parts (data-pl) used on tournament pages navigate in place too.
  const internal = ev.target.closest('a[data-internal]') ?? (ev.target.closest('#pl-view') ? null : ev.target.closest('a[data-pl]'));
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
el.refresh.addEventListener('click', () => current.tournament && (ts = null, liveRound.delete(current.tournament), true) && load(current.tournament, current.round, current.view, { url: 'none', player: current.player, compare: current.compare }));
el.filter.addEventListener('input', () => {
  renderBoards();
  if (current.tournament) setUrl(current.tournament, current.round, current.view, 'replace');
});
el.meFilter.addEventListener('click', () => {
  const mine = el.meFilter.dataset.name;
  if (!mine) return;
  el.filter.value = filterValue() === mine ? '' : mine;
  renderBoards();
  if (current.tournament) setUrl(current.tournament, current.round, current.view, 'replace');
});
el.myCareer.addEventListener('click', (ev) => {
  if (ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
  ev.preventDefault();
  history.pushState({}, '', el.myCareer.href); route('none'); window.scrollTo({ top: 0 });
});
// The player screens redraw themselves when their toggle is pressed; tournament pages redraw here (also for changes made in another tab).
onMeChange(() => { syncMyCareer(); if (!playersMode) renderBoards(); if (!homeEl.hidden) { showHome(); window.scrollTo({ top: 0 }); } });
syncMyCareer();
el.clearFilter.addEventListener('click', () => {
  el.filter.value = '';
  renderBoards();
  if (current.tournament) setUrl(current.tournament, current.round, current.view, 'replace');
  el.filter.focus();
});
el.copy.addEventListener('click', async () => {
  if (!current.tournament) return;
  const link = urlFor(current.tournament, current.round, current.view, filterValue(), { player: current.player, compare: current.compare }).href;
  try {
    await navigator.clipboard.writeText(link);
    el.copyStatus.textContent = 'Link copied.';
  } catch {
    el.copyStatus.textContent = 'Copy failed. Link: ';
    el.copyStatus.append(node('a', { href: link }, link));
  }
});
initPlayers({ root: $('pl-view'), navigate: () => route('none') });
initHome({ root: homeEl, openFinder });
// The logo goes home (your tournaments, or the welcome search).
$('home-link').addEventListener('click', (ev) => {
  if (ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
  ev.preventDefault();
  if (location.search) history.pushState({}, '', location.pathname);
  route('none'); window.scrollTo({ top: 0 });
});
homeEl.addEventListener('click', (ev) => {
  const a = ev.target.closest('a[data-pl]');
  if (!a || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
  ev.preventDefault();
  history.pushState({}, '', a.href); route('none'); window.scrollTo({ top: 0 });
});
$('find-player').addEventListener('click', () => { history.pushState({}, '', searchHref()); route('none'); window.scrollTo({ top: 0 }); });
window.addEventListener('popstate', () => route('none'));
route('replace');
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {}));
}
