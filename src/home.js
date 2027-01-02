// Home screen (no tournament in the URL). With a saved player ("This is me") it lists that player's
// tournaments, newest first, with the ones in progress on top. Without one it asks the visitor to find
// themselves: search by name, then "This is me". The full tournament finder opens only on request.
import { node, icon, applyWidths } from './dom.js';
import { searchPlayers, fetchCareer } from './api.js';
import { getMe, setMe, clearMe, isMe } from './me.js';
import { careerParts, careerHref, describeCareerT } from './players.js';
import { tournamentFilterBar, FILTER_MIN } from './tfilter-ui.js';
import { validatePlayerQuery } from '../shared/players.js';

const { avatar, tournamentList, youTag } = careerParts;
const P = {
  search: ['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14', 'm20 20-3.5-3.5'],
  me: ['M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8', 'M4 21a8 8 0 0 1 16 0'],
  live: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18', 'M12 7v5l3 2'],
  chart: ['M3 3v18h18', 'm7 14 4-4 4 4 5-6'],
  swap: ['M7 7h13l-4-4', 'M17 17H4l4 4'],
  grid: ['M3 3h7v7H3z', 'M14 3h7v7h-7z', 'M3 14h7v7H3z', 'M14 14h7v7h-7z'],
};
const today = () => new Date().toISOString().slice(0, 10);

let root = null;
let openFinder = () => {};
let run = 0;
let ctrl = null;
const careers = new Map(); // key -> career answer, kept for this visit
let lastQuery = { q: '', fed: 'IND' };

export function initHome(opts) {
  root = opts.root;
  openFinder = opts.openFinder;
}
export function hideHome() {
  run++; ctrl?.abort();
  root.hidden = true;
}
export function showHome() {
  run++; ctrl?.abort(); ctrl = new AbortController();
  root.hidden = false;
  document.title = 'Hall of Heroes';
  const me = getMe();
  if (me) showMine(me); else showWelcome();
}

const browseBtn = (label = 'Browse all tournaments') => {
  const b = node('button', { type: 'button', class: 'secondary home-browse' }, icon(...P.grid), label);
  b.addEventListener('click', () => openFinder());
  return b;
};

// ---------- not saved yet: find yourself ----------
function showWelcome() {
  const my = run;
  const input = node('input', { id: 'home-q', type: 'search', autocomplete: 'off', spellcheck: 'false', maxlength: '60', placeholder: 'First name and surname', 'aria-describedby': 'home-hint' });
  input.value = lastQuery.q;
  const fed = node('input', { id: 'home-fed', type: 'text', maxlength: '3', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'any', 'aria-label': 'Federation, 3-letter code' });
  fed.value = lastQuery.fed;
  const form = node('form', { class: 'home-form', role: 'search' },
    node('div', { class: 'finder-row' },
      node('label', { class: 'filter-box search-box', for: 'home-q' }, icon(...P.search), node('span', { class: 'sr' }, 'Your full name'), input),
      node('button', { type: 'submit', class: 'primary' }, 'Search')),
    node('label', { class: 'home-fed' }, 'Federation', fed));
  const status = node('p', { id: 'home-hint', class: 's-count', role: 'status', 'aria-live': 'polite' },
    'Type your full name as on Chess-Results (either order works, or a FIDE ID), then tap “This is me”. It is saved on this device only.');
  const list = node('ul', { class: 'pl-results home-results' });
  root.replaceChildren(
    node('section', { class: 'home-hero' },
      node('span', { class: 'home-badge', 'aria-hidden': 'true' }, icon(...P.me)),
      node('h2', { class: 'home-title' }, 'Welcome to the Hall'),
      node('p', { class: 'home-lead' }, 'What is your name? Find yourself once and your home page shows your tournaments, live rounds and results.'),
      node('label', { class: 'home-label', for: 'home-q' }, 'Your name'),
      form, status, list),
    node('div', { class: 'home-foot' }, browseBtn('Just browse tournaments')));
  const search = async () => {
    const v = validatePlayerQuery({ q: input.value, fed: fed.value.trim().toUpperCase() });
    list.replaceChildren();
    status.className = 's-count';
    if (!v.ok) { status.textContent = v.message; status.className = 's-count err'; return; }
    lastQuery = { q: input.value.trim(), fed: v.value.fed || '' };
    status.textContent = 'Searching Chess-Results…';
    try {
      const d = await searchPlayers(input.value.trim(), v.value.fed, ctrl.signal);
      if (my !== run) return;
      status.textContent = d.players.length
        ? `${d.players.length} player${d.players.length === 1 ? '' : 's'}${d.truncated ? ' (limit reached, type more of the name)' : ''} · tap “This is me” on yours`
        : 'No players found. Check the spelling, or clear the federation.';
      list.replaceChildren(...d.players.map((p) => {
        const pick = node('button', { type: 'button', class: 'me-toggle home-pick' }, icon(...P.me), 'This is me');
        pick.addEventListener('click', () => setMe(p)); // the app redraws home when the saved player changes
        const meta = [p.federation, p.fideId ? `FIDE ${p.fideId}` : '', `${p.events} event${p.events === 1 ? '' : 's'}`, p.club].filter(Boolean).join(' · ');
        return node('li', { class: 'pl-row' },
          node('a', { class: 'pl-main', href: careerHref(p.key), 'data-pl': '1' }, avatar(p.name, 'mini-avatar'),
            node('span', { class: 'pl-body' }, node('span', { class: 'pl-name' }, p.name), node('span', { class: 'pl-meta' }, meta))),
          pick);
      }));
    } catch (e) {
      if (e?.name === 'AbortError' || my !== run) return;
      status.textContent = e?.message || 'Search failed. Try again.'; status.className = 's-count err';
    }
  };
  form.addEventListener('submit', (ev) => { ev.preventDefault(); search(); });
  if (lastQuery.q) search(); else input.focus({ preventScroll: true });
}

