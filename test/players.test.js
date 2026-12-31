import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validatePlayerQuery, nameQueryFields, playerKey, parsePlayerKey, groupPlayers, rankNumber, finishPercent, ordinal,
  careerSummary, winStats, lastTwelveMonths, winByMonth, timeControlOf, winByTimeControl, latestRating,
} from '../shared/players.js';

test('validatePlayerQuery accepts names and FIDE IDs only', () => {
  assert.deepEqual(validatePlayerQuery({ q: ' Rao ', fed: 'ind' }).value, { fide: null, name: 'Rao', fed: 'IND' });
  assert.deepEqual(validatePlayerQuery({ q: '25012345' }).value, { fide: '25012345', name: null, fed: '' });
  assert.equal(validatePlayerQuery({ q: 'Rao, Arjun' }).ok, true);
  assert.equal(validatePlayerQuery({ q: "O'Neil-Smith" }).ok, true);
  assert.equal(validatePlayerQuery({ q: 'R' }).ok, false);
  assert.equal(validatePlayerQuery({ q: '<script>' }).ok, false);
  assert.equal(validatePlayerQuery({ q: 'https://x.y' }).ok, false);
  assert.equal(validatePlayerQuery({ q: 'Rao', fed: 'IN' }).ok, false);
});

test('nameQueryFields splits surname and first names', () => {
  assert.deepEqual(nameQueryFields('Rao, Arjun'), [{ last: 'Rao', first: 'Arjun' }]);
  assert.deepEqual(nameQueryFields('Rao'), [{ last: 'Rao', first: '' }]);
  assert.deepEqual(nameQueryFields('Arjun Rao'), [{ last: 'Rao', first: 'Arjun' }, { last: 'Arjun', first: 'Rao' }]);
});

test('player keys round-trip and reject bad input', () => {
  assert.equal(playerKey({ fideId: '25012345', name: 'X' }), 'fide:25012345');
  assert.equal(playerKey({ name: 'Rao, Arjun', federation: 'IND' }), 'name:Rao, Arjun@IND');
  assert.deepEqual(parsePlayerKey('fide:25012345'), { fide: '25012345', name: null, fed: '' });
  assert.deepEqual(parsePlayerKey('name:Rao, Arjun@IND'), { fide: null, name: 'Rao, Arjun', fed: 'IND' });
  assert.deepEqual(parsePlayerKey('name:Rao, Arjun'), { fide: null, name: 'Rao, Arjun', fed: '' });
  assert.equal(parsePlayerKey('name:<b>'), null);
  assert.equal(parsePlayerKey('fide:12'), null);
  assert.equal(parsePlayerKey('https://evil'), null);
});

test('groupPlayers merges rows by FIDE ID or name + federation', () => {
  const t = (id, end) => ({ id, name: `T ${id}` });
  const rows = [
    { name: 'Rao, Arjun', fideId: '25012345', federation: 'IND', tournament: t('tnr1'), endDate: '2026-05-01' },
    { name: 'Rao Arjun', fideId: '25012345', federation: 'IND', tournament: t('tnr2'), endDate: '2026-11-01' },
    { name: 'Rao, Vihaan', fideId: null, federation: 'IND', tournament: t('tnr3'), endDate: '2026-02-01' },
    { name: 'Vihaan Rao', fideId: null, federation: 'IND', tournament: t('tnr4'), endDate: '2026-03-01' },
    { name: 'Rao, Vihaan', fideId: null, federation: 'IND', tournament: t('tnr4'), endDate: '2026-03-01' },
  ];
  const g = groupPlayers(rows);
  assert.equal(g.length, 2);
  assert.equal(g[0].events, 2);
  assert.equal(g.find((p) => p.fideId).name, 'Rao Arjun');
  assert.equal(g.find((p) => p.fideId).lastEnd, '2026-11-01');
  assert.equal(g.find((p) => !p.fideId).key, 'name:Vihaan Rao@IND');
});

test('ranks, finishes and summary', () => {
  assert.equal(rankNumber('3'), 3);
  assert.equal(rankNumber(''), null);
  assert.equal(finishPercent({ rank: '1', players: '214' }), 1);
  assert.equal(finishPercent({ rank: '50', players: '100' }), 50);
  assert.equal(ordinal(1), '1st'); assert.equal(ordinal(12), '12th'); assert.equal(ordinal(22), '22nd');
  const s = careerSummary([{ rank: '1', players: '10' }, { rank: '5', players: '10' }, { rank: null, players: '8' }]);
  assert.deepEqual(s, { events: 3, won: 1, best: 1, avgFinish: 30 });
});

