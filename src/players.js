// Player screens across tournaments: Find a player, Player career and Compare players.
// URLs: ?players=1&q=Rao&fed=IND · ?career=fide:25012345 · ?vs=<key>&vs=<key>
// Everything shown comes from Chess-Results: the player-database search gives each tournament's final
// rank, field size and end date; round results come from each tournament's player page. Finished
// tournaments hide those pages behind "Show tournament details", which loads only after the person presses it here.
import { node, icon, applyWidths } from './dom.js';
import { fetchData, searchPlayers, fetchCareer, markDetailsShown, ApiError } from './api.js';
import { chessAvatar } from './avatars.js';
import {
  validatePlayerQuery, parsePlayerKey, playerKey, careerSummary, rankNumber, finishPercent, ordinal, winStats,
  lastTwelveMonths, winByMonth, winByTimeControl, latestRating, playerDetails,
} from '../shared/players.js';
import { tournamentFilterBar, FILTER_MIN } from './tfilter-ui.js';
import { outcomeCode, scoreByRatingBand, meetingsIn, headToHead, formatScore, sharedTournaments } from '../shared/compare.js';
import { fideProfileUrl } from '../shared/source.js';
import { getMe, isMe, setMe, clearMe } from './me.js';

const DEFAULT_FED = 'IND';
const DETAIL_TOURNAMENTS = 8; // round results loaded for the newest tournaments (career)
const DETAIL_COMPARE = 6; // per player on the comparison screen, plus shared tournaments
const CONCURRENCY = 3;
const PICKS_KEY = 'comparePicks';

let root = null;
let navigate = () => {};
let run = 0; // bumps on every screen change, so late answers for an old screen are dropped
let ctrl = null;

const I = {
  search: ['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14', 'm20 20-3.5-3.5'],
  back: ['m15 18-6-6 6-6'],
  plus: ['M12 5v14', 'M5 12h14'],
  check: ['m5 12 5 5 9-10'],
  swap: ['M7 7h13l-4-4', 'M17 17H4l4 4'],
  ext: ['M14 4h6v6', 'M20 4 10 14', 'M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4'],
  chev: ['m9 6 6 6-6 6'],
  copy: ['M9 9h11v11H9z', 'M5 15V6a2 2 0 0 1 2-2h9'],
  x: ['M6 6l12 12', 'M18 6 6 18'],
  // Section icons, one per kind of card, shared by the career, compare and tournament player pages.
  grid: ['M3 3h7v7H3z', 'M14 3h7v7h-7z', 'M3 14h7v7H3z', 'M14 14h7v7h-7z'],
  bars: ['M5 20v-6', 'M12 20V8', 'M19 20V4', 'M3 20h18'],
  calendar: ['M3 5h18v16H3z', 'M3 10h18', 'M8 3v4', 'M16 3v4'],
  target: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18', 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8', 'M12 12h.01'],
  clock: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18', 'M12 7v5l3 2'],
  trophy: ['M8 21h8', 'M12 17v4', 'M7 4h10v5a5 5 0 0 1-10 0z', 'M17 5h3v2a3 3 0 0 1-3 3', 'M7 5H4v2a3 3 0 0 0 3 3'],
  swords: ['M14.5 17.5 3 6V3h3l11.5 11.5', 'm13 19 6-6', 'm16 16 4 4', 'm19 21 2-2', 'M9.5 17.5 21 6V3h-3L6.5 14.5', 'm11 19-6-6', 'm8 16-4 4', 'm5 21-2-2'],
  chart: ['M3 3v18h18', 'm7 14 4-4 4 4 5-6'],
  rounds: ['M9 6h12', 'M9 12h12', 'M9 18h12', 'M4 6h.01', 'M4 12h.01', 'M4 18h.01'],
  info: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18', 'M12 16v-4', 'M12 8h.01'],
  me: ['M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8', 'M4 21a8 8 0 0 1 16 0'],
  meOn: ['M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8', 'M3 21a7 7 0 0 1 11-5.7', 'm16 19 2 2 4-4'],
};
const SECTION_ICON = {
  'Results heatmap': 'grid', 'Finishing position': 'bars', 'Win percentage per month': 'calendar',
  'Win percentage by opponent rating': 'target', 'Win percentage by time control': 'clock', Career: 'chart',
  'Games between them': 'swords', 'Tournaments both played': 'trophy', 'Results by round': 'rounds', 'Player details': 'info',
  'This tournament': 'chart', 'Round by round': 'grid', 'Score by opponent rating': 'target',
  'At a glance': 'clock', 'Playing schedule': 'calendar', Statistics: 'bars', 'Tournament information': 'info',
};
/** Card heading with its section icon. */
const sectionTitle = (title, tag = 'h3', cls) => node(tag, cls ? { class: cls } : {},
  SECTION_ICON[title] || /^Tournaments/.test(title) ? node('span', { class: 'sec-ic', 'aria-hidden': 'true' }, icon(...I[SECTION_ICON[title] ?? 'trophy'])) : '', title);

// ---------- URLs ----------
const base = () => `${location.pathname}`;
export const searchHref = (q = '', fed = DEFAULT_FED) => {
  const sp = new URLSearchParams({ players: '1' });
  if (q) sp.set('q', q);
  if (fed !== DEFAULT_FED) sp.set('fed', fed);
  return `${base()}?${sp}`;
};
export const careerHref = (key) => `${base()}?${new URLSearchParams({ career: key })}`;
export const vsHref = (a, b) => `${base()}?${new URLSearchParams([['vs', a], ['vs', b]])}`;
// With snr: that player's results in the tournament; without: the tournament itself (at `round` when given).
const tournamentHref = (id, snr, round) => `${base()}?${new URLSearchParams(snr ? { tournament: id, player: String(snr) } : round ? { tournament: id, round: String(round) } : { tournament: id })}`;

/** True when the URL names one of the player screens. */
export function isPlayersUrl(sp) {
  return sp.has('players') || sp.has('career') || sp.has('vs');
}

