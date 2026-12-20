import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parsePlayerPage } from '../shared/parser.js';
import { parseComparePair } from '../shared/ids.js';
import {
  recordFromGames, meetingsIn, headToHead, formatScore, eloExpected, sharedTournaments, sourceNumber, ratingNumber,
} from '../shared/compare.js';

const fx = (n) => readFileSync(new URL(`./fixtures/${n}.html`, import.meta.url), 'utf8');

test('compare pair from the URL', () => {
  assert.deepEqual(parseComparePair('24-1'), { a: 24, b: 1 });
  assert.deepEqual(parseComparePair(' 3-45 '), { a: 3, b: 45 });
  for (const bad of ['', '24', '24-', '-1', '0-1', '1-1', '1-2-3', '1,2', 'a-b', '12345-1', '1 - 2', null]) {
    assert.equal(parseComparePair(bad), null, String(bad));
  }
});

test('record in this tournament: wins, draws, losses, byes and pending kept apart', () => {
  const titled = parsePlayerPage(fx('player-fide-titled'), 1);
  assert.deepEqual(recordFromGames(titled.games), { win: 5, draw: 0, loss: 1, forfeitWin: 0, forfeitLoss: 0, bye: 0, pending: 0, other: 0 });
  const pending = parsePlayerPage(fx('player-unrated-pending'), 3);
  assert.deepEqual(recordFromGames(pending.games), { win: 1, draw: 1, loss: 0, forfeitWin: 0, forfeitLoss: 0, bye: 0, pending: 1, other: 0 });
  const bye = parsePlayerPage(fx('player-bye'), 47);
  assert.equal(recordFromGames(bye.games).bye, 1);
  assert.equal(recordFromGames(bye.games).loss, 4);
  const forfeits = recordFromGames([
    { kind: 'forfeit', outcome: 'win' }, { kind: 'forfeit', outcome: 'loss' }, { kind: 'other', result: '½ - 0' },
  ]);
  assert.deepEqual(forfeits, { win: 0, draw: 0, loss: 0, forfeitWin: 1, forfeitLoss: 1, bye: 0, pending: 0, other: 1 });
});

test('meetings are matched by the opponent starting number only', () => {
  const { games } = parsePlayerPage(fx('player-fide-titled'), 1);
  const m = meetingsIn(games, 3);
  assert.equal(m.length, 1);
  assert.equal(m[0].round, 5);
  assert.equal(m[0].outcome, 'loss');
  assert.deepEqual(meetingsIn(games, 999), []);
  assert.deepEqual(meetingsIn(games, null), []);
  // A bye has no opponent number and never counts as a meeting.
  assert.deepEqual(meetingsIn(parsePlayerPage(fx('player-bye'), 47).games, null), []);
});

test('head-to-head scores games played; forfeits and pending are counted apart', () => {
  const s = headToHead([
    { kind: 'played', outcome: 'win' }, { kind: 'played', outcome: 'draw' }, { kind: 'played', outcome: 'loss' },
    { kind: 'played', outcome: 'win' }, { kind: 'forfeit', outcome: 'win' }, { kind: 'pending' }, { kind: 'other' },
  ]);
  assert.deepEqual(s, { played: 4, aWins: 2, draws: 1, bWins: 1, aForfeitWins: 1, bForfeitWins: 0, pending: 1, other: 1, aScore: 2.5, bScore: 1.5 });
  assert.equal(headToHead([]).played, 0);
});

test('number helpers', () => {
  assert.equal(formatScore(2.5), '2½');
  assert.equal(formatScore(0.5), '½');
  assert.equal(formatScore(0), '0');
  assert.equal(formatScore(3), '3');
  assert.equal(sourceNumber('5,5'), 5.5);
  assert.equal(sourceNumber('5'), 5);
  assert.equal(sourceNumber(''), null);
  assert.equal(sourceNumber('x'), null);
  assert.equal(ratingNumber('2064'), 2064);
  assert.equal(ratingNumber('0'), null);
  assert.equal(ratingNumber(null), null);
  assert.equal(eloExpected('1500', '1500'), 0.5);
  assert.ok(Math.abs(eloExpected('2000', '1600') - 0.909) < 0.001);
  assert.equal(eloExpected('2000', null), null);
});

test('shared tournaments: both players listed, current one excluded, newest first', () => {
  const a = [
    { id: 'tnr1', name: 'Open A', endDate: '2025-05-01', snr: 4, playedAs: 'Doe, Jan' },
    { id: 'tnr2', name: 'Open B', endDate: '2026-02-01', snr: 7, playedAs: 'Doe, Jan' },
    { id: 'tnr3', name: 'Only A', endDate: '2026-03-01', snr: 1, playedAs: 'Doe, Jan' },
    { id: 'tnr9', name: 'Current', endDate: '2026-12-01', snr: 2, playedAs: 'Doe, Jan' },
    { id: 'tnr5', name: 'No number', endDate: '2024-01-01', snr: null, playedAs: 'Doe, Jan' },
  ];
  const b = [
    { id: 'tnr2', name: 'Open B', endDate: '2026-02-01', snr: 12, playedAs: 'Roe, Ann' },
    { id: 'tnr1', name: 'Open A', endDate: '2025-05-01', snr: 3, playedAs: 'Roe, A.' },
    { id: 'tnr9', name: 'Current', endDate: '2026-12-01', snr: 5, playedAs: 'Roe, Ann' },
    { id: 'tnr5', name: 'No number', endDate: '2024-01-01', snr: 8, playedAs: 'Roe, Ann' },
  ];
  assert.deepEqual(sharedTournaments(a, b, 'tnr9'), [
    { id: 'tnr2', name: 'Open B', endDate: '2026-02-01', snrA: 7, snrB: 12, asA: 'Doe, Jan', asB: 'Roe, Ann' },
    { id: 'tnr1', name: 'Open A', endDate: '2025-05-01', snrA: 4, snrB: 3, asA: 'Doe, Jan', asB: 'Roe, A.' },
  ]);
  assert.deepEqual(sharedTournaments(a, [], 'tnr9'), []);
  assert.deepEqual(sharedTournaments(null, b, 'tnr9'), []);
});

test('outcomeCode and scoreByRatingBand', async () => {
  const { outcomeCode, scoreByRatingBand } = await import('../shared/compare.js');
  assert.equal(outcomeCode({ kind: 'played', outcome: 'win' }).code, 'W');
  assert.equal(outcomeCode({ kind: 'forfeit', outcome: 'loss' }).code, '−');
  assert.equal(outcomeCode({ kind: 'pending' }).cls, 'pending');
  const bands = scoreByRatingBand([
    { kind: 'played', outcome: 'win', opponent: { rating: '1450' } },
    { kind: 'played', outcome: 'draw', opponent: { rating: '1500' } },
    { kind: 'played', outcome: 'loss', opponent: { rating: null } },
    { kind: 'forfeit', outcome: 'win', opponent: { rating: '1500' } },
  ]);
  assert.deepEqual(bands.find((b) => b.label === '1400–1599'), { label: '1400–1599', played: 2, score: 1.5 });
  assert.deepEqual(bands.find((b) => b.label === 'Unrated'), { label: 'Unrated', played: 1, score: 0 });
});
