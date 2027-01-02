import assert from "node:assert/strict";
import test from "node:test";

import { leagueMessage, leaguePreview, parsePracticeLeague, pointsToPass, timeLeft, type LeagueRow } from "./league.ts";

const row = (position: number, points: number, extra: Partial<LeagueRow> = {}): LeagueRow => ({
  key: `row-${position}`, practice: true, nickname: `Runner ${position}`, countryCode: "GH", avatarSeed: position, points, position, isYou: false, change: 0, ...extra,
});
const you = (position: number, points: number) => row(position, points, { practice: false, isYou: true });

test("a league that is off, missing or malformed is left out", () => {
  for (const value of [null, {}, { enabled: false }, { enabled: true, rows: [] }]) assert.equal(parsePracticeLeague(value), null);
  const parsed = parsePracticeLeague({ enabled: true, joined: true, resetsAt: "2027-01-11T00:00:00Z", serverTime: "2027-01-08T00:00:00Z", todayPoints: 20,
    rows: [{ key: "b", position: 2, points: 5, practice: true, change: null }, { key: "a", position: 1, points: 9, isYou: true, change: 2 }, { points: 3 }] });
  assert.deepEqual(parsed?.rows.map((item) => [item.key, item.practice, item.isYou, item.change]), [["a", false, true, 2], ["b", true, false, null]]);
});

test("the distance to a place follows the tie rule", () => {
  assert.equal(pointsToPass(you(5, 40), row(4, 60)), 20);
  assert.equal(pointsToPass(you(5, 40), row(4, 60, { practice: false })), 21);
  assert.equal(pointsToPass(you(5, 40), row(4, 40, { practice: false })), 1);
});

test("the message always comes from the student's own place", () => {
  const board = (place: number, points: number) => Array.from({ length: 20 }, (_, i) => (i + 1 === place ? you(place, points) : row(i + 1, 300 - i * 10)));
  assert.deepEqual(leagueMessage(board(20, 0)), { key: "start" });
  assert.deepEqual(leagueMessage(board(1, 400)), { key: "first" });
  assert.deepEqual(leagueMessage(board(3, 285)), { key: "podium", points: 5, position: 2 });
  assert.deepEqual(leagueMessage(board(6, 245)), { key: "close", points: 35, position: 3 });
  assert.deepEqual(leagueMessage(board(12, 185)), { key: "climb", points: 15, position: 11 });
  assert.equal(leagueMessage([row(1, 10)]), null);
});

test("the preview keeps the top three and the student's neighbours", () => {
  const rows = Array.from({ length: 20 }, (_, i) => (i === 11 ? you(12, 50) : row(i + 1, 100 - i)));
  assert.deepEqual(leaguePreview(rows).map((item) => item.position), [1, 2, 3, 11, 12, 13]);
  assert.deepEqual(leaguePreview(rows.map((item) => ({ ...item, isYou: false }))).map((item) => item.position), [1, 2, 3, 4, 5]);
});

test("the countdown never goes below zero", () => {
  assert.deepEqual(timeLeft("2027-01-11T00:00:00Z", Date.parse("2027-01-08T21:30:00Z")), { days: 2, hours: 2, minutes: 30 });
  assert.deepEqual(timeLeft("2027-01-11T00:00:00Z", Date.parse("2027-01-12T00:00:00Z")), { days: 0, hours: 0, minutes: 0 });
});
