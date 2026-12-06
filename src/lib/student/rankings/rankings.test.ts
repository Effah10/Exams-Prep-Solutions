import assert from "node:assert/strict";
import test from "node:test";

import { competitionRank, groupPodium, rankingReady, topPercent } from "./math.ts";
import { containsPrivateRankingField, parseRankingPage } from "./parse.ts";
import { parseRankingQuery, rankingHref } from "./links.ts";

test("competition rank ignores speed and skips after a tie", () => {
  const scores = [
    { score: 80, seconds: 10 },
    { score: 80, seconds: 90 },
    { score: 70, seconds: 5 },
  ];
  const rankOf = (score: number) => competitionRank(scores.filter((item) => item.score > score).length);
  assert.equal(rankOf(80), 1);
  assert.equal(rankOf(70), 3);
  assert.equal(rankingReady(4), false);
  assert.equal(rankingReady(5), true);
});

test("top percent uses the upper edge of the tied group", () => {
  assert.equal(topPercent(2, 5), 40);
  assert.equal(topPercent(3, 5), 60);
  assert.equal(topPercent(1, 6), 17);
  assert.equal(topPercent(5, 5), 100);
});

test("podium keeps a tie together and does not invent the missing place", () => {
  const groups = groupPodium([
    { entryId: "b", nickname: "Kofi", nicknameRedacted: false, rank: 1, score: 80, isYou: false },
    { entryId: "a", nickname: "Ada", nicknameRedacted: false, rank: 1, score: 80, isYou: true },
    { entryId: "c", nickname: "Esi", nicknameRedacted: false, rank: 3, score: 70, isYou: false },
  ]);
  assert.deepEqual(groups.map((group) => group.rank), [1, 3]);
  assert.deepEqual(groups[0].entries.map((entry) => entry.nickname), ["Ada", "Kofi"]);
  assert.equal(groups[0].entries[0].score, groups[0].entries[1].score);
});

test("ranking links keep subject, paper, cohort and page", () => {
  assert.deepEqual(parseRankingQuery({ subject: "mathematics", paper: "paper-1", cohort: "cohort-2", page: "3" }), {
    subject: "mathematics",
    paper: "paper-1",
    cohort: "cohort-2",
    page: 3,
    period: "all",
  });
  assert.equal(parseRankingQuery({ period: "week" }).period, "week");
  assert.equal(rankingHref({ subject: "mathematics", paper: "paper-1", page: 1 }), "/student/rankings?subject=mathematics&paper=paper-1");
});

test("student ranking payloads drop private identity and answer keys", () => {
  const raw = {
    participation: { participate: true, nickname: "Ada", withdrawn: false, hiddenEntryCount: 0 },
    filters: { subjects: [{ slug: "mathematics", name: "Mathematics" }], papers: [] },
    recent: null,
    overview: {
      papersRanked: 1,
      nickname: "Ada",
      participate: true,
      withdrawn: false,
      best: {
        rank: 1,
        topPercent: 20,
        participants: 5,
        paperId: "paper-1",
        subjectSlug: "mathematics",
        subjectName: "Mathematics",
        title: "2024 Paper 1",
        year: 2024,
        cohortId: "cohort-1",
        score: 80,
      },
    },
    papers: [],
    board: {
      paperId: "paper-1",
      subjectSlug: "mathematics",
      subjectName: "Mathematics",
      title: "2024 Paper 1",
      year: 2024,
      cohortId: "cohort-1",
      version: 1,
      versionCount: 1,
      durationMinutes: 60,
      questionCount: 1,
      participants: 5,
      average: 68,
      ready: true,
      page: 1,
      pageSize: 20,
      total: 5,
      podium: [],
      rows: [{
        entryId: "entry-1",
        nickname: "Ada",
        nicknameRedacted: false,
        rank: 1,
        score: 80,
        isYou: true,
        email: "ada@example.com",
        fullName: "Ada Mensah",
        phone: "0244000000",
        studentId: "student-1",
        attemptId: "attempt-1",
        correctOptionId: "option-1",
      }],
      you: {
        entryId: "entry-1",
        nickname: "Ada",
        nicknameRedacted: false,
        score: 80,
        rank: 1,
        topPercent: 20,
        participants: 5,
        average: 68,
        ready: true,
        visibility: "visible",
        cohortId: "cohort-1",
        version: 1,
        onThisCohort: true,
        avatarPath: "private/photo.png",
      },
    },
    email: "ada@example.com",
  };

  assert.equal(containsPrivateRankingField(raw), true);
  const parsed = parseRankingPage(raw);
  assert.ok(parsed);
  assert.equal(containsPrivateRankingField(parsed), false);
  assert.equal(JSON.stringify(parsed).includes("ada@example.com"), false);
  assert.equal(JSON.stringify(parsed).includes("attempt-1"), false);
  assert.equal(JSON.stringify(parsed).includes("option-1"), false);
  assert.equal(parsed?.board?.rows[0]?.rank, 1);
  assert.equal(parsed?.board?.rows[0]?.score, 80);
});
