import assert from "node:assert/strict";
import test from "node:test";

import { progressQuestionsToApply } from "./theory-marking-progress.ts";

const questions = [{ attemptQuestionId: "one" }, { attemptQuestionId: "two" }];
const ids = (editing: string[], replyRevision: number | null, currentRevision = 3) =>
  progressQuestionsToApply({ questions, replyRevision, currentRevision, editing: new Set(editing) }).map((item) => item.attemptQuestionId);

test("a progress poll keeps marks the teacher is still typing", () => {
  assert.deepEqual(ids(["one"], 3), ["two"]);
  assert.deepEqual(ids([], 4), ["one", "two"]);
});

test("a progress reply older than the last save is ignored", () => {
  assert.deepEqual(ids([], 2), []);
  assert.deepEqual(ids([], null), []);
  assert.deepEqual(ids([], null, 0), ["one", "two"]);
});