// ---------- compare picks (kept for this browser tab) ----------
function readPicks() {
  try { const p = JSON.parse(sessionStorage.getItem(PICKS_KEY) || '[]'); return Array.isArray(p) ? p.filter((x) => parsePlayerKey(x?.key)).slice(-2) : []; } catch { return []; }
}
function writePicks(p) {
  try { sessionStorage.setItem(PICKS_KEY, JSON.stringify(p.slice(-2))); } catch { /* storage unavailable */ }
}
function togglePick(player) {
  const picks = readPicks();
  const i = picks.findIndex((x) => x.key === player.key);
  if (i >= 0) picks.splice(i, 1);
  else picks.push({ key: player.key, name: player.name });
  writePicks(picks.slice(-2));
}

// ---------- small pieces ----------
const initials = (name) => {
  const s = String(name ?? '').replace(/[^\p{L}\s,]/gu, ' ');
  const [last, first] = s.includes(',') ? s.split(',') : [s.trim().split(/\s+/).at(-1), s.trim().split(/\s+/).slice(0, -1).join(' ')];
  return `${(first ?? '').trim()[0] ?? ''}${(last ?? '').trim()[0] ?? ''}`.toUpperCase() || '?';
};
const shortName = (name) => {
  const s = String(name ?? '');
  const i = s.indexOf(',');
  return i < 0 ? s : `${s.slice(0, i)}, ${s.slice(i + 1).trim()[0] ?? ''}.`;
};
const monthOf = (d) => (/^\d{4}-\d{2}/.test(d ?? '') ? new Date(`${d.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' }) : '');
const monYear = (d) => (/^\d{4}-\d{2}/.test(d ?? '') ? new Date(`${d.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
const today = () => new Date().toISOString().slice(0, 10);
const finished = (t) => !t.endDate || t.endDate < today();
const pct = (v) => (v === null || v === undefined ? '–' : `${v}%`);
const tier = (p) => (p === null ? 'empty' : p < 35 ? 't0' : p < 50 ? 't1' : p < 65 ? 't2' : p < 80 ? 't3' : 't4');

function internalLink(href, props, ...kids) {
  return node('a', { ...props, href, 'data-pl': '1' }, ...kids);
}
function topBar(backHref, backLabel, title, extra) {
  return node('div', { class: 'pl-top' },
    internalLink(backHref, { class: 'icon-btn', 'aria-label': backLabel, title: backLabel }, icon(...I.back)),
    node('h2', { class: 'pl-title' }, title),
    extra ?? '');
}
function card(title, sub, ...kids) {
  return node('section', { class: 'card cmp-block' }, sectionTitle(title), sub ? node('p', { class: 'note pl-sub' }, sub) : '', ...kids);
}
function statusLine(text, tone = '') {
  return node('p', { class: `status ${tone}`.trim(), role: 'status' }, text);
}
function avatar(name, cls = 'avatar') {
  // Chess avatars: a piece and colour picked from the player's name (same on every page).
  return chessAvatar(name, cls === 'avatar' ? 'lg' : 'md', cls);
}

/** Small "You" tag shown next to the saved player's name. */
const youTag = () => node('span', { class: 'you-tag' }, 'You');
/** "This is me" toggle: saves (or forgets) this player as you on this device, then calls onChange. */
function meToggle(p, onChange) {
  const on = isMe(p);
  const other = !on && getMe();
  const b = node('button', { type: 'button', class: `me-toggle${on ? ' on' : ''}`, 'aria-pressed': String(on),
    title: on ? 'Saved as you on this device. Press to forget.' : other ? `Save as you instead of ${other.name}` : 'Save this player as you on this device' },
  icon(...(on ? I.meOn : I.me)), on ? 'You' : 'This is me');
  b.addEventListener('click', () => { if (isMe(p)) clearMe(); else setMe(p); onChange?.(); });
  return b;
}

/** Run async jobs with a small concurrency limit. */
async function pool(items, fn, n = CONCURRENCY) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  }));
  return out;
}

/**
 * Load the player page of each tournament ({ id, snr }). Returns { loaded, hidden, failed }:
 * loaded pages carry the tournament's list entry plus `player` and `games`.
 */
async function loadPages(list, signal) {
  const res = await pool(list, async (t) => {
    try {
      const d = await fetchData('player', t.id, t.snr, signal);
      return { ok: { ...t, player: d.player, info: d.info ?? [], games: d.games ?? [] } };
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
      return e instanceof ApiError && e.code === 'details_hidden' ? { hidden: t } : { failed: t };
    }
  });
  return {
    loaded: res.filter((r) => r.ok).map((r) => r.ok),
    hidden: res.filter((r) => r.hidden).map((r) => r.hidden),
    failed: res.filter((r) => r.failed).map((r) => r.failed),
  };
}

/** The "Show tournament details" notice for tournaments whose pages Chess-Results hides. */
function gateCard(hidden, onPress) {
  if (!hidden.length) return '';
  const btn = node('button', { type: 'button', class: 'primary show-details' }, 'Show tournament details');
  btn.addEventListener('click', () => { btn.disabled = true; btn.textContent = 'Loading…'; for (const t of hidden) markDetailsShown(t.id); onPress(); });
  return node('section', { class: 'card gate pl-gate' },
    node('p', {}, `Round results for ${hidden.length} finished tournament${hidden.length === 1 ? ' are' : 's are'} hidden until you press “Show tournament details”, as on Chess-Results.`),
    node('p', { class: 'note' }, hidden.map((t) => t.name).join(' · ')),
    btn);
}

