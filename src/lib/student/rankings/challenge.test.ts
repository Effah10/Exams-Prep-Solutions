import assert from "node:assert/strict";
import test from "node:test";

import type { MotivationSummary } from "../motivation/types.ts";
import { buildRankingChallenge } from "./challenge.ts";
import type { RankingBoard, RankingOverview, RankingPaperStanding } from "./types.ts";

const motivation = (daysMet: number, targetDays = 5): MotivationSummary => ({
  available: true,
  ruleVersion: "v1",
  timezone: "UTC",
  timezoneIsDefault: true,
  currentStreak: daysMet,
  bestStreak: daysMet,
  weeklyGoal: {
    targetDays,
    daysMet,
    progress: targetDays === 0 ? 0 : daysMet / targetDays,
    weekStart: "2026-11-01",
    labelKind: "days",
  },
  nextBadge: { key: null, state: "complete", have: 1, need: 1 },
  badges: [],
  earned: [],
  stats: { qualifyingSessions: daysMet, distinctQuestions: 10 },
});

const board = (participants: number, ready: boolean): RankingBoard => ({
  paperId: "paper-1",
  subjectSlug: "social-studies",
  subjectName: "Social Studies",
  title: "2022 paper",
  year: 2022,
  cohortId: "cohort-1",
  version: 1,
  versionCount: 1,
  durationMinutes: 60,
  questionCount: 50,
  participants,
  average: ready ? 70 : null,
  ready,
  page: 1,
  pageSize: 20,
  total: participants,
  podium: [],
  rows: [],
  you: {
    entryId: "entry-1",
    nickname: "PAKE",
    nicknameRedacted: false,
    score: 90,
    rank: ready ? 1 : null,
    topPercent: ready ? 20 : null,
    participants,
    average: ready ? 70 : null,
    ready,
    visibility: "visible",
    cohortId: "cohort-1",
    version: 1,
    onThisCohort: true,
  },
});

test("weekly practice goal uses real motivation progress", () => {
  const challenge = buildRankingChallenge({
    motivation: motivation(2),
    overview: null,
    board: null,
    papers: [],
  });
  assert.equal(challenge.kind, "weeklyGoal");
  assert.equal(challenge.weekly?.met, 2);
  assert.equal(challenge.weekly?.target, 5);
  assert.equal(challenge.progress, 0.4);
  assert.equal(challenge.action, "continuePractice");
});

test("waiting for ranks uses real participant count toward five", () => {
  const challenge = buildRankingChallenge({
    motivation: motivation(5),
    overview: null,
    board: board(2, false),
    papers: [],
  });
  assert.equal(challenge.kind, "waitingRanks");
  assert.equal(challenge.waiting?.participants, 2);
  assert.equal(challenge.waiting?.needed, 5);
  assert.equal(challenge.progress, 0.4);
  assert.equal(challenge.personalBest?.score, 90);
  assert.equal(challenge.action, "practiseSubject");
});

test("personal best uses recorded ranking score only", () => {
  const overview: RankingOverview = {
    papersRanked: 1,
    nickname: "PAKE",
    participate: true,
    withdrawn: false,
    best: {
      rank: 3,
      topPercent: 40,
      participants: 8,
      paperId: "paper-1",
      subjectSlug: "social-studies",
      subjectName: "Social Studies",
      title: "2022 paper",
      year: 2022,
      cohortId: "cohort-1",
      score: 88,
    },
  };
  const challenge = buildRankingChallenge({
    motivation: motivation(5),
    overview,
    board: board(8, true),
    papers: [],
  });
  assert.equal(challenge.kind, "personalBest");
  assert.equal(challenge.personalBest?.score, 90);
  assert.equal(challenge.progress, 1);
});

test("start practice when no ranking or motivation activity exists", () => {
  const challenge = buildRankingChallenge({
    motivation: null,
    overview: null,
    board: null,
    papers: [] as RankingPaperStanding[],
  });
  assert.equal(challenge.kind, "startPractice");
  assert.equal(challenge.progress, 0);
  assert.equal(challenge.action, "continuePractice");
});

test("challenge never invents participants above the board count", () => {
  const challenge = buildRankingChallenge({
    motivation: motivation(5),
    overview: null,
    board: board(1, false),
    papers: [],
  });
  assert.equal(challenge.waiting?.participants, 1);
  assert.ok((challenge.waiting?.participants ?? 0) < 5);
});
