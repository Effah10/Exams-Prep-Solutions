import assert from "node:assert/strict";
import test from "node:test";

import { contentAvailability } from "./subjects-links.ts";

/**
 * Fixture contract for student_published_subject_counts.topic_count:
 * active topics with ≥1 published question ("published topics").
 * Not "all active topics". Live SQL checks live in
 * docs/student-content-summaries-live-checks.sql — do not treat this as a DB test.
 */
test("topicCount > 0 alone marks published content available", () => {
  assert.equal(
    contentAvailability(true, { topicCount: 1, objectiveCount: 0, theoryCount: 0 }, "ok"),
    "has_content",
  );
});

test("zero published topics and questions is no_content, not counts_unavailable", () => {
  assert.equal(
    contentAvailability(true, { topicCount: 0, objectiveCount: 0, theoryCount: 0 }, "ok"),
    "no_content",
  );
});

test("RPC failure stays distinct from zero content", () => {
  assert.equal(contentAvailability(true, null, "error"), "counts_unavailable");
  assert.equal(contentAvailability(true, undefined, "missing"), "counts_unavailable");
});
