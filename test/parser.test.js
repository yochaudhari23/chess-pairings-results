import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parsePairingsPage, classifyResult, PairingsError } from '../shared/parser.js';

const fx = (n) => readFileSync(new URL(`./fixtures/${n}.html`, import.meta.url), 'utf8');
const fail = (html, round) => {
  try { parsePairingsPage(html, round); } catch (e) { return e; }
  assert.fail('expected PairingsError');
};

test('round 1: name, rounds, completed games, forfeits, bye', () => {
  const r = parsePairingsPage(fx('round1-completed-forfeit-bye'), 1);
  assert.match(r.tournament.name, /^\[Under 7\] SCC Rapid & Blitz Tournament \(Season 4\)/);
  assert.equal(r.tournament.totalRounds, 6);
  assert.deepEqual(r.rounds, [1, 2]); // only rounds the source lists
  assert.equal(r.boards.length, 24);
  assert.deepEqual(r.boards[0], {
    board: '1', white: 'Player 01', black: 'Player 02', result: '0 - 1',
    kind: 'played', outcome: 'black', note: 'Black won',
    whiteInfo: { snr: 24, title: null, rating: null },
    blackInfo: { snr: 1, title: null, rating: '1404' },
  });
  const byResult = (res) => r.boards.find((b) => b.result === res);
  assert.equal(byResult('1 - 0').outcome, 'white');
  assert.equal(byResult('- - +').kind, 'forfeit');
  assert.match(byResult('- - +').note, /Black awarded/);
  assert.match(byResult('+ - -').note, /White awarded/);
  assert.match(byResult('- - -').note, /Double forfeit/);
  assert.equal(r.boards.filter((b) => b.kind === 'pending').length, 0);
  const bye = r.boards[23];
  assert.equal(bye.kind, 'bye');
  assert.equal(bye.black, 'bye');
  assert.equal(bye.result, '1'); // reported value preserved, not rewritten
  assert.match(r.sourceNote, /last update 12\.12\.2026/);
});

test('round 2: published pairings with no results are pending', () => {
  const r = parsePairingsPage(fx('round2-pending'), 2);
  assert.equal(r.round, 2);
  assert.ok(r.boards.length > 0);
  const others = r.boards.filter((b) => b.kind !== 'pending');
  assert.ok(others.every((b) => b.kind === 'bye')); // a bye is the only non-pending row here
  assert.ok(r.boards.filter((b) => b.kind === 'pending').every((b) => b.result === ''));
  assert.ok(r.boards.filter((b) => b.kind === 'pending').length >= 20);
});

test('round listed by source only up to what exists; later round is not yet published', () => {
  const e = fail(fx('round3-not-published'), 3);
  assert.ok(e instanceof PairingsError);
  assert.equal(e.code, 'not_published');
  assert.deepEqual(e.rounds, [1, 2]);
});

test('round beyond total rounds is not found', () => {
  assert.equal(fail(fx('round7-not-found'), 7).code, 'round_not_found');
});

test('unknown tournament', () => {
  assert.equal(fail(fx('tournament-not-found'), 1).code, 'tournament_not_found');
});

test('unsupported layout (team-style headers) is flagged, not guessed', () => {
  const html = `<h2>Team Cup</h2><table><tr><td>Board Pairings</td><td><i><b>Rd.1/5</b></i></td></tr></table>
  <h2>Pairings/Results</h2><h3>Round 1</h3><table class="CRs1"><tr><th>Bo.</th><td>Team A</td><th>Result</th><td>Team B</td></tr>
  <tr><td>1</td><td>A</td><td>2 - 2</td><td>B</td></tr></table>`;
  assert.equal(fail(html, 1).code, 'unsupported_format');
});

test('columns are located by header, not position', () => {
  const html = `<h2>T</h2><table><tr><td>Board Pairings</td><td>Rd.1</td></tr></table><h2>Pairings/Results</h2><h3>Round 1</h3>
  <table class="CRs1"><tr><th>Bo.</th><td>Black</td><th>Result</th><td>White</td></tr>
  <tr><td>7</td><td>Bea</td><td>&frac12; - &frac12;</td><td>Al</td></tr></table>`;
  const [b] = parsePairingsPage(html, 1).boards;
  assert.deepEqual([b.board, b.white, b.black, b.result, b.outcome], ['7', 'Al', 'Bea', '½ - ½', 'draw']);
});

test('classifyResult', () => {
  assert.equal(classifyResult('', 'A', 'B').kind, 'pending');
  assert.equal(classifyResult('1', 'A', 'bye').kind, 'bye');
  assert.equal(classifyResult('+ - -', 'A', 'B').kind, 'forfeit');
  assert.equal(classifyResult('½ - ½', 'A', 'B').outcome, 'draw');
  assert.equal(classifyResult('0 - 0', 'A', 'B').kind, 'other');
  assert.equal(classifyResult('adjourned', 'A', 'B').kind, 'other');
});

import { parseRankingPage, extractSiblings } from '../shared/parser.js';

test('sibling tournaments come from the "Tournament selection" row', () => {
  const s = extractSiblings(fx('round1-completed-forfeit-bye'));
  assert.equal(s.length, 9);
  assert.deepEqual(s[0], { id: 'tnr1550733', label: 'OPEN', current: false });
  assert.deepEqual(s[1], { id: null, label: 'Under 7', current: true });
  assert.equal(s[8].label, 'Blitz');
  assert.deepEqual(extractSiblings('<h2>x</h2>'), []);
});

