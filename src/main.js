import './style.css';
import { normalizeTournamentId, parseRound, parseTournamentInput } from '../shared/ids.js';
import { buildSourceUrl } from '../shared/source.js';
import { fetchData, ApiError } from './api.js';

const $ = (id) => document.getElementById(id);
const el = {
  form: $('tournament-form'), input: $('tournament-input'), tErr: $('tournament-error'), example: $('example'),
  view: $('view'), name: $('t-name'), select: $('round-select'), prev: $('prev'), next: $('next'),
  sibWrap: $('sibling-wrap'), sib: $('sibling-select'), tabs: [...document.querySelectorAll('.view-tabs button')],
  refresh: $('refresh'), copy: $('copy'), copyStatus: $('copy-status'), source: $('source-link'),
  results: $('results'), filterWrap: $('filter-wrap'), filter: $('filter'), clearFilter: $('clear-filter'),
  status: $('status'), list: $('board-list'), retrieved: $('retrieved'),
};

const EXAMPLE_ID = 'tnr1550738';
const VIEWS = ['pairings', 'ranking'];
let current = { tournament: null, round: 1, view: 'pairings' };
let data = null; // last successful payload for the current view
let rounds = [];
let seq = 0;
let controller = null;

// ---------- URL state ----------
// ?tournament=tnr1&round=2[&view=ranking][&q=player filter]
function readUrl() {
  const p = new URLSearchParams(location.search);
  const view = p.get('view');
  return { rawTournament: p.get('tournament'), rawRound: p.get('round'), view: VIEWS.includes(view) ? view : 'pairings', q: (p.get('q') ?? '').slice(0, 100) };
}
function urlFor(id, round, view, q) {
  const u = new URL(location.href);
  u.search = '';
  u.hash = '';
  u.searchParams.set('tournament', id);
  u.searchParams.set('round', String(round));
  if (view === 'ranking') u.searchParams.set('view', 'ranking');
  if (q) u.searchParams.set('q', q);
  return u;
}
const filterValue = () => el.filter.value.trim();
function setUrl(id, round, view, mode) {
  const u = urlFor(id, round, view, filterValue());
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
        node('dt', {}, 'White'), node('dd', {}, displayName(b.white)),
        node('dt', {}, 'Black'), node('dd', {}, displayName(b.black))),
      node('div', { class: 'res' }, ...resultBlock(b))));
  }
  const table = node('table', { class: 'data-table pair-table' },
    node('caption', { class: 'sr' }, `Round ${data.round} pairings and results`),
    node('thead', {}, node('tr', {}, ...['Board', 'White', 'Result', 'Black'].map((h) => node('th', { scope: 'col' }, h)))),
    node('tbody', {}, ...boards.map((b) => node('tr', {},
      node('th', { scope: 'row' }, b.board),
      node('td', {}, displayName(b.white)),
      node('td', { class: 'r' }, ...resultBlock(b)),
      node('td', {}, displayName(b.black))))));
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
  const rows = q ? data.rows.filter((r) => norm(r[data.nameCol]).includes(q)) : data.rows;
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

  const cards = node('ul', { class: 'cards rank-cards', 'aria-label': `Ranking after round ${data.round}` });
  for (const r of rows) {
    cards.append(node('li', { class: 'card rank-card' },
      node('div', { class: 'head' },
        node('span', { class: 'nm' }, node('span', { class: 'rk' }, rkIdx === undefined ? '' : `#${r[rkIdx]}`), displayName(r[data.nameCol])),
        ptsIdx === undefined ? '' : node('span', { class: 'pts' }, node('span', { class: 'sr' }, 'Points '), r[ptsIdx])),
      extra.length ? node('dl', {}, ...extra.flatMap((i) => [node('dt', {}, label(i)), node('dd', {}, r[i] || '—')])) : ''));
  }
  const table = node('div', { class: 'rank-table-wrap' }, node('table', { class: 'data-table' },
    node('caption', { class: 'sr' }, `Ranking after round ${data.round}`),
    node('thead', {}, node('tr', {}, ...cols.map((i) => node('th', { scope: 'col', class: i === data.nameCol ? '' : 'n' }, label(i))))),
    node('tbody', {}, ...rows.map((r) => node('tr', {}, ...cols.map((i) => (i === data.nameCol
      ? node('td', {}, displayName(r[i]))
      : node(isRk(i) ? 'th' : 'td', isRk(i) ? { scope: 'row', class: 'n' } : { class: 'n' }, r[i] || '—'))))))));
  el.list.append(cards, table);
}

function renderBoards() {
  el.list.replaceChildren();
  el.clearFilter.hidden = !filterValue();
  if (!data) return;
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

function updateChrome(id, round, view) {
  el.view.hidden = false;
  el.source.href = buildSourceUrl(id, round, view);
  el.copyStatus.textContent = '';
  for (const t of el.tabs) t.setAttribute('aria-pressed', String(t.dataset.view === view));
}

const MESSAGES = {
  tournament_not_found: ['err', 'Tournament not found. Check the ID or link and try again.'],
  not_published: ['warn', null],
  unsupported_format: ['warn', null],
  upstream_timeout: ['err', 'Chess-Results took too long to respond. Please try again in a moment.'],
};
const NOT_AVAILABLE = ['not_published', 'round_not_found'];

// ---------- load ----------
async function load(id, round, view, { url = 'push', focus = false, fallbackRound = null } = {}) {
  current = { tournament: id, round, view };
  setUrl(id, round, view, url);
  document.title = `${view === 'ranking' ? 'Ranking' : 'Round'} ${round} · ${id} · Chess Pairings & Results`;
  el.input.value = id;
  showTournamentError('');
  updateChrome(id, round, view);
  const mine = ++seq;
  controller?.abort();
  controller = new AbortController();
  el.list.replaceChildren();
  el.retrieved.textContent = '';
  el.filterWrap.hidden = true;
  el.refresh.disabled = true;
  setStatus(view === 'ranking' ? 'Loading ranking…' : 'Loading pairings…');

  try {
    const d = await fetchData(view, id, round, controller.signal);
    if (mine !== seq) return;
    data = d;
    el.name.textContent = d.tournament.name || id;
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
    if (e.data?.siblings) fillSiblings(e.data.siblings, id);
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
  const { rawTournament, rawRound, view, q } = readUrl();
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
  load(id, round, view, { url: rawRound === null ? 'replace' : urlMode });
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
    if (current.tournament && t.dataset.view !== current.view) load(current.tournament, current.round, t.dataset.view, { url: 'push' });
  });
}
const step = (d) => {
  const next = d < 0 ? [...rounds].reverse().find((r) => r < current.round) : rounds.find((r) => r > current.round);
  if (next && current.tournament) load(current.tournament, next, current.view, { url: 'push' });
};
el.prev.addEventListener('click', () => step(-1));
el.next.addEventListener('click', () => step(1));
el.refresh.addEventListener('click', () => current.tournament && load(current.tournament, current.round, current.view, { url: 'none' }));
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
  const link = urlFor(current.tournament, current.round, current.view, filterValue()).href;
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
