import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseTournamentSearch } from '../shared/parser.js';
import { validateSearch, SEARCH_DEFAULTS } from '../shared/search.js';

test('parseTournamentSearch reads ids, dates and state', () => {
  const r = parseTournamentSearch(readFileSync(new URL('./fixtures/tournament-search.html', import.meta.url), 'utf8'));
  assert.equal(r.found, 2);
  assert.equal(r.rows.length, 2);
  assert.equal(r.rows[0].id, 'tnr1000001');
  assert.equal(r.rows[0].name, 'Sample Open 2026');
  assert.equal(r.rows[0].from, '2026-12-12');
  assert.equal(r.rows[0].to, '2026-12-13');
  assert.equal(r.rows[0].state, 'Maharashtra');
  assert.equal(r.rows[1].state, 'Tamil Nadu');
});

test('validateSearch defaults and rules', () => {
  assert.equal(SEARCH_DEFAULTS.country, 'IND');
  assert.equal(validateSearch({ from: '2026-12-01', to: '2026-12-31', country: 'IND', state: 'Maharashtra' }).ok, true);
  assert.equal(validateSearch({ from: '2026-12-31', to: '2026-12-01', country: 'IND' }).ok, false);
  assert.equal(validateSearch({ from: 'bad' }).ok, false);
  assert.equal(validateSearch({ country: 'USA', state: 'Texas' }).ok, false);
  assert.equal(validateSearch({ country: 'I1' }).ok, false);
});