test('ranking after a round: header-driven columns, rows as reported', () => {
  const r = parseRankingPage(fx('ranking-after-round3'), 3);
  assert.equal(r.round, 3);
  assert.deepEqual(r.rounds, [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(r.columns.slice(0, 4).map((c) => c.label), ['Rk.', 'SNo', 'Name', 'sex']);
  assert.equal(r.columns.at(-1).label, 'TB5');
  assert.equal(r.nameCol, 2);
  assert.ok(r.rows.length > 20);
  assert.ok(r.rows.every((row) => row.length === r.columns.length));
  assert.match(r.rows[0][r.nameCol], /^Player \d+$/);
  assert.equal(r.siblings.length, 9);
});

test('ranking for an unavailable round', () => {
  assert.equal(fail2(fx('ranking-round7-unavailable'), 7).code, 'not_published');
  assert.equal(fail2(fx('tournament-not-found'), 1).code, 'tournament_not_found');
});
function fail2(html, round) {
  try { parseRankingPage(html, round); } catch (e) { return e; }
  assert.fail('expected error');
}

test('final ranking uses a different heading ("Final Ranking after 6 Rounds")', () => {
  const r = parseRankingPage(fx('ranking-final-after-round6'), 6);
  assert.equal(r.round, 6);
  assert.ok(r.rows.length > 20);
  assert.equal(fail2(fx('ranking-final-after-round6'), 5).code, 'unsupported_format'); // wrong round returned
});

import { parsePlayerPage, snrOf, classifyPlayerResult } from '../shared/parser.js';
const failP = (html, snr) => { try { parsePlayerPage(html, snr); } catch (e) { return e; } assert.fail('expected error'); };

test('pairings carry player numbers, titles and ratings (0 = unrated → null)', () => {
  const [b] = parsePairingsPage(fx('pairings-titles-ratings'), 1).boards;
  assert.deepEqual(b.whiteInfo, { snr: 31, title: null, rating: '1500' });
  assert.deepEqual(b.blackInfo, { snr: 1, title: 'FM', rating: '2064' });
  const u7 = parsePairingsPage(fx('round1-completed-forfeit-bye'), 1).boards;
  assert.equal(u7[0].whiteInfo.rating, null); // listed as 0
  assert.equal(u7[0].blackInfo.rating, '1404');
  assert.equal(u7[23].blackInfo.snr, null); // bye has no player link
});

test('ranking rows carry player numbers', () => {
  const r = parseRankingPage(fx('ranking-after-round3'), 3);
  assert.equal(r.meta.length, r.rows.length);
  assert.ok(r.meta.every((m) => Number.isInteger(m.snr)));
});

test('player page: titled FIDE player', () => {
  const r = parsePlayerPage(fx('player-fide-titled'), 1);
  assert.deepEqual(r.player, { snr: 1, name: 'Sample, Player', title: 'FM', rating: '2064', fideId: '12345678', federation: 'IND', points: '5', rank: '4', startingRank: '1' });
  assert.ok(r.info.some((x) => x.label === 'Performance rating'));
  assert.equal(r.games.length, 6);
  assert.deepEqual(r.games[0], {
    round: 1, board: '1', colour: 'black',
    opponent: { name: r.games[0].opponent.name, snr: 31, title: null, rating: '1500', federation: 'IND', points: '1,5' },
    result: '1', kind: 'played', outcome: 'win', note: 'Win',
  });
  assert.equal(r.games[1].colour, 'white');
  assert.equal(r.games[4].outcome, 'loss');
});

test('player page: unrated player, draw and a game not yet played', () => {
  const r = parsePlayerPage(fx('player-unrated-pending'), 3);
  assert.equal(r.player.rating, null);
  assert.equal(r.player.fideId, null);
  assert.equal(r.player.name, 'Sample, Player'); // trailing comma from the source removed
  assert.equal(r.games[0].result, '½');
  assert.equal(r.games[0].outcome, 'draw');
  const last = r.games.at(-1);
  assert.equal(last.kind, 'pending');
  assert.equal(last.result, '');
  assert.equal(last.colour, 'black');
});

test('player page: bye kept as reported', () => {
  const g = parsePlayerPage(fx('player-bye'), 47).games[0];
  assert.equal(g.kind, 'bye');
  assert.equal(g.result, '- 1');
  assert.equal(g.opponent.snr, null);
  assert.equal(g.colour, null);
});

test('player page: unknown player number', () => {
  assert.equal(failP(fx('player-not-found'), 999).code, 'player_not_found');
  assert.equal(failP(fx('tournament-not-found'), 1).code, 'tournament_not_found');
});

test('snrOf / classifyPlayerResult', () => {
  assert.equal(snrOf('<a href="https://chess-results.com/tnr1.aspx?lan=1&amp;art=9&amp;fed=IND&amp;snr=24">x</a>'), 24);
  assert.equal(snrOf('bye'), null);
  assert.equal(classifyPlayerResult('+', 'A').outcome, 'win');
  assert.equal(classifyPlayerResult('-', 'A').outcome, 'loss');
  assert.equal(classifyPlayerResult('', 'A').kind, 'pending');
});
