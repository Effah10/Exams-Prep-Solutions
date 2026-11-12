import assert from "node:assert/strict";
import test from "node:test";

import { parseProgressHistory } from "./progress/parse.ts";

test("progress history parser sorts newest submittedAt first", () => {
  const parsed = parseProgressHistory({
    total: 3,
    limit: 10,
    offset: 0,
    items: [
      {
        id: "old-2025",
        subjectId: "s",
        subjectName: "Social Studies",
        subjectSlug: "social-studies",
        learningMode: "mock",
        feedbackMode: "instant",
        submittedAt: "2025-11-12T10:00:00.000Z",
        percentage: 40,
        questionType: "objective",
        resultUnread: false,
      },
      {
        id: "new-2026",
        subjectId: "s",
        subjectName: "English Language",
        subjectSlug: "english-language",
        learningMode: "mock",
        feedbackMode: "instant",
        submittedAt: "2026-11-12T10:00:00.000Z",
        percentage: 100,
        questionType: "objective",
        resultUnread: true,
      },
      {
        id: "mid-2026",
        subjectId: "s",
        subjectName: "Social Studies",
        subjectSlug: "social-studies",
        learningMode: "mock",
        feedbackMode: "instant",
        submittedAt: "2026-10-20T10:00:00.000Z",
        percentage: 100,
        questionType: "objective",
        resultUnread: true,
      },
    ],
  });
  assert.ok(parsed);
  assert.deepEqual(
    parsed!.items.map((item) => item.id),
    ["new-2026", "mid-2026", "old-2025"],
  );
});
