import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tournamentStatus, tournamentYear, matchesTournament, filterChips, fold } from '../shared/tfilter.js';

const T = '2027-01-02';
const list = [
  { name: 'MCT International FIDE Rapid', place: 'Mumbai', start: '2026-12-31', end: '2027-01-03' },
  { name: 'Goa Open Blitz', place: 'Panaji', start: '2027-01-10', end: '2027-01-12' },
  { name: 'Pune Winter Classical', place: 'Pune', end: '2026-12-20' },
  { name: 'Köln Open', place: '', end: '2025-08-01' },
  { name: 'No dates' },
];

test('status: live, upcoming, finished; missing dates count as finished', () => {
  assert.deepEqual(list.map((e) => tournamentStatus(e, T)), ['live', 'upcoming', 'finished', 'finished', 'finished']);
  assert.equal(tournamentStatus({ end: T }, T), 'live'); // ends today
});

test('year comes from the end date, else the start date', () => {
  assert.deepEqual(list.map(tournamentYear), ['2027', '2027', '2026', '2025', '']);
  assert.equal(tournamentYear({ start: '2024-05-01' }), '2024');
});

test('text filter: every word in name or place, case and accents ignored', () => {
  const names = (f) => list.filter((e) => matchesTournament(e, f, T)).map((e) => e.name);
  assert.deepEqual(names({ q: 'mumbai rapid' }), ['MCT International FIDE Rapid']);
  assert.deepEqual(names({ q: 'KOLN' }), ['Köln Open']);
  assert.deepEqual(names({ q: '  ' }).length, 5);
  assert.deepEqual(names({ q: 'open', status: 'upcoming' }), ['Goa Open Blitz']);
  assert.deepEqual(names({ year: '2026' }), ['Pune Winter Classical']);
  assert.equal(fold('Ärger'), 'arger');
});

test('chips: statuses present in fixed order, years newest first, counts', () => {
  const c = filterChips(list, T);
  assert.deepEqual(c.statuses.map((s) => [s.key, s.count]), [['live', 1], ['upcoming', 1], ['finished', 3]]);
  assert.deepEqual(c.years.map((y) => [y.key, y.count]), [['2027', 2], ['2026', 1], ['2025', 1]]);
});

test('chips: one status or one year offers no chips for it', () => {
  const c = filterChips([{ name: 'a', end: '2025-01-01' }, { name: 'b', end: '2025-02-01' }], T);
  assert.deepEqual(c, { statuses: [], years: [] });
});
