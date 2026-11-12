import assert from "node:assert/strict";
import test from "node:test";

import { parseProgressHistory } from "./progress/parse.ts";

test("progress history parser preserves RPC page order even when submittedAt conflicts with sortAt", () => {
  const parsed = parseProgressHistory({
    total: 3,
    limit: 10,
    offset: 0,
    items: [
      {
        id: "released-late",
        subjectId: "s",
        subjectName: "Social Studies",
        subjectSlug: "social-studies",
        learningMode: "mock",
        feedbackMode: "end",
        submittedAt: "2026-10-01T10:00:00.000Z",
        sortAt: "2026-11-12T10:00:00.000Z",
        percentage: 80,
        questionType: "theory",
        assessmentStatus: "marked",
        resultUnread: true,
      },
      {
        id: "submitted-recent",
        subjectId: "s",
        subjectName: "English Language",
        subjectSlug: "english-language",
        learningMode: "mock",
        feedbackMode: "instant",
        submittedAt: "2026-11-10T10:00:00.000Z",
        sortAt: "2026-11-10T10:00:00.000Z",
        percentage: 100,
        questionType: "objective",
        resultUnread: true,
      },
      {
        id: "older",
        subjectId: "s",
        subjectName: "Social Studies",
        subjectSlug: "social-studies",
        learningMode: "mock",
        feedbackMode: "instant",
        submittedAt: "2026-09-01T10:00:00.000Z",
        sortAt: "2026-09-01T10:00:00.000Z",
        percentage: 40,
        questionType: "objective",
        resultUnread: false,
      },
    ],
  });
  assert.ok(parsed);
  // Must not re-order by submittedAt (which would put submitted-recent first).
  assert.deepEqual(
    parsed!.items.map((item) => item.id),
    ["released-late", "submitted-recent", "older"],
  );
  assert.equal(parsed!.items[0].sortAt, "2026-11-12T10:00:00.000Z");
});
