import assert from "node:assert/strict";
import test from "node:test";

import { mapRpcError } from "./practice/rpc-parse.ts";
import { parseMockSession, parseTheoryMockSession } from "./mock/parse.ts";
import { mockCountChoices, parseMockDurationInput, recommendedMockMinutes } from "./mock/types.ts";

test("recommended mock minutes round up to five and clamp", () => {
  assert.equal(
    recommendedMockMinutes({
      questionType: "objective",
      questionCount: 5,
      averageMarks: null,
      minutesPerQuestion: 1.5,
      minutesPerMark: 1.5,
      min: 5,
      max: 180,
    }),
    10,
  );
  assert.equal(
    recommendedMockMinutes({
      questionType: "theory",
      questionCount: 4,
      averageMarks: 10,
      minutesPerQuestion: 1.5,
      minutesPerMark: 1.5,
      min: 5,
      max: 180,
    }),
    60,
  );
  assert.equal(
    recommendedMockMinutes({
      questionType: "objective",
      questionCount: 200,
      averageMarks: null,
      minutesPerQuestion: 1.5,
      minutesPerMark: 1.5,
      min: 5,
      max: 180,
    }),
    180,
  );
});

test("parse mock duration accepts whole minutes in range only", () => {
  assert.deepEqual(parseMockDurationInput("30", 5, 180), { ok: true, minutes: 30 });
  assert.deepEqual(parseMockDurationInput(" 45 ", 5, 180), { ok: true, minutes: 45 });
  assert.deepEqual(parseMockDurationInput("", 5, 180), { ok: false });
  assert.deepEqual(parseMockDurationInput("0", 5, 180), { ok: false });
  assert.deepEqual(parseMockDurationInput("4", 5, 180), { ok: false });
  assert.deepEqual(parseMockDurationInput("181", 5, 180), { ok: false });
  assert.deepEqual(parseMockDurationInput("12.5", 5, 180), { ok: false });
  assert.deepEqual(parseMockDurationInput("-3", 5, 180), { ok: false });
});

test("mock count choices keep large presets and allow pools smaller than five", () => {
  assert.deepEqual(mockCountChoices(0, 100), []);
  assert.deepEqual(mockCountChoices(1, 100), [1]);
  assert.deepEqual(mockCountChoices(4, 100), [4]);
  assert.deepEqual(mockCountChoices(12, 100), [5, 10]);
  assert.deepEqual(mockCountChoices(50, 100), [5, 10, 20, 30, 50]);
  assert.deepEqual(mockCountChoices(200, 100), [5, 10, 20, 30, 50, 100]);
});

test("mock session parser rejects non-mock payloads", () => {
  assert.throws(
    () =>
      parseMockSession({
        attemptId: "a",
        subjectId: "s",
        mode: "practice",
        learningMode: "learn",
        status: "in_progress",
        startedAt: "2026-11-12T00:00:00Z",
        questions: [],
      }),
    /INCOMPATIBLE_MOCK/,
  );
});

test("mock session parser keeps server timer fields", () => {
  const session = parseMockSession({
    attemptId: "11111111-1111-4111-8111-111111111111",
    subjectId: "22222222-2222-4222-8222-222222222222",
    mode: "mock",
    learningMode: "mock",
    status: "in_progress",
    startedAt: "2026-11-12T00:00:00Z",
    expiresAt: "2026-11-12T00:30:00Z",
    serverNow: "2026-11-12T00:01:00Z",
    practiceSetup: { feedbackMode: "end", untimed: false, difficulty: "mixed", requestedCount: 5, actualCount: 5 },
    questions: [],
  });
  assert.equal(session.mode, "mock");
  assert.equal(session.delivery, "objective");
  assert.equal(session.expiresAt, "2026-11-12T00:30:00Z");
  assert.equal(session.serverNow, "2026-11-12T00:01:00Z");
  assert.equal(session.practiceSetup?.feedbackMode, "end");
});

test("theory mock session parser keeps assessment awaiting", () => {
  const session = parseTheoryMockSession({
    attemptId: "11111111-1111-4111-8111-111111111111",
    subjectId: "22222222-2222-4222-8222-222222222222",
    mode: "mock",
    learningMode: "mock",
    delivery: "theory",
    status: "submitted",
    startedAt: "2026-11-12T00:00:00Z",
    submittedAt: "2026-11-12T00:20:00Z",
    practiceSetup: { questionType: "theory", feedbackMode: "end", untimed: false },
    paper: {
      paperType: "theory",
      questionCount: 1,
      durationMinutes: 30,
      expectedQuestionCount: 1,
    },
    questions: [],
    counts: { answered: 1, unanswered: 0 },
    assessment: { status: "awaiting" },
  });
  assert.equal(session.delivery, "theory");
  assert.equal(session.learningMode, "mock");
  assert.equal(session.assessment?.status, "awaiting");
});

test("mapRpcError recognises mock learning signals", () => {
  assert.equal(mapRpcError("LEARNING_POOL_CHANGED"), "pool_changed");
  assert.equal(mapRpcError("LEARNING_USE_CHECK"), "use_check");
  assert.equal(mapRpcError("EXAM_START_LIMIT"), "start_limit");
  assert.equal(mapRpcError("EXAM_SUBMIT_LIMIT"), "submit_limit");
  assert.equal(mapRpcError("PRACTICE_ANSWER_LOCKED"), "selection_locked");
  assert.equal(mapRpcError("PRACTICE_CAPTURE_MISMATCH"), "capture_mismatch");
});