// ---------- screen switch ----------
export function initPlayers(opts) {
  root = opts.root;
  navigate = opts.navigate;
  // Internal links change the URL in place.
  root.addEventListener('click', (ev) => {
    const a = ev.target.closest('a[data-pl]');
    if (!a || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    ev.preventDefault();
    history.pushState({}, '', a.href);
    navigate();
    window.scrollTo({ top: 0 });
  });
}

export function hidePlayers() {
  run++; ctrl?.abort(); ctrl = null;
  if (root) { root.hidden = true; root.replaceChildren(); }
}

export function showPlayers(sp) {
  run++; ctrl?.abort(); ctrl = new AbortController();
  root.hidden = false;
  const vs = sp.getAll('vs');
  if (vs.length) return showCompare(vs[0], vs[1]);
  if (sp.has('career')) return showCareer(sp.get('career'));
  return showSearch(sp.get('q') ?? '', (sp.get('fed') ?? DEFAULT_FED).toUpperCase());
}

// ---------- Find a player ----------
async function showSearch(q, fed) {
  const my = run;
  document.title = 'Find a player · Hall of Heroes';
  const input = node('input', { id: 'pl-q', type: 'search', autocomplete: 'off', spellcheck: 'false', maxlength: '60', placeholder: 'Player name or FIDE ID', 'aria-describedby': 'pl-hint' });
  input.value = q;
  // "Me": search for the saved player in one tap.
  const meNow = getMe();
  const meBtn = meNow ? node('button', { type: 'button', class: 'me-chip', title: `Search for ${meNow.name}`, 'aria-label': `Search for yourself (${meNow.name})` }, icon(...I.me), node('span', {}, 'Me')) : '';
  const form = node('form', { class: 'finder-row', role: 'search' },
    node('div', { class: 'filter-box search-box' }, icon(...I.search), node('label', { class: 'sr', for: 'pl-q' }, 'Player name or FIDE ID'), input, meBtn),
    node('button', { type: 'submit', class: 'primary' }, 'Search'));
  const fedInput = node('input', { id: 'pl-fed', type: 'text', maxlength: '3', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'any', value: fed === '-' ? '' : fed });
  const fedEdit = node('div', { class: 'adv-edit', hidden: '' },
    node('label', {}, 'Federation (3-letter code, empty for all)', fedInput),
    node('div', { class: 'adv-actions' }, node('button', { type: 'button', class: 'primary', id: 'pl-fed-go' }, 'Apply')));
  const fedLabel = fed === '-' || !fed ? '+ Federation' : fed === 'IND' ? 'India' : fed;
  const chip = node('button', { type: 'button', class: `s-chip${fed && fed !== '-' ? ' on' : ''}`, 'aria-expanded': 'false', 'aria-label': fed && fed !== '-' ? `Federation: ${fed}. Change` : 'Add a federation filter' }, fedLabel);
  chip.addEventListener('click', () => { fedEdit.hidden = !fedEdit.hidden; chip.setAttribute('aria-expanded', String(!fedEdit.hidden)); if (!fedEdit.hidden) fedInput.focus(); });
  const go = (nq, nfed) => { history.pushState({}, '', searchHref(nq.trim(), nfed || '-')); navigate(); };
  form.addEventListener('submit', (ev) => { ev.preventDefault(); go(input.value, fed); });
  if (meBtn) meBtn.addEventListener('click', () => go(meNow.fideId ? String(meNow.fideId) : meNow.name, meNow.fideId ? '-' : meNow.federation || '-'));
  fedEdit.querySelector('#pl-fed-go').addEventListener('click', () => go(input.value, fedInput.value.trim().toUpperCase()));

  const status = node('p', { id: 'pl-hint', class: 's-count', role: 'status', 'aria-live': 'polite' });
  const list = node('ul', { class: 'pl-results' });
  const tray = node('div', { class: 'pl-tray-slot' });
  const youSlot = node('div', { class: 'pl-you-slot' });
  root.replaceChildren(node('div', { class: 'finder pl-search' },
    node('div', { class: 'finder-head' }, node('h2', { class: 'form-title' }, 'Find a player')),
    form, node('div', { class: 's-chips' }, chip), fedEdit, youSlot, status, list), tray);
  // The saved player ("You"), one tap from their career or the comparison.
  let redrawList = () => {};
  const drawYou = () => {
    const me = getMe();
    if (!me) { youSlot.replaceChildren(); return; }
    const on = readPicks().some((x) => x.key === me.key);
    const pick = node('button', { type: 'button', class: `pl-pick${on ? ' on' : ''}`, 'aria-pressed': String(on), 'aria-label': `${on ? 'Remove' : 'Add'} yourself ${on ? 'from' : 'to'} comparison` }, icon(...(on ? I.check : I.plus)));
    pick.addEventListener('click', () => { togglePick(me); drawYou(); renderTray(tray); redrawList(); });
    youSlot.replaceChildren(node('div', { class: `pl-row pl-you${on ? ' on' : ''}` },
      internalLink(careerHref(me.key), { class: 'pl-main' }, avatar(me.name, 'mini-avatar'),
        node('span', { class: 'pl-body' }, node('span', { class: 'pl-name' }, me.name, ' ', youTag()), node('span', { class: 'pl-meta' }, 'Your career'))),
      pick));
  };
  drawYou();
  renderTray(tray);
  if (!q) {
    status.textContent = 'Search by surname, “Surname, First name” or FIDE ID. Tap a player for their career, + to compare two players.';
    input.focus();
    return;
  }
  const v = validatePlayerQuery({ q, fed: fed === '-' ? '' : fed });
  if (!v.ok) { status.textContent = v.message; status.className = 's-count err'; return; }
  status.textContent = 'Searching Chess-Results…';
  try {
    const d = await searchPlayers(q, v.value.fed, ctrl.signal);
    if (my !== run) return;
    const n = d.players.length;
    status.textContent = n
      ? `${n} player${n === 1 ? '' : 's'}${d.truncated ? ' (search limit reached, type more of the name to narrow it)' : ''} · tap one for their career`
      : 'No players found. Check the spelling, or clear the federation filter.';
    const draw = () => {
      const picks = readPicks();
      list.replaceChildren(...d.players.map((p) => {
        const on = picks.some((x) => x.key === p.key);
        const pick = node('button', { type: 'button', class: `pl-pick${on ? ' on' : ''}`, 'aria-pressed': String(on), 'aria-label': `${on ? 'Remove' : 'Add'} ${p.name} ${on ? 'from' : 'to'} comparison` }, icon(...(on ? I.check : I.plus)));
        pick.addEventListener('click', () => { togglePick(p); draw(); drawYou(); renderTray(tray); });
        const meta = [p.federation, p.fideId ? `FIDE ${p.fideId}` : 'no FIDE ID', `${p.events} event${p.events === 1 ? '' : 's'}`, p.lastEnd ? `last ${monYear(p.lastEnd)}` : ''].filter(Boolean).join(' · ');
        return node('li', { class: `pl-row${on ? ' on' : ''}` },
          internalLink(careerHref(p.key), { class: 'pl-main' }, avatar(p.name, 'mini-avatar'),
            node('span', { class: 'pl-body' }, node('span', { class: 'pl-name' }, p.name, ...(isMe(p) ? [' ', youTag()] : [])), node('span', { class: 'pl-meta' }, meta), p.club ? node('span', { class: 'pl-meta' }, p.club) : '')),
          pick);
      }));
    };
    draw();
    redrawList = draw;
  } catch (e) {
    if (e?.name === 'AbortError' || my !== run) return;
    status.textContent = e?.message || 'Search failed. Try again.'; status.className = 's-count err';
  }
}

function renderTray(slot) {
  const picks = readPicks();
  if (!picks.length) { slot.replaceChildren(); return; }
  const clear = node('button', { type: 'button', class: 'icon-btn sm', 'aria-label': 'Clear selection', title: 'Clear selection' }, icon(...I.x));
  clear.addEventListener('click', () => { writePicks([]); for (const b of root.querySelectorAll('.pl-pick.on')) b.click(); renderTray(slot); });
  const me = getMe();
  const action = picks.length === 2
    ? internalLink(vsHref(picks[0].key, picks[1].key), { class: 'button primary pl-go' }, 'Compare')
    : me && picks[0].key !== me.key
      ? internalLink(vsHref(me.key, picks[0].key), { class: 'button primary pl-go' }, 'Compare with me')
      : node('span', { class: 'pl-need' }, 'Pick one more');
  slot.replaceChildren(node('section', { class: 'pl-tray', 'aria-label': 'Players to compare' },
    node('span', { class: 'pl-faces' }, ...picks.map((p) => avatar(p.name, 'mini-avatar'))),
    node('span', { class: 'pl-tray-text' }, node('strong', {}, `${picks.length} player${picks.length === 1 ? '' : 's'} selected`), node('span', {}, picks.map((p) => shortName(p.name)).join(' · '))),
    clear, action));
}

// ---------- Player career ----------
async function showCareer(rawKey) {
  const my = run;
  const key = parsePlayerKey(rawKey);
  if (!key) { root.replaceChildren(topBar(searchHref(), 'Back to player search', 'Player career'), statusLine('This player link is not valid.', 'err')); return; }
  root.replaceChildren(topBar(searchHref(), 'Back to player search', 'Player career'), statusLine('Loading this player’s tournaments from Chess-Results…'));
  let c;
  try {
    c = await fetchCareer(rawKey, ctrl.signal);
  } catch (e) {
    if (e?.name === 'AbortError' || my !== run) return;
    root.replaceChildren(topBar(searchHref(), 'Back to player search', 'Player career'), statusLine(e?.message || 'Could not load this player.', 'err'));
    return;
  }
  if (my !== run) return;
  const P = { ...c.player, key: rawKey };
  document.title = `${P.name} · Hall of Heroes`;
  const state = { loaded: null, hidden: [], failed: [] };
  const draw = () => { if (my === run) renderCareer(P, c, state, load); };
  const load = async () => {
    const want = c.tournaments.filter((t) => t.snr).slice(0, DETAIL_TOURNAMENTS);
    const r = await loadPages(want, ctrl.signal).catch(() => null);
    if (!r || my !== run) return;
    Object.assign(state, r);
    draw();
  };
  draw();
  load();
}

function renderCareer(P, c, st, reload) {
  const ts = c.tournaments;
  const done = ts.filter(finished);
  const sum = careerSummary(done);
  const loaded = st.loaded ?? [];
  const games = loaded.flatMap((t) => t.games);
  const w = winStats(games);
  const lr = latestRating(loaded);
  const fide = fideProfileUrl(P.fideId);
  const tile = (label, value, hot) => node('div', { class: `stat${hot ? ' hot' : ''}` }, node('span', { class: 'v' }, value), node('span', { class: 'l' }, label));
  const wait = st.loaded === null ? '…' : '–';

  const copy = node('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Copy link', title: 'Copy link' }, icon(...I.copy));
  copy.addEventListener('click', async () => { try { await navigator.clipboard.writeText(location.href); copy.title = 'Link copied'; } catch { /* ignore */ } });
  const rerender = () => renderCareer(P, c, st, reload);
  const head = node('section', { class: 'card profile' },
    node('div', { class: 'p-head' }, chessAvatar(P.name, 'lg', 'avatar', { rank: sum.best }),
      meToggle({ key: P.key, name: P.name, fideId: P.fideId, federation: P.federation }, rerender),
      node('div', { class: 'p-id' },
        node('h2', { id: 'player-name' }, lr.title ? node('abbr', { class: 'title', title: 'Title' }, lr.title) : '', lr.title ? ' ' : '', P.name),
        node('p', { class: 'note' }, [P.federation, P.fideId ? `FIDE ${P.fideId}` : 'No FIDE ID', P.club].filter(Boolean).join(' · ')))),
    node('div', { class: 'stats' },
      tile('Rating', lr.rating ? String(lr.rating) : wait, true), tile('Events finished', String(sum.events)), tile('Events won', String(sum.won)), tile('Best finish', sum.best ? ordinal(sum.best) : '–')),
    node('div', { class: 'stats' },
      tile('Games', st.loaded === null ? wait : String(w.played)), tile('Win percentage', st.loaded === null ? wait : pct(w.winPct), true),
      tile('Games won', st.loaded === null ? wait : pct(w.wonPct)), tile('Avg finish', sum.avgFinish ? `Top ${sum.avgFinish}%` : '–')),
    node('p', { class: 'note pl-sub' }, st.loaded === null ? `Loading round results for the newest ${Math.min(DETAIL_TOURNAMENTS, ts.length)} tournaments…`
      : `Games and win percentage: ${loaded.length} newest tournament${loaded.length === 1 ? '' : 's'} with round results (draws count as half a win). Events and finishes: all ${sum.events}.`));

  const blocks = [topBar(searchHref(), 'Back to player search', 'Player career', copy), head, gateCard(st.hidden, reload), detailsCard(st.loaded)];
  if (st.failed.length) blocks.push(statusLine(`${st.failed.length} tournament page${st.failed.length === 1 ? '' : 's'} could not be read from Chess-Results.`, 'warn'));
  if (loaded.length) blocks.push(heatmapCard(loaded));
  blocks.push(finishCard(done));
  if (loaded.length) {
    const months = lastTwelveMonths();
    blocks.push(card('Win percentage per month', 'Last 12 months, by the month each tournament ended · draws count as half a win', monthTable([{ label: initials(P.name), name: P.name, data: winByMonth(loaded, months) }], months)));
    blocks.push(bandsCard(games));
  }
  blocks.push(tournamentList(ts));
  const me = getMe();
  const vsMe = me && !isMe({ key: P.key, name: P.name, fideId: P.fideId, federation: P.federation })
    ? internalLink(vsHref(me.key, P.key), { class: 'button primary' }, icon(...I.swords), 'Compare with me') : '';
  const pick = node('button', { type: 'button', class: vsMe ? 'secondary' : 'primary' }, 'Compare with…');
  pick.addEventListener('click', () => {
    const picks = readPicks().filter((x) => x.key !== P.key);
    writePicks([...picks.slice(-1), { key: P.key, name: P.name }]);
    history.pushState({}, '', searchHref()); navigate();
  });
  blocks.push(node('div', { class: 'pl-actions' }, vsMe, pick,
    fide ? node('a', { class: 'button secondary', href: fide, target: '_blank', rel: 'noopener noreferrer' }, icon(...I.ext), 'FIDE profile') : ''));
  if (c.truncated) blocks.push(statusLine('Chess-Results returned its maximum number of rows, so older tournaments may be missing.', 'warn'));
  root.replaceChildren(...blocks.filter(Boolean));
  applyWidths(root);
}

