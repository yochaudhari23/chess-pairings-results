import './style.css';
import { normalizeTournamentId, parseRound, parseTournamentInput } from '../shared/ids.js';
import { buildSourceUrl } from '../shared/source.js';
import { fetchPairings, ApiError } from './api.js';

const $ = (id) => document.getElementById(id);
const el = {
  form: $('tournament-form'), input: $('tournament-input'), tErr: $('tournament-error'), example: $('example'),
  view: $('view'), name: $('t-name'), select: $('round-select'), prev: $('prev'), next: $('next'),
  refresh: $('refresh'), copy: $('copy'), copyStatus: $('copy-status'), source: $('source-link'),
  results: $('results'), filterWrap: $('filter-wrap'), filter: $('filter'), status: $('status'),
  list: $('board-list'), retrieved: $('retrieved'),
};

const EXAMPLE_ID = 'tnr1550738';
let current = { tournament: null, round: 1 };
let data = null; // last successful payload for the current view
let rounds = [];
let seq = 0;
let controller = null;

// ---------- URL state ----------
function readUrl() {
  const p = new URLSearchParams(location.search);
  const t = p.get('tournament');
  const r = p.get('round');
  return { rawTournament: t, rawRound: r };
}
function urlFor(id, round) {
  const u = new URL(location.href);
  u.search = '';
  u.hash = '';
  u.searchParams.set('tournament', id);
  u.searchParams.set('round', String(round));
  return u;
}
function setUrl(id, round, mode) {
  const u = urlFor(id, round);
  if (u.href === location.href || mode === 'none') return;
  history[mode === 'push' ? 'pushState' : 'replaceState']({ id, round }, '', u);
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

function norm(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

function resultBlock(b) {
  return [
    node('span', { class: 'score' }, resultText(b)),
    node('span', { class: `chip k-${b.kind}` }, KIND_LABEL[b.kind] ?? 'Result'),
    ...(b.kind === 'played' && b.note ? [node('span', { class: 'note' }, b.note)] : b.kind === 'played' ? [] : [node('span', { class: 'note' }, b.note || '')]),
  ];
}

function renderBoards() {
  el.list.replaceChildren();
  if (!data) return;
  const q = norm(el.filter.value.trim());
  const boards = q ? data.boards.filter((b) => norm(`${b.white} ${b.black}`).includes(q)) : data.boards;

  const total = data.boards.length;
  setStatus(
    q ? `Showing ${boards.length} of ${total} boards for “${el.filter.value.trim()}”.` : `Round ${data.round}: ${total} board${total === 1 ? '' : 's'}.`,
    boards.length || !q ? '' : 'warn',
  );
  if (!boards.length) return;

  const cards = node('ul', { class: 'cards', 'aria-label': `Round ${data.round} boards` });
  for (const b of boards) {
    cards.append(node('li', { class: 'card' },
      node('div', { class: 'bo' }, `Board ${b.board}`),
      node('dl', {},
        node('dt', {}, 'White'), node('dd', {}, displayName(b.white)),
        node('dt', {}, 'Black'), node('dd', {}, displayName(b.black))),
      node('div', { class: 'res' }, ...resultBlock(b))));
  }

  const table = node('table', { class: 'board-table' },
    node('caption', { class: 'sr' }, `Round ${data.round} pairings and results`),
    node('thead', {}, node('tr', {}, ...['Board', 'White', 'Result', 'Black'].map((h) => node('th', { scope: 'col' }, h)))),
    node('tbody', {}, ...boards.map((b) => node('tr', {},
      node('th', { scope: 'row' }, b.board),
      node('td', {}, displayName(b.white)),
      node('td', { class: 'r' }, ...resultBlock(b)),
      node('td', {}, displayName(b.black))))));
  el.list.append(cards, table);
}

function fillRounds(list, selected, missing) {
  rounds = list;
  el.select.replaceChildren(...list.map((r) => node('option', { value: r }, `Round ${r}`)));
  if (missing && !list.includes(missing)) {
    const o = node('option', { value: '', disabled: '', selected: '' }, `Round ${missing} (not available)`);
    el.select.prepend(o);
  } else {
    el.select.value = String(selected);
  }
  const idx = list.indexOf(selected);
  el.prev.disabled = idx <= 0 && !(missing && list.length && missing > Math.min(...list));
  el.next.disabled = !list.length || (idx >= 0 ? idx >= list.length - 1 : !(missing && missing < Math.max(...list)));
}

function updateChrome(id, round) {
  el.view.hidden = false;
  el.source.href = buildSourceUrl(id, round);
  el.copyStatus.textContent = '';
}

const MESSAGES = {
  invalid_input: ['err', null],
  tournament_not_found: ['err', 'Tournament not found. Check the ID or link and try again.'],
  round_not_found: ['err', null],
  not_published: ['warn', null],
  unsupported_format: ['warn', null],
  upstream_error: ['err', null],
  upstream_timeout: ['err', 'Chess-Results took too long to respond. Please try again in a moment.'],
  network: ['err', null],
  config: ['err', null],
};

// ---------- load ----------
async function load(id, round, { url = 'push', focus = false } = {}) {
  current = { tournament: id, round };
  setUrl(id, round, url);
  document.title = `Round ${round} · ${id} · Chess Pairings & Results`;
  el.input.value = id;
  showTournamentError('');
  updateChrome(id, round);
  const mine = ++seq;
  controller?.abort();
  controller = new AbortController();
  el.list.replaceChildren();
  el.retrieved.textContent = '';
  el.filterWrap.hidden = true;
  el.refresh.disabled = true;
  setStatus('Loading pairings…');

  try {
    const d = await fetchPairings(id, round, controller.signal);
    if (mine !== seq) return;
    data = d;
    el.name.textContent = d.tournament.name || id;
    document.title = `${d.tournament.name || id} · Round ${round} · Chess Pairings & Results`;
    fillRounds(d.rounds, round);
    el.filterWrap.hidden = false;
    renderBoards();
    el.retrieved.textContent = `Data retrieved from Chess-Results at ${new Date(d.retrievedAt).toLocaleString()}. This is when this site fetched it, not when results were published.${d.sourceNote ? ` ${d.sourceNote}.` : ''}`;
  } catch (e) {
    if (e?.name === 'AbortError' || mine !== seq) return;
    data = null;
    const code = e instanceof ApiError ? e.code : 'upstream_error';
    const t = e.data?.tournament;
    el.name.textContent = t?.name || id;
    if (t && e.data.rounds) fillRounds(e.data.rounds, round, round);
    else { rounds = []; el.select.replaceChildren(node('option', { value: '' }, `Round ${round}`)); el.prev.disabled = el.next.disabled = true; }
    const [tone, fixed] = MESSAGES[code] ?? ['err', null];
    let msg = fixed ?? e.message;
    if (code === 'not_published' && e.data?.rounds?.length) msg += ` Available rounds: ${e.data.rounds.join(', ')}.`;
    if (code === 'unsupported_format') msg = `Unsupported tournament format. ${msg}`;
    if (code === 'tournament_not_found') { el.view.hidden = true; showTournamentError(msg); setStatus(''); }
    else setStatus(msg, tone);
  } finally {
    if (mine === seq) el.refresh.disabled = false;
  }
  if (focus && mine === seq) el.results.focus({ preventScroll: false });
}

// ---------- startup / routing ----------
function route(urlMode) {
  const { rawTournament, rawRound } = readUrl();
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
    el.source.href = buildSourceUrl(id, 1);
    fillRounds([], 1);
    setStatus(`Invalid round “${rawRound}”. Round must be a positive whole number.`, 'err');
    return;
  }
  load(id, round, { url: rawRound === null ? 'replace' : urlMode });
}

el.form.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const parsed = parseTournamentInput(el.input.value);
  if (!parsed) {
    showTournamentError('Invalid input. Enter an ID like tnr1550738 or paste a chess-results.com tournament link.');
    el.input.focus();
    return;
  }
  el.filter.value = '';
  load(parsed.id, parsed.round ?? 1, { url: 'push', focus: true });
});
el.example.addEventListener('click', () => {
  el.input.value = EXAMPLE_ID;
  el.filter.value = '';
  load(EXAMPLE_ID, 1, { url: 'push', focus: true });
});
el.select.addEventListener('change', () => {
  const r = parseRound(el.select.value);
  if (r && current.tournament) { el.filter.value = ''; load(current.tournament, r, { url: 'push' }); }
});
const step = (d) => {
  const list = rounds;
  const next = d < 0 ? [...list].reverse().find((r) => r < current.round) : list.find((r) => r > current.round);
  if (next && current.tournament) { el.filter.value = ''; load(current.tournament, next, { url: 'push' }); }
};
el.prev.addEventListener('click', () => step(-1));
el.next.addEventListener('click', () => step(1));
el.refresh.addEventListener('click', () => current.tournament && load(current.tournament, current.round, { url: 'none' }));
el.filter.addEventListener('input', renderBoards);
el.copy.addEventListener('click', async () => {
  if (!current.tournament) return;
  const link = urlFor(current.tournament, current.round).href;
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
