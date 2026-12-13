import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTournamentInput, parseRound, normalizeTournamentId, parsePlayerNo } from '../shared/ids.js';
import { buildSourceUrl, buildPlayerUrl } from '../shared/source.js';

test('tournament ID', () => {
  assert.equal(normalizeTournamentId(' TNR1550738 '), 'tnr1550738');
  for (const bad of ['', 'tnr', 'tnr12a', '1550738', 'tnr1 2']) assert.equal(normalizeTournamentId(bad), null);
});
test('round', () => {
  assert.equal(parseRound('3'), 3);
  for (const bad of ['0', '-1', '1.5', '1e2', 'x', '', null, '1000']) assert.equal(parseRound(bad), null);
});
test('input parsing', () => {
  assert.deepEqual(parseTournamentInput('tnr1550738'), { id: 'tnr1550738', round: null });
  assert.deepEqual(
    parseTournamentInput('https://s2.chess-results.com/tnr1550738.aspx?lan=1&art=2&rd=3&SNode=S0'),
    { id: 'tnr1550738', round: 3 });
  assert.deepEqual(parseTournamentInput('chess-results.com/TNR5.aspx'), { id: 'tnr5', round: null });
  assert.equal(parseTournamentInput('https://evil.example/tnr1.aspx'), null);
  assert.equal(parseTournamentInput('https://chess-results.com.evil.example/tnr1.aspx'), null);
  assert.equal(parseTournamentInput('javascript:alert(1)'), null);
});
test('source URL is built only from validated parts', () => {
  assert.equal(buildSourceUrl('TNR1550738', 2),
    'https://s2.chess-results.com/tnr1550738.aspx?lan=1&art=2&rd=2&SNode=S0');
  assert.throws(() => buildSourceUrl('tnr1&x=', 1));
  assert.throws(() => buildSourceUrl('tnr1', 0));
  assert.equal(buildSourceUrl('tnr1', 2, 'ranking'), 'https://s2.chess-results.com/tnr1.aspx?lan=1&art=1&rd=2&SNode=S0');
  assert.throws(() => buildSourceUrl('tnr1', 2, 'art=4'));
});

test('player number and player URL', () => {
  assert.equal(parsePlayerNo('12'), 12);
  for (const bad of ['0', '-1', '1.5', 'x', '', null, '10000']) assert.equal(parsePlayerNo(bad), null);
  assert.equal(buildPlayerUrl('TNR5', 3), 'https://s2.chess-results.com/tnr5.aspx?lan=1&art=9&snr=3&SNode=S0');
  assert.throws(() => buildPlayerUrl('tnr5', 0));
});