test('win percentage counts draws as half and skips forfeits and byes', () => {
  const g = (kind, outcome) => ({ kind, outcome });
  const s = winStats([g('played', 'win'), g('played', 'draw'), g('played', 'loss'), g('played', 'win'), g('forfeit', 'win'), g('bye', null)]);
  assert.deepEqual(s, { played: 4, points: 2.5, won: 2, winPct: 63, wonPct: 50 });
  assert.equal(winStats([]).winPct, null);
});

test('months, time controls and latest rating', () => {
  const m = lastTwelveMonths(new Date(Date.UTC(2026, 11, 28)));
  assert.equal(m.length, 12); assert.equal(m[0], '2026-01'); assert.equal(m[11], '2026-12');
  const loaded = [
    { name: 'Pune Rapid Open', endDate: '2026-12-10', player: { rating: '1650', title: null }, games: [{ kind: 'played', outcome: 'win' }] },
    { name: 'Classical Cup', endDate: '2026-11-02', player: { rating: '1600', title: 'AFM' }, games: [{ kind: 'played', outcome: 'loss' }] },
  ];
  const byM = winByMonth(loaded, m);
  assert.equal(byM[11].winPct, 100); assert.equal(byM[10].winPct, 0); assert.equal(byM[0].winPct, null);
  assert.equal(timeControlOf('[Blitz] Open'), 'blitz'); assert.equal(timeControlOf('Standard Open'), 'classical'); assert.equal(timeControlOf('Open'), null);
  assert.deepEqual(winByTimeControl(loaded).rapid, { played: 1, winPct: 100 });
  assert.deepEqual(latestRating(loaded), { rating: 1650, title: null });
});

test('playerDetails: newest non-empty value per detail, skips per-tournament fields and 0 ratings', async () => {
  const { playerDetails } = await import('../shared/players.js');
  const older = { id: 'tnr1', name: 'Old Open', endDate: '2025-05-01', info: [
    { label: 'Club/City', value: 'Pune' }, { label: 'Year of birth', value: '2012' }, { label: 'Rating international', value: '1450' }, { label: 'Points', value: '4' } ] };
  const newer = { id: 'tnr2', name: 'New Open', endDate: '2026-11-01', info: [
    { label: 'Name', value: 'X' }, { label: 'Starting rank', value: '7' }, { label: 'Club/City', value: 'Kolhapur' },
    { label: 'Rating international', value: '0' }, { label: 'Performance rating', value: '1600' }, { label: 'Federation', value: 'IND' } ] };
  const d = playerDetails([older, newer]);
  const get = (l) => d.find((x) => x.label === l);
  assert.equal(get('Club/City').value, 'Kolhapur');
  assert.equal(get('Club/City').from.id, 'tnr2');
  assert.equal(get('Rating international').value, '1450');
  assert.equal(get('Year of birth').value, '2012');
  assert.equal(get('Federation').value, 'IND');
  for (const l of ['Name', 'Starting rank', 'Points', 'Performance rating']) assert.equal(get(l), undefined);
  assert.deepEqual(playerDetails(null), []);
});

test('samePlayer: FIDE ID first, else name words in any order and federation', async () => {
  const { samePlayer, nameWords } = await import('../shared/players.js');
  assert.equal(nameWords('Maktedar, Shaurya'), nameWords('Shaurya  MAKTEDAR'));
  const me = { key: 'name:Shaurya Maktedar@IND', name: 'Shaurya Maktedar', fideId: null, federation: 'IND' };
  assert.equal(samePlayer(me, { name: 'Maktedar, Shaurya' }), true);
  assert.equal(samePlayer(me, { name: 'Maktedar, Shaurya', federation: 'IND' }), true);
  assert.equal(samePlayer(me, { name: 'Maktedar, Shaurya', federation: 'USA' }), false);
  assert.equal(samePlayer(me, { name: 'Maktedar, Shreya' }), false);
  const fm = { key: 'fide:547047801', name: 'Garg, Chiraksh Tarun', fideId: '547047801' };
  assert.equal(samePlayer(fm, { name: 'Someone Else', fideId: '547047801' }), true);
  assert.equal(samePlayer(fm, { name: 'Garg, Chiraksh Tarun', fideId: '1' }), false);
  assert.equal(samePlayer(null, { name: 'x' }), false);
});
