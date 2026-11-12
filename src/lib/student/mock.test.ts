import assert from "node:assert/strict";
import test from "node:test";

import { mapRpcError } from "./practice/rpc-parse.ts";
import { parseMockSession } from "./mock/parse.ts";
import { mockCountChoices } from "./mock/types.ts";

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
  assert.equal(session.expiresAt, "2026-11-12T00:30:00Z");
  assert.equal(session.serverNow, "2026-11-12T00:01:00Z");
  assert.equal(session.practiceSetup?.feedbackMode, "end");
});

test("mapRpcError recognises mock learning signals", () => {
  assert.equal(mapRpcError("LEARNING_POOL_CHANGED"), "pool_changed");
  assert.equal(mapRpcError("LEARNING_USE_CHECK"), "use_check");
  assert.equal(mapRpcError("PRACTICE_ANSWER_LOCKED"), "selection_locked");
  assert.equal(mapRpcError("PRACTICE_CAPTURE_MISMATCH"), "capture_mismatch");
});
