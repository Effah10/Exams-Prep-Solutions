import assert from "node:assert/strict";
import test from "node:test";

import { entryReadiness, newBatchEntry, planBatch, sharedLocked, type BatchEntry, type BatchShared } from "./question-batch.ts";
import type { QuestionTopicOption } from "./question-rules.ts";

const MATHS = "22222222-2222-4222-8222-222222222222";
const ENGLISH = "11111111-1111-4111-8111-111111111111";
const ALGEBRA = "a0000000-0000-4000-8000-000000000001";
const COMPREHENSION = "a0000000-0000-4000-8000-000000000002";

const topics: QuestionTopicOption[] = [
  { id: ALGEBRA, subjectId: MATHS, name: "Algebra", isActive: true },
  { id: COMPREHENSION, subjectId: ENGLISH, name: "Comprehension", isActive: true },
];
const shared: BatchShared = { questionType: "objective", subjectId: MATHS, topicId: ALGEBRA, difficulty: "medium", year: "", source: "" };

function entry(key: string, patch: Partial<BatchEntry["draft"]> = {}, extra: Partial<BatchEntry> = {}): BatchEntry {
  const base = newBatchEntry(key, "objective");
  return { ...base, draft: { ...base.draft, ...patch }, ...extra };
}

const ready = { questionText: "2 + 2?", options: ["3", "4", "5", "6"], correctIndex: 1, explanation: "Add." };
const draftOnly = { questionText: "2 + 3?", options: ["5", "6", "", ""], correctIndex: 0 };
const incomplete = { questionText: "No answer", options: ["a", "b", "", ""], correctIndex: -1 };

test("readiness separates empty, incomplete, draft-only and publishable entries", () => {
  assert.equal(entryReadiness(entry("a"), shared, topics), "empty");
  assert.equal(entryReadiness(entry("b", incomplete), shared, topics), "incomplete");
  assert.equal(entryReadiness(entry("c", draftOnly), shared, topics), "draftOnly");
  assert.equal(entryReadiness(entry("d", ready), shared, topics), "publishReady");
  assert.equal(entryReadiness(entry("e", ready), { ...shared, topicId: COMPREHENSION }, topics), "incomplete");
});

test("saving drafts sends every complete entry and reports incomplete ones", () => {
  const entries = [entry("a"), entry("b", incomplete), entry("c", draftOnly), entry("d", ready)];
  assert.deepEqual(planBatch(entries, shared, topics, "draft"), { save: ["c", "d"], skipped: [{ key: "b", reason: "incomplete" }] });
});

test("publishing only sends selected entries that pass every publishing check", () => {
  const entries = [entry("a", ready), entry("b", ready, { selected: true }), entry("c", draftOnly, { selected: true }), entry("d", incomplete, { selected: true })];
  assert.deepEqual(planBatch(entries, shared, topics, "publish"), {
    save: ["b"],
    skipped: [
      { key: "c", reason: "notReady" },
      { key: "d", reason: "incomplete" },
    ],
  });
});

test("saved entries are not sent again unless changed, and published ones never", () => {
  const entries = [
    entry("a", ready, { id: "q1", savedAs: "draft" }),
    entry("b", ready, { id: "q2", savedAs: "draft", changed: true }),
    entry("c", ready, { id: "q3", savedAs: "published", changed: true, selected: true }),
    entry("d", ready, { id: "q4", savedAs: "draft", selected: true }),
  ];
  assert.deepEqual(planBatch(entries, shared, topics, "draft").save, ["b"]);
  assert.deepEqual(planBatch(entries, shared, topics, "publish").save, ["d"]);
  assert.equal(sharedLocked(entries), true);
  assert.equal(sharedLocked([entry("x", ready)]), false);
});