/** Career page: the player's Chess-Results details (club, year of birth, ratings, IDs…). */
function detailsCard(loaded) {
  if (loaded === null) return card('Player details', '', node('p', { class: 'note' }, 'Loading from the newest tournament pages…'));
  const d = playerDetails(loaded);
  if (!d.length) return loaded.length ? '' : card('Player details', '', node('p', { class: 'note' }, 'Shown once a tournament page with this player’s details is loaded.'));
  return card('Player details', '',
    node('dl', { class: 'facts pl-facts' }, ...d.flatMap((x) => [node('dt', {}, x.label),
      node('dd', { title: `From ${x.from.name || x.from.id}` }, x.value)])));
}
/** Compare page: both players' details side by side. */
function detailsCompareCard(la, lb, nA, nB) {
  if (la === null || lb === null) return card('Player details', '', node('p', { class: 'note' }, 'Loading from the newest tournament pages…'));
  const da = playerDetails(la);
  const db = playerDetails(lb);
  const labels = [];
  for (const x of [...da, ...db]) if (!labels.some((l) => l.toLowerCase() === x.label.toLowerCase())) labels.push(x.label);
  if (!labels.length) return '';
  const val = (list, l) => list.find((x) => x.label.toLowerCase() === l.toLowerCase());
  const td = (x) => node('td', x ? { title: `From ${x.from.name || x.from.id}` } : { class: 'none' }, x ? x.value : '—');
  return card('Player details', '', node('div', { class: 'hm-wrap' }, node('table', { class: 'pl-shared pl-dtable' },
    node('caption', { class: 'sr' }, `Player details: ${nA} and ${nB}`),
    node('thead', {}, node('tr', {}, node('th', { scope: 'col' }, 'Detail'), node('th', { scope: 'col', title: nA }, shortName(nA)), node('th', { scope: 'col', title: nB }, shortName(nB)))),
    node('tbody', {}, ...labels.map((l) => node('tr', {}, node('th', { scope: 'row' }, l), td(val(da, l)), td(val(db, l))))))));
}

