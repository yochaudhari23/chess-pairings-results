// The filter bar over a tournament list: a text box (name or place) and chips for status and year.
// It pins under the site header while its list scrolls (CSS: .tf-bar is sticky).
import { node, icon } from './dom.js';
import { matchesTournament, filterChips } from '../shared/tfilter.js';

const FILTER_IC = ['M3 5h18', 'M6 12h12', 'M10 19h4'];
const X_IC = ['M6 6l12 12', 'M18 6 6 18'];
const today = () => new Date().toISOString().slice(0, 10);
let seq = 0;

/** Lists shorter than this get no filter bar. */
export const FILTER_MIN = 4;

/**
 * Build a filter bar for `items`. `describe(item)` gives { name, place, start, end }.
 * `onChange(matching, filtering)` runs on every change (and not at creation): `filtering` is true while
 * any filter is set. Returns the bar element.
 */
export function tournamentFilterBar(items, describe, onChange, { noun = 'tournament' } = {}) {
  const id = `tf-${++seq}`;
  const day = today();
  const entries = items.map((it) => ({ it, e: describe(it) }));
  const hasPlace = entries.some(({ e }) => e.place);
  const f = { q: '', status: '', year: '' };

  const input = node('input', { id, type: 'search', autocomplete: 'off', spellcheck: 'false', maxlength: '60',
    placeholder: hasPlace ? 'Filter by name or place' : 'Filter by tournament name' });
  const clear = node('button', { type: 'button', class: 'clear-btn', 'aria-label': 'Clear the filter', hidden: '' }, icon(...X_IC));
  const count = node('p', { class: 'tf-count', role: 'status', 'aria-live': 'polite' });
  const { statuses, years } = filterChips(entries.map(({ e }) => e), day);

  const chip = (group, key, label, n) => node('button', { type: 'button', class: 'tf-chip', 'aria-pressed': 'false', 'data-group': group, 'data-key': key },
    label, n === undefined ? '' : node('span', { class: 'tf-n' }, String(n)));
  const all = chip('all', '', 'All', items.length);
  const chips = [all, ...statuses.map((s) => chip('status', s.key, s.label, s.count)), ...years.map((y) => chip('year', y.key, y.label, y.count))];
  const chipRow = chips.length > 1 ? node('div', { class: 'tf-chips', role: 'group', 'aria-label': `Show ${noun}s` }, ...chips) : '';

  const plural = (n) => `${n} ${noun}${n === 1 ? '' : 's'}`;
  function update(notify = true) {
    const filtering = Boolean(f.q.trim() || f.status || f.year);
    const hits = entries.filter(({ e }) => matchesTournament(e, f, day)).map(({ it }) => it);
    for (const c of chips) {
      const g = c.dataset.group;
      c.setAttribute('aria-pressed', String(g === 'all' ? !f.status && !f.year : f[g] === c.dataset.key));
    }
    clear.hidden = !f.q;
    count.textContent = !filtering ? `${plural(items.length)} · newest first`
      : hits.length ? `Showing ${hits.length} of ${plural(items.length)}` : `No ${noun}s match. Clear the filter to see all ${items.length}.`;
    if (notify) onChange(hits, filtering);
  }

  input.addEventListener('input', () => { f.q = input.value; update(); });
  clear.addEventListener('click', () => { input.value = ''; f.q = ''; update(); input.focus(); });
  for (const c of chips) {
    c.addEventListener('click', () => {
      const g = c.dataset.group;
      if (g === 'all') { f.status = ''; f.year = ''; }
      else f[g] = f[g] === c.dataset.key ? '' : c.dataset.key;
      update();
    });
  }
  update(false);

  return node('div', { class: 'tf-bar' },
    node('label', { class: 'sr', for: id }, `Filter ${noun}s`),
    node('div', { class: 'filter-box' }, icon(...FILTER_IC), input, clear),
    chipRow, count);
}
