import assert from "node:assert/strict";
import test from "node:test";

import {
  assertNoAnswerKeysInSession,
  createFixturePracticeSession,
  fixtureAnswerKeys,
  submitFixturePractice,
} from "./fixtures.ts";

test("fixture start never pads beyond available questions", () => {
  const session = createFixturePracticeSession({
    requestedCount: 20,
    topicId: null,
    clientRequestId: "11111111-1111-1111-1111-111111111111",
  });
  assert.equal(session.questions.length, 5);
  assert.equal(session.practiceSetup?.actualCount, 5);
  assert.equal(session.practiceSetup?.availableCount, 5);
  assertNoAnswerKeysInSession(session);
});

test("fixture topic filter reduces pool and reports fewer questions", () => {
  const session = createFixturePracticeSession({
    requestedCount: 10,
    topicId: "ft-2",
    clientRequestId: "22222222-2222-2222-2222-222222222222",
  });
  assert.equal(session.questions.length, 2);
  assert.ok(session.questions.every((q) => q.question.topicId === "ft-2"));
});

test("fixture submit marks from server-side keys only", () => {
  const session = createFixturePracticeSession({
    requestedCount: 2,
    topicId: null,
    clientRequestId: "33333333-3333-3333-3333-333333333333",
  });
  session.questions[0]!.selection = {
    optionId: session.questions[0]!.question.options.find((o) => o.label === "B")!.id,
    label: "B",
    text: "Happiness",
  };
  const keys = fixtureAnswerKeys(session);
  const result = submitFixturePractice(session, keys);
  assert.equal(result.status, "submitted");
  assert.equal(result.counts?.correct, 1);
  assert.equal(result.counts?.unanswered, 1);
  assert.ok(result.review?.[0]?.explanation);
});