/** Round-by-round heatmap: one row per tournament (newest first), one square per round. */
function heatmapCard(loaded) {
  // Tournaments that have not started yet have no round to show.
  const rows = loaded.filter((t) => t.games.some((g) => g.kind !== 'pending')).slice(0, DETAIL_TOURNAMENTS);
  if (!rows.length) return '';
  const maxRd = Math.min(11, Math.max(...rows.map((t) => Math.max(Number(t.rounds) || 0, ...t.games.map((g) => g.round || 0)))));
  const table = node('table', { class: 'hm-table pl-hm' },
    node('caption', { class: 'sr' }, 'Result of each round, newest tournament first'),
    node('thead', {}, node('tr', {}, node('th', { scope: 'col', class: 'pl-ev' }, 'Event'), ...Array.from({ length: maxRd }, (_, i) => node('th', { scope: 'col' }, String(i + 1))))),
    node('tbody', {}, ...rows.map((t) => node('tr', {},
      node('th', { scope: 'row', class: 'pl-ev' }, internalLink(tournamentHref(t.id), { title: t.name }, node('span', { class: 'pl-mon' }, monthOf(t.endDate)), ' ', t.name)),
      ...Array.from({ length: maxRd }, (_, i) => {
        const g = t.games.find((x) => x.round === i + 1);
        const o = outcomeCode(g);
        return node('td', { class: `hm ${o.cls}`, title: `Round ${i + 1}: ${o.label}` }, o.code, node('span', { class: 'sr' }, ` ${o.label}`));
      })))));
  return card('Results heatmap', `Newest ${rows.length} tournament${rows.length === 1 ? '' : 's'} · one square per round`,
    node('div', { class: 'hm-wrap' }, table),
    node('p', { class: 'note hm-key' }, 'W win · D draw · L loss · + / − forfeit · B bye · · not played yet'));
}

/** Finishing position bars, oldest to newest; a taller bar is a higher finish in the field. */
function finishCard(done) {
  const rows = done.filter((t) => finishPercent(t) !== null).slice(0, 10).reverse();
  if (!rows.length) return '';
  const best = Math.min(...rows.map((t) => rankNumber(t.rank)));
  return card('Finishing position', 'Taller bar = higher finish in the field · newest on the right',
    node('ol', { class: 'pl-bars', 'aria-label': 'Final rank in each tournament' }, ...rows.map((t) => {
      const p = finishPercent(t);
      const r = rankNumber(t.rank);
      return node('li', { class: `pl-bar${r === best || r === 1 ? ' lead' : ''}`, title: `${t.name}: ${ordinal(r)} of ${t.players}` },
        node('span', { class: 'pl-rk' }, ordinal(r)),
        node('span', { class: 'pl-col', 'data-h': String(Math.max(8, 100 - p + 1)), 'aria-hidden': 'true' }),
        node('span', { class: 'pl-mon' }, monthOf(t.endDate)),
        node('span', { class: 'sr' }, ` ${t.name}, ${ordinal(r)} of ${t.players} players`));
    })));
}