// ---------- saved: your tournaments ----------
async function showMine(me) {
  const my = run;
  const forget = node('button', { type: 'button', class: 'secondary home-forget' }, icon(...P.swap), 'Not you?');
  forget.addEventListener('click', () => { if (isMe(me)) clearMe(); });
  const head = node('section', { class: 'home-hero home-me', 'aria-label': 'Welcome back' },
    avatar(me.name),
    node('div', { class: 'home-me-body' },
      node('p', { class: 'home-kicker' }, 'Welcome back'),
      node('h2', { class: 'home-title' }, me.name, ' ', youTag())),
    node('div', { class: 'home-actions' },
      node('a', { class: 'primary home-career', href: careerHref(me.key), 'data-pl': '1' }, icon(...P.chart), 'Your career'),
      forget));
  const body = node('div', { class: 'home-body' });
  root.replaceChildren(head, body, node('div', { class: 'home-foot' }, browseBtn()));
  let c = careers.get(me.key);
  if (!c) {
    body.replaceChildren(node('p', { class: 'status', role: 'status' }, 'Loading your tournaments from Chess-Results…'));
    try {
      c = await fetchCareer(me.key, ctrl.signal);
      careers.set(me.key, c);
    } catch (e) {
      if (e?.name === 'AbortError' || my !== run) return;
      const retry = node('button', { type: 'button', class: 'secondary' }, 'Try again');
      retry.addEventListener('click', () => showHome());
      body.replaceChildren(node('p', { class: 'status err', role: 'status' }, e?.message || 'Could not load your tournaments.'), retry);
      return;
    }
  }
  if (my !== run) return;
  const ts = c.tournaments ?? [];
  if (!ts.length) {
    body.replaceChildren(node('p', { class: 'status', role: 'status' }, 'No tournaments found for you on Chess-Results yet.'));
    return;
  }
  const live = ts.filter((t) => t.endDate && t.endDate >= today());
  const rest = ts.filter((t) => !live.includes(t));
  const blocks = [];
  const secs = [];
  if (live.length) {
    const sec = tournamentList(live, undefined, { filter: false });
    secs.push([sec, live]);
    sec.classList.add('home-live');
    sec.querySelector('h3')?.replaceChildren(node('span', { class: 'sec-ic live-dot', 'aria-hidden': 'true' }, icon(...P.live)), `Playing now (${live.length})`);
    blocks.push(sec);
  }
  if (rest.length) {
    const sec = tournamentList(rest, undefined, { filter: false });
    secs.push([sec, rest]);
    const h = sec.querySelector('h3');
    if (h?.lastChild) h.lastChild.textContent = `Your tournaments (${rest.length})`;
    blocks.push(sec);
  }
  const cards = blocks.map((b) => node('div', { class: 'card home-card' }, b));
  // One filter over both lists; a list with no matches hides with its card.
  const bar = ts.length >= FILTER_MIN ? tournamentFilterBar(ts, describeCareerT, (items, filtering) => {
    const hit = new Set(items);
    secs.forEach(([sec, part], i) => { sec.setItems(part.filter((t) => hit.has(t)), filtering); cards[i].hidden = sec.hidden; });
  }) : '';
  body.replaceChildren(...[bar, ...cards].filter(Boolean));
  applyWidths(body);
}
