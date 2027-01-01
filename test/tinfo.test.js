import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseSchedulePage, parseStatisticsPage, scheduleDate } from '../shared/parser.js';
import { timeControlInfo, averagesInfo } from '../shared/tinfo.js';

const fx = (f) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8');

test('statistics page: federations, titles and game statistics by header', () => {
  const s = parseStatisticsPage(fx('statistics.html'));
  assert.equal(s.players, 76);
  assert.deepEqual(s.federations, [{ code: null, name: 'India', count: 76 }]);
  assert.deepEqual(s.titles, [{ title: 'WCM', count: 1 }]);
  assert.equal(s.games.rounds.length, 7);
  assert.deepEqual(s.games.rounds[0], { round: 1, white: 10, draws: 0, black: 16, forfeits: 10, total: 36 });
  assert.deepEqual(s.games.total, { white: 107, draws: 4, black: 105, forfeits: 21, total: 237 });
});

test('schedule page: unknown dates become null; real dates are kept', () => {
  const s = parseSchedulePage(fx('schedule.html'));
  assert.equal(s.schedule.length, 7);
  assert.deepEqual(s.schedule[0], { round: 1, date: null, dateText: null, time: null });
  // Same markup with dates and times filled in, as organisers who enter a schedule have them.
  const filled = fx('schedule.html').replace(/<td([^>]*)>\s*unknown<\/td><td([^>]*)><\/td>/i, '<td$1>2027/01/10</td><td$2>10:00</td>');
  const f = parseSchedulePage(filled);
  assert.deepEqual(f.schedule[0], { round: 1, date: '2027-01-10', dateText: '2027/01/10', time: '10:00' });
  assert.equal(parseSchedulePage('<html><h2>Nothing</h2></html>').schedule, null);
});

test('scheduleDate reads the date formats Chess-Results uses', () => {
  assert.equal(scheduleDate('2027/01/10'), '2027-01-10');
  assert.equal(scheduleDate('Sat 10.01.2027'), '2027-01-10');
  assert.equal(scheduleDate('unknown'), null);
});

test('time control: category from the label, short form only for one period', () => {
  const t = timeControlInfo([{ label: 'Time control (Rapid)', value: '10 min + 5 sec increment from move 1' }]);
  assert.deepEqual({ c: t.category, b: t.base, i: t.inc, s: t.short }, { c: 'Rapid', b: 10, i: 5, s: '10 + 5' });
  const u = timeControlInfo([{ label: 'Time control (Rapid)', value: '15min+10sec Increment from move 1' }]);
  assert.equal(u.short, '15 + 10');
  const std = timeControlInfo([{ label: 'Time control (Standard)', value: '90 min/40 moves + 30 min + 30 sec increment' }]);
  assert.equal(std.category, 'Standard');
  assert.equal(std.short, null);
  const blitz = timeControlInfo([{ label: 'Time control', value: '3 min + 2 sec' }]);
  assert.equal(blitz.category, 'Blitz');
  assert.equal(timeControlInfo([{ label: 'Location', value: 'Pune' }]), null);
});

test('averages: rating and age from "Rating-Ø / Average age"', () => {
  assert.deepEqual(averagesInfo([{ label: 'Rating-Ø / Average age', value: '1133 / 15' }]), { avgRating: 1133, avgAge: 15 });
  assert.deepEqual(averagesInfo([{ label: 'Rating-Ø', value: '0' }]), { avgRating: null, avgAge: null });
  assert.deepEqual(averagesInfo([]), { avgRating: null, avgAge: null });
});
