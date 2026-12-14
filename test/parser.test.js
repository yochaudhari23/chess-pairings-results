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
    whiteInfo: { snr: 24, title: null, rating: null, points: '0' },
    blackInfo: { snr: 1, title: null, rating: '1404', points: '0' },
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
  assert.deepEqual(b.whiteInfo, { snr: 31, title: null, rating: '1500', points: '0' });
  assert.deepEqual(b.blackInfo, { snr: 1, title: 'FM', rating: '2064', points: '0' });
  const u7 = parsePairingsPage(fx('round1-completed-forfeit-bye'), 1).boards;
  assert.equal(u7[0].whiteInfo.rating, null); // listed as 0
  assert.equal(u7[0].blackInfo.rating, '1404');
  assert.equal(u7[23].blackInfo.snr, null); // bye has no player link
});

test('pairings carry each side\'s points before the round', () => {
  const r2 = parsePairingsPage(fx('round2-pending'), 2).boards;
  assert.ok(r2.every((b) => b.whiteInfo.points !== null));
  assert.ok(r2.some((b) => Number(String(b.whiteInfo.points).replace(',', '.')) > 0), 'some player already has points in round 2');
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

test('player page: unlinked opponents still get their starting number from SNo', () => {
  const r = parsePlayerPage(fx('player-unlinked-opponents'), 46);
  assert.equal(r.player.name, 'Sample, Player');
  assert.equal(r.games.length, 9);
  assert.deepEqual(r.games.slice(0, 5).map((g) => g.opponent.snr), [241, 157, 179, 15, 17]);
  assert.equal(r.games[3].opponent.title, 'IM');
  assert.equal(r.games[3].outcome, 'draw');
  assert.equal(r.games[7].result, '- 0K'); // kept as reported
  assert.equal(r.games[7].kind, 'other');
  const last = r.games[8]; // "not paired", SNo -2: no starting number
  assert.equal(last.opponent.snr, null);
  assert.equal(last.opponent.name, 'not paired');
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

import { parseSearchForm, parsePlayerSearch, selectPlayerTournaments, normalizePlayerName, nameSearchFields, nameKey, nameSearchVariants } from '../shared/parser.js';

test('search form: hidden ASP.NET state is extracted', () => {
  const f = parseSearchForm(fx('search-form'));
  assert.deepEqual(Object.keys(f).sort(), ['__EVENTVALIDATION', '__VIEWSTATE', '__VIEWSTATEGENERATOR']);
  assert.ok(f.__VIEWSTATE.length > 100);
  assert.throws(() => parseSearchForm('<form></form>'), PairingsError);
});

test('player search by FIDE ID: every row, newest first, varied spellings kept', () => {
  const r = parsePlayerSearch(fx('search-by-fide'));
  assert.equal(r.found, 169);
  assert.equal(r.rows.length, 169);
  assert.deepEqual(r.rows[0], {
    name: 'Abe Sampleton, Neil', fideId: '12345678', federation: 'IND', club: null,
    tournament: { id: 'tnr583293', name: 'Asia Youth Chess Championship' }, snr: 138,
    endDate: '2021-10-31', rank: '92', rounds: '9', players: '210',
  });
  const s = selectPlayerTournaments(r.rows, { fideId: '12345678', name: 'whatever' });
  assert.equal(s.matchedBy, 'fide');
  assert.equal(s.tournaments.length, 169);
  assert.ok(s.tournaments.some((t) => t.id === 'tnr1550733')); // includes the current tournament
  const dates = s.tournaments.map((t) => t.endDate);
  assert.deepEqual(dates, [...dates].sort().reverse());
  assert.ok(new Set(s.tournaments.map((t) => t.playedAs)).size > 3);
});

test('player search by name: only exact name + federation matches are kept', () => {
  const prefix = parsePlayerSearch(fx('search-by-name-prefix'));
  assert.ok(new Set(prefix.rows.map((x) => x.name)).size > 5); // the source matches surname prefixes
  const none = selectPlayerTournaments(prefix.rows, { name: 'Alex Tom Testname,', federation: 'IND' });
  assert.equal(none.tournaments.length, 0); // "Testname, Alex" is a different spelling, not assumed to be the same person
  const exact = selectPlayerTournaments(parsePlayerSearch(fx('search-by-exact-name')).rows, { name: 'Alex Tom Testname,', federation: 'IND' });
  assert.equal(exact.matchedBy, 'name');
  assert.equal(exact.tournaments.length, 5);
  assert.equal(exact.tournaments[0].name, 'Next Move Chess Tournament – S'); // shortened by the source, kept as reported
  assert.equal(selectPlayerTournaments(prefix.rows, { name: 'Testname, Kim', federation: 'USA' }).tournaments.length, 0);
});

test('name helpers', () => {
  assert.equal(normalizePlayerName('  Alex  Tom Testname, '), 'alex tom testname');
  assert.equal(normalizePlayerName('Sampleton,Neil'), 'sampleton neil');
  assert.equal(normalizePlayerName('Sampleton,Neil'), normalizePlayerName('sampleton, neil'));
  assert.deepEqual(nameSearchFields('Sampleton, Neil Abe'), { last: 'Sampleton', first: 'Neil Abe' });
  assert.deepEqual(nameSearchFields('Alex Tom Testname,'), { last: 'Alex Tom Testname', first: '' });
});

test('names: punctuation is dropped, inner spaces kept, only the ends trimmed', () => {
  assert.equal(normalizePlayerName(' Reddy,  Heyan. '), 'reddy heyan');
  assert.equal(normalizePlayerName('Reddy Heyan'), normalizePlayerName('Reddy, Heyan,'));
  assert.equal(normalizePlayerName('Doe,Jan'), 'doe jan');
  assert.equal(normalizePlayerName('Kumar, A.B. (IND)'), 'kumar a b ind');
  assert.equal(normalizePlayerName("O'Brien-Smith, Zoë"), "o'brien-smith zoe");
  assert.equal(normalizePlayerName('--, Doe!!'), 'doe');
  assert.deepEqual(nameSearchFields(' Kumar., A.B. '), { last: 'Kumar', first: 'A B' });
  assert.deepEqual(nameSearchFields('Doe;Jan'), { last: 'Doe Jan', first: '' });
  assert.deepEqual(nameSearchFields("O'Brien, Jean-Luc,"), { last: "O'Brien", first: 'Jean-Luc' });
});

test('player search: empty or unrecognised result', () => {
  assert.deepEqual(parsePlayerSearch('<h2>Player-Database of Chess-Results</h2> With this selection 0 players were found.'), { found: 0, rows: [] });
  assert.throws(() => parsePlayerSearch('<html>maintenance</html>'), PairingsError);
});

test('name order: the same person under "First Last" and "Last, First" is one key', () => {
  assert.equal(nameKey('Deven Yogesh Chaudhari,'), nameKey('Chaudhari, Deven Yogesh'));
  assert.notEqual(nameKey('Deven Yogesh Chaudhari'), nameKey('Deven Chaudhari'));
  assert.deepEqual(nameSearchVariants('Chaudhari, Deven Yogesh'), [
    { last: 'Chaudhari', first: 'Deven Yogesh' }, { last: 'Deven Yogesh Chaudhari', first: '' }, { last: 'Chaudhari Deven Yogesh', first: '' }]);
  assert.deepEqual(nameSearchVariants('Deven Yogesh Chaudhari,'), [
    { last: 'Chaudhari', first: 'Deven Yogesh' }, { last: 'Deven Yogesh Chaudhari', first: '' }, { last: 'Chaudhari Deven Yogesh', first: '' }]);
  assert.deepEqual(nameSearchVariants('Madonna'), [{ last: 'Madonna', first: '' }]);
  assert.deepEqual(nameSearchVariants(' , '), []);
});

test('tournaments are listed whichever order the name was typed in', () => {
  const row = (name, id, snr) => ({ name, fideId: null, federation: 'IND', tournament: { id, name: id }, endDate: '2026-01-01', snr, rank: '1', rounds: 5, players: 20 });
  const rows = [row('Deven Yogesh Chaudhari,', 'tnr1', 22), row('Chaudhari, Deven Yogesh', 'tnr2', 13), row('Chaudhari, Deven Yogesh', 'tnr2', 13), row('Chaudhari, Deven Kumar', 'tnr3', 4), row('Deven Yogesh Chaudhari', 'tnr4', 9)];
  for (const name of ['Deven Yogesh Chaudhari', 'Chaudhari, Deven Yogesh']) {
    const r = selectPlayerTournaments(rows, { name, fideId: null, federation: 'IND' });
    assert.deepEqual(r.tournaments.map((t) => t.id).sort(), ['tnr1', 'tnr2', 'tnr4'], name);
  }
});

import { parseDetailsPage, safeLink } from '../shared/parser.js';
import { buildDetailsUrl } from '../shared/source.js';

test('details page: announcement, info rows, links and download files', () => {
  const d = parseDetailsPage(fx('details'));
  assert.match(d.tournament.name, /^Sample Chess Tournament/);
  assert.deepEqual(d.rounds, [1, 2, 3, 4, 5, 6]);
  assert.match(d.announcement, /^Categories: UNDER-09/);
  assert.match(d.announcement, /Registration link: https:\/\/example\.org/);
  assert.ok(d.announcement.includes('\n'));
  const get = (l) => d.info.find((x) => x.label === l);
  assert.equal(get('Number of rounds').value, '6');
  assert.equal(get('Date').value, '2026/12/13');
  assert.equal(get('Time control (Rapid)').value, '25+10');
  assert.equal(get('Pairing program').links[1].href, 'https://s2.chess-results.com/DownloadTurnier.Aspx?art=1');
  const groups = Object.fromEntries(d.linkGroups.map((g) => [g.label, g.items]));
  assert.deepEqual(groups.Links.map((l) => l.text), ['FaceBook', 'GoogleMaps', 'Youtube', 'Link with tournament calendar']);
  assert.equal(groups['Download Files'][0].href, 'https://s2.chess-results.com/UploadData.aspx?lan=1&tnr=1548857&Uid=1'); // relative link resolved
  assert.match(d.sourceNote, /last update 13\.12\.2026/);
});

test('details page: unknown tournament and unrecognised layout', () => {
  assert.throws(() => parseDetailsPage(fx('tournament-not-found')), (e) => e.code === 'tournament_not_found');
  assert.throws(() => parseDetailsPage('<h2>Some tournament</h2><p>nothing</p>'), (e) => e.code === 'unsupported_format');
});

test('links: only http(s) survive', () => {
  assert.equal(safeLink('javascript:alert(1)'), null);
  assert.equal(safeLink('data:text/html,x'), null);
  assert.equal(safeLink('mailto:a@b.c'), null);
  assert.equal(safeLink('UploadData.aspx?lan=1&amp;tnr=5'), 'https://s2.chess-results.com/UploadData.aspx?lan=1&tnr=5');
  assert.equal(safeLink('https://example.org/a b'), 'https://example.org/a%20b');
});

test('details URL is built from a validated ID only', () => {
  assert.equal(buildDetailsUrl('TNR1548857'), 'https://s2.chess-results.com/tnr1548857.aspx?lan=1&art=4&turdet=YES&SNode=S0');
  assert.throws(() => buildDetailsUrl('https://evil.example'));
});