/** Month heatmap rows: [{ label, name, data: winByMonth() }]. */
function monthTable(rows, months) {
  return node('div', { class: 'hm-wrap' }, node('table', { class: 'hm-table pl-month' },
    node('caption', { class: 'sr' }, 'Win percentage per month'),
    node('thead', {}, node('tr', {}, rows.length > 1 ? node('th', { scope: 'col' }, node('span', { class: 'sr' }, 'Player')) : '',
      ...months.map((m) => node('th', { scope: 'col', title: monYear(`${m}-01`) }, monthOf(`${m}-01`).slice(0, 1), node('span', { class: 'sr' }, monthOf(`${m}-01`).slice(1)))))),
    node('tbody', {}, ...rows.map((r, i) => node('tr', { class: i === 1 ? 'row-b' : null },
      rows.length > 1 ? node('th', { scope: 'row', title: r.name }, r.label) : '',
      ...r.data.map((d) => node('td', { class: `bh ${tier(d.winPct)} pl-mc`, title: `${monYear(`${d.month}-01`)}: ${d.played ? `${d.winPct}% from ${d.played} game${d.played === 1 ? '' : 's'}` : 'no games'}` },
        d.played ? String(d.winPct) : '·', node('span', { class: 'sr' }, d.played ? '%' : ' no games'))))))),
  node('p', { class: 'note hm-key' }, rows.length > 1
    ? 'Darker = higher win percentage · gold row: first player, second colour: second player · dot = no games that month'
    : 'Darker brass = higher win percentage · dot = no games that month'));
}

function bandsCard(games, sub = 'Games over the board in the loaded tournaments · points / games') {
  const bands = scoreByRatingBand(games).filter((b) => b.played);
  if (!bands.length) return '';
  return card('Win percentage by opponent rating', sub,
    node('div', { class: 'hm-wrap' }, node('table', { class: 'bh-table' },
      node('thead', {}, node('tr', {}, ...bands.map((b) => node('th', { scope: 'col' }, b.label)))),
      node('tbody', {}, node('tr', {}, ...bands.map((b) => {
        const p = Math.round((b.score / b.played) * 100);
        return node('td', { class: `bh ${tier(p)}` }, node('span', { class: 'bs' }, `${formatScore(b.score) || '0'}/${b.played}`), node('span', { class: 'bp' }, `${p}%`));
      }))))));
}

function tournamentList(ts, hereId, { filter = true } = {}) {
  const shown = 10;
  const item = (t) => {
    const r = rankNumber(t.rank);
    const live = !finished(t);
    // The name opens the tournament; the rank badge opens this player's results in it.
    const rankKids = r ? [node('span', { class: 'v' }, ordinal(r)), node('span', { class: 'l' }, t.players ? `of ${t.players}` : 'rank')] : [node('span', { class: 'l' }, 'no rank')];
    return node('li', { class: 's-item pl-t' },
      internalLink(tournamentHref(t.id), { class: 'pl-t-main' },
        node('span', { class: 's-date', 'aria-hidden': 'true' }, node('span', { class: 'mon' }, monthOf(t.endDate).toUpperCase()), node('span', { class: 'day pl-yr' }, (t.endDate ?? '').slice(0, 4))),
        node('span', { class: 's-body' }, node('span', { class: 's-title' }, t.name),
          node('span', { class: 's-meta' }, [t.id === hereId ? 'this tournament' : '', t.rounds ? `${t.rounds} rounds` : '', t.players ? `${t.players} players` : '', live ? 'in progress' : ''].filter(Boolean).join(' · ')))),
      t.snr ? internalLink(tournamentHref(t.id, t.snr), { class: `pl-rank${r && r <= 3 && !live ? ' lead' : ''}`, title: 'Results in this tournament' }, ...rankKids, node('span', { class: 'sr' }, ` — results in ${t.name}`))
        : node('span', { class: 'pl-rank' }, ...rankKids));
  };
  const list = node('ul', { class: 's-results pl-tlist' });
  const sec = node('section', { class: 'pl-tsec' }, sectionTitle(`Tournaments (${ts.length})`, 'h3', 'pl-h'), list);
  let more = null;
  // Shows the first ten, with "Show all"; a filtered list shows every match.
  const render = (items, all) => {
    more?.remove(); more = null;
    const cut = all ? items : items.slice(0, shown);
    list.replaceChildren(...cut.map(item));
    applyWidths(list);
    if (cut.length < items.length) {
      more = node('button', { type: 'button', class: 'secondary pl-more' }, `Show all ${items.length}`);
      more.addEventListener('click', () => render(items, true));
      list.after(more);
    }
  };
  render(ts, false);
  /** For a filter outside the list (home): show these items; hide the section when none match. */
  sec.setItems = (items, filtering) => { render(items, filtering); sec.hidden = !items.length; };
  if (filter && ts.length >= FILTER_MIN) list.before(tournamentFilterBar(ts, describeCareerT, (items, filtering) => render(items, filtering)));
  return sec;
}
/** A career list entry, for the tournament filter (the player database gives only the end date). */
export const describeCareerT = (t) => ({ name: t.name, end: t.endDate });

// ---------- Compare players ----------
async function showCompare(ka, kb) {
  const my = run;
  const head = (extra) => topBar(searchHref(), 'Back to player search', 'Compare players', extra);
  if (!parsePlayerKey(ka) || !parsePlayerKey(kb) || ka === kb) {
    root.replaceChildren(head(), statusLine('Pick two different players to compare.', 'err'), internalLink(searchHref(), { class: 'button primary' }, 'Find players'));
    return;
  }
  root.replaceChildren(head(), statusLine('Loading both players from Chess-Results…'));
  let A, B;
  try {
    [A, B] = await Promise.all([fetchCareer(ka, ctrl.signal), fetchCareer(kb, ctrl.signal)]);
  } catch (e) {
    if (e?.name === 'AbortError' || my !== run) return;
    root.replaceChildren(head(), statusLine(e?.message || 'Could not load these players.', 'err'));
    return;
  }
  if (my !== run) return;
  A = { ...A, key: ka }; B = { ...B, key: kb };
  document.title = `${shortName(A.player.name)} vs ${shortName(B.player.name)} · Hall of Heroes`;
  const shared = sharedTournaments(A.tournaments, B.tournaments, null);
  const st = { a: null, b: null, hidden: [], failed: [] };
  const draw = () => { if (my === run) renderCompare(A, B, shared, st, load); };
  const load = async () => {
    const pick = (C, snrKey) => {
      const recent = C.tournaments.filter((t) => t.snr).slice(0, DETAIL_COMPARE);
      const sh = shared.slice(0, DETAIL_COMPARE).map((s) => C.tournaments.find((t) => t.id === s.id && t.snr === s[snrKey])).filter(Boolean);
      const seen = new Set();
      return [...recent, ...sh].filter((t) => !seen.has(t.id) && seen.add(t.id));
    };
    const la = pick(A, 'snrA');
    const lb = pick(B, 'snrB');
    const r = await loadPages([...la, ...lb], ctrl.signal).catch(() => null);
    if (!r || my !== run) return;
    const inA = (t) => la.some((x) => x.id === t.id && x.snr === t.snr);
    st.a = r.loaded.filter(inA);
    st.b = r.loaded.filter((t) => !inA(t));
    const seen = new Set();
    st.hidden = r.hidden.filter((t) => !seen.has(t.id) && seen.add(t.id));
    st.failed = r.failed;
    draw();
  };
  draw();
  load();
}

