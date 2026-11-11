import assert from "node:assert/strict";
import test from "node:test";

import {
  tutorEmptyPageDomId,
  tutorJumpTarget,
  tutorReviewTimeline,
} from "./review-pages.ts";

test("timeline inserts unresolved empty pages between text sections", () => {
  const timeline = tutorReviewTimeline(
    [
      { key: "s1", pageStart: 1, pageEnd: 1 },
      { key: "s3", pageStart: 3, pageEnd: 3 },
    ],
    [2],
    [],
  );
  assert.deepEqual(timeline.map((entry) => entry.kind === "section" ? entry.key : `${entry.kind}:${entry.page}`), [
    "s1",
    "empty:2",
    "s3",
  ]);
});

test("confirmed blanks stay in order and are not also unresolved", () => {
  const timeline = tutorReviewTimeline(
    [{ key: "s1", pageStart: 1, pageEnd: 1 }],
    [2, 4],
    [2],
  );
  assert.deepEqual(timeline.map((entry) => `${entry.kind}:${"page" in entry ? entry.page : entry.key}`), [
    "section:s1",
    "blank:2",
    "empty:4",
  ]);
});

test("jump finds unresolved empty cards and explains missing pages", () => {
  const sections = [
    { key: "s1", pageStart: 1, pageEnd: 1 },
    { key: "s3", pageStart: 3, pageEnd: 3 },
  ];
  const empty = tutorJumpTarget(2, sections, [2], []);
  assert.equal(empty.kind, "empty");
  if (empty.kind === "empty") assert.equal(empty.domId, tutorEmptyPageDomId(2));
  assert.deepEqual(tutorJumpTarget(9, sections, [2], []), { kind: "missing", reason: "absent" });
  assert.deepEqual(tutorJumpTarget(0, sections, [2], []), { kind: "missing", reason: "invalid" });
});