function renderCompare(A, B, shared, st, reload) {
  const swap = internalLink(vsHref(B.key, A.key), { class: 'icon-btn', 'aria-label': 'Swap sides', title: 'Swap sides' }, icon(...I.swap));
  const la = st.a ?? [];
  const lb = st.b ?? [];
  const waiting = st.a === null;
  const nA = A.player.name;
  const nB = B.player.name;

  // Head-to-head from A's pages of the shared tournaments (A's side), oldest first.
  const meetings = [];
  for (const s of shared) {
    const page = la.find((t) => t.id === s.id);
    if (!page) continue;
    for (const g of meetingsIn(page.games, s.snrB)) meetings.push({ ...g, t: page });
  }
  meetings.sort((x, y) => String(x.t.endDate ?? '').localeCompare(String(y.t.endDate ?? '')) || x.round - y.round);
  const h = headToHead(meetings);

  // Avatars: the head-to-head leader is the king, the other the queen. Level (or never met): the higher
  // rated player is the king; still level, both are kings.
  const rtA = latestRating(la).rating, rtB = latestRating(lb).rating;
  const kingA = h.aScore !== h.bScore ? h.aScore > h.bScore : rtA && rtB && rtA !== rtB ? rtA > rtB : true;
  const kingB = h.aScore !== h.bScore ? h.bScore > h.aScore : rtA && rtB && rtA !== rtB ? rtB > rtA : true;
  const side = (C, cls) => {
    const lr = latestRating(cls === 'a' ? la : lb);
    return node('div', { class: 'vs-side' },
      chessAvatar(C.player.name, 'vs', 'vs-avatar', { piece: (cls === 'a' ? kingA : kingB) ? 'king' : 'queen' }),
      node('div', { class: 'vs-name' }, lr.title ? node('abbr', { class: 'title', title: 'Title' }, lr.title) : '', lr.title ? ' ' : '', internalLink(careerHref(C.key), {}, C.player.name),
        ...(isMe({ key: C.key, name: C.player.name, fideId: C.player.fideId, federation: C.player.federation }) ? [' ', youTag()] : [])),
      node('div', { class: 'vs-meta' }, [lr.rating ? String(lr.rating) : 'Unrated', C.player.federation].filter(Boolean).join(' · ')));
  };
  const strip = meetings.filter((g) => g.kind === 'played' || g.kind === 'forfeit').map((g) => {
    const o = outcomeCode(g);
    return node('span', { class: `hm ${o.cls} pl-chip`, title: `${monYear(g.t.endDate)} · ${g.t.name} · round ${g.round}: ${o.label} for ${nA}` }, o.code, node('span', { class: 'sr' }, ` ${o.label}`));
  });
  const vsCard = node('section', { class: 'vs-card', 'aria-labelledby': 'pl-vs-title' },
    node('h3', { id: 'pl-vs-title', class: 'sr' }, `${nA} versus ${nB}`),
    node('div', { class: 'vs-row' }, side(A, 'a'),
      node('div', { class: 'vs-mid' }, node('span', { class: 'vs-label' }, 'Career head-to-head'),
        node('span', { class: 'vs-score' },
          node('span', { class: h.aScore > h.bScore ? 'lead' : '' }, waiting ? '…' : formatScore(h.aScore) || '0'), node('span', { class: 'dash', 'aria-hidden': 'true' }, ':'),
          node('span', { class: h.bScore > h.aScore ? 'lead' : '' }, waiting ? '…' : formatScore(h.bScore) || '0')),
        node('span', { class: 'vs-sub' }, waiting ? 'Loading games…' : `${h.played} game${h.played === 1 ? '' : 's'} · ${shared.length} shared event${shared.length === 1 ? '' : 's'}`)),
      side(B, 'b')),
    strip.length ? node('div', { class: 'pl-strip', 'aria-label': `Results between them from ${nA}'s side, oldest first` }, ...strip) : '',
    strip.length ? node('p', { class: 'vs-sum' }, `Squares from ${shortName(nA)}'s side, oldest first.`) : '');

  // Stat bars
  const sa = careerSummary(A.tournaments.filter(finished));
  const sb = careerSummary(B.tournaments.filter(finished));
  const wa = winStats(la.flatMap((t) => t.games));
  const wb = winStats(lb.flatMap((t) => t.games));
  const ra = latestRating(la).rating;
  const rb = latestRating(lb).rating;
  const rows = [
    ['Rating', ra, rb, true, (v) => (v ?? '–')],
    ['Events', sa.events, sb.events, true, String],
    ['Events won', sa.won, sb.won, true, String],
    ['Best finish', sa.best, sb.best, false, (v) => (v ? ordinal(v) : '–')],
    ['Avg finish', sa.avgFinish, sb.avgFinish, false, (v) => (v ? `Top ${v}%` : '–')],
    ['Games', waiting ? null : wa.played, waiting ? null : wb.played, true, (v) => (v ?? '…')],
    ['Win percentage', wa.winPct, wb.winPct, true, (v) => (waiting ? '…' : pct(v))],
    ['Games won', wa.wonPct, wb.wonPct, true, (v) => (waiting ? '…' : pct(v))],
  ];
  const statRow = ([label, x, y, higher, fmt]) => {
    const both = x !== null && y !== null && x !== undefined && y !== undefined;
    const lx = both && x !== y && (higher ? x > y : x < y);
    const ly = both && x !== y && !lx;
    let wx = 0; let wy = 0;
    if (both && (x || y)) { if (higher) { wx = x / (x + y); wy = y / (x + y); } else { wx = y / (x + y); wy = x / (x + y); } }
    const val = (v, lead) => node('span', { class: `sv${lead ? ' lead' : ''}` }, String(fmt(v)), lead ? node('span', { class: 'sr' }, ' (better)') : '');
    return node('li', { class: 'stat-row pl-srow' },
      val(x, lx),
      node('span', { class: `bar a${lx ? ' lead' : ''}`, 'aria-hidden': 'true' }, node('i', { 'data-w': String(Math.round(wx * 100)) })),
      node('span', { class: 'sl' }, label),
      node('span', { class: `bar b${ly ? ' lead' : ''}`, 'aria-hidden': 'true' }, node('i', { 'data-w': String(Math.round(wy * 100)) })),
      val(y, ly));
  };
  const statsCard = card('Career', `Events and finishes: all tournaments. Games and win percentage: newest ${DETAIL_COMPARE} tournaments with round results, plus shared ones.`,
    node('ul', { class: 'stat-list', 'aria-label': `${nA} (left) and ${nB} (right)` }, ...rows.map(statRow)),
    node('p', { class: 'note' }, 'Brass marks the better figure. Draws count as half a win.'));

  const blocks = [topBar(searchHref(), 'Back to player search', 'Compare players', swap), vsCard, gateCard(st.hidden, reload)];
  if (st.failed.length) blocks.push(statusLine(`${st.failed.length} tournament page${st.failed.length === 1 ? '' : 's'} could not be read from Chess-Results.`, 'warn'));
  blocks.push(statsCard);
  blocks.push(detailsCompareCard(st.a, st.b, nA, nB));
  if (!waiting && (la.length || lb.length)) {
    const months = lastTwelveMonths();
    blocks.push(card('Win percentage per month', 'Last 12 months, by the month each tournament ended',
      monthTable([{ label: initials(nA), name: nA, data: winByMonth(la, months) }, { label: initials(nB), name: nB, data: winByMonth(lb, months) }], months)));
    const ta = winByTimeControl(la);
    const tb = winByTimeControl(lb);
    const tcs = ['classical', 'rapid', 'blitz'].filter((k) => ta[k].played || tb[k].played);
    if (tcs.length) {
      const cell = (d) => node('td', { class: `bh ${tier(d.winPct)}` }, node('span', { class: 'bs' }, pct(d.winPct)), node('span', { class: 'bp' }, d.played ? `${d.played} game${d.played === 1 ? '' : 's'}` : 'no games'));
      blocks.push(card('Win percentage by time control', 'Time control as named in the tournament title',
        node('div', { class: 'hm-wrap' }, node('table', { class: 'bh-table' },
          node('thead', {}, node('tr', {}, node('th', { scope: 'col' }, node('span', { class: 'sr' }, 'Player')), ...tcs.map((k) => node('th', { scope: 'col' }, k[0].toUpperCase() + k.slice(1))))),
          node('tbody', {},
            node('tr', {}, node('th', { scope: 'row', title: nA }, initials(nA)), ...tcs.map((k) => cell(ta[k]))),
            node('tr', {}, node('th', { scope: 'row', title: nB }, initials(nB)), ...tcs.map((k) => cell(tb[k]))))))));
    }
  }
  if (meetings.length) {
    blocks.push(card('Games between them', `Results from ${shortName(nA)}'s side`, node('ul', { class: 'cards game-cards' }, ...[...meetings].reverse().map((g) => {
      const o = outcomeCode(g);
      const res = g.result || o.code;
      return node('li', { class: 'g-card' },
        node('span', { class: 'g-rd' }, monthOf(g.t.endDate)),
        node('span', { class: `disc ${g.colour === 'white' ? 'w' : g.colour === 'black' ? 'b' : 'none'}`, title: g.colour ? `${shortName(nA)} had ${g.colour}` : 'Colour not given' }, node('span', { class: 'sr' }, g.colour ? `${shortName(nA)} had ${g.colour}` : '')),
        node('span', { class: 'g-opp' }, internalLink(tournamentHref(g.t.id, null, g.round), {}, g.t.name), node('span', { class: 'note' }, ` · round ${g.round}`)),
        node('span', { class: `g-res f-${g.kind === 'played' ? g.outcome : g.kind === 'forfeit' ? g.outcome : 'o'}` }, res, node('span', { class: 'sr' }, ` ${o.label} for ${shortName(nA)}`)));
    }))));
  }
  if (shared.length) {
    const rk = (C, s) => rankNumber(C.tournaments.find((t) => t.id === s.id)?.rank);
    blocks.push(card('Tournaments both played', 'Final rank in each', node('div', { class: 'hm-wrap' }, node('table', { class: 'pl-shared' },
      node('thead', {}, node('tr', {}, node('th', { scope: 'col' }, 'Event'), node('th', { scope: 'col', class: 'num', title: nA }, initials(nA)), node('th', { scope: 'col', class: 'num', title: nB }, initials(nB)))),
      node('tbody', {}, ...shared.slice(0, 15).map((s) => {
        const a = rk(A, s); const b = rk(B, s);
        return node('tr', {},
          node('th', { scope: 'row' }, node('span', { class: 'pl-mon' }, monYear(s.endDate)), ' ', internalLink(tournamentHref(s.id), {}, s.name), finished(s) ? '' : node('span', { class: 'pl-mon' }, ' · in progress, current rank')),
          node('td', { class: `num${a && b && a < b ? ' lead' : ''}` }, a ? ordinal(a) : '–'),
          node('td', { class: `num${a && b && b < a ? ' lead' : ''}` }, b ? ordinal(b) : '–'));
      }))))));
  } else {
    blocks.push(statusLine('These two players have no tournament in common on Chess-Results.'));
  }
  root.replaceChildren(...blocks.filter(Boolean));
  applyWidths(root);
}

export { playerKey };

/** Pieces of the career page, reused by the tournament player page so both look the same. */
export const careerParts = { card, avatar, bandsCard, tournamentList, sectionTitle, gateCard, meToggle, youTag, icon: (k) => icon(...I[k]), pct };
/** Put a player into the compare picks and open the player search to choose the second one. */
export function startCompare(p) {
  const picks = readPicks().filter((x) => x.key !== p.key);
  writePicks([...picks.slice(-1), { key: p.key, name: p.name }]);
  return searchHref();
}
