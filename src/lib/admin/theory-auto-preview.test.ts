import assert from "node:assert/strict";
import test from "node:test";

import {
  summariseTheoryAutoBulkPreview,
  summariseTheoryAutoBulkResults,
  theoryQuestionListPreview,
} from "./theory-auto-preview.ts";

test("list preview uses part prompts when the stem is only a number", () => {
  assert.equal(
    theoryQuestionListPreview({
      questionText: "9.",
      parts: [
        { sourceLabel: "a", prompt: "State two effects of rural-urban migration.", parentPartId: null, displayOrder: 1 },
        { sourceLabel: "b", prompt: "Suggest one solution.", parentPartId: null, displayOrder: 2 },
      ],
    }),
    "(a) State two effects of rural-urban migration. · (b) Suggest one solution.",
  );

  assert.equal(
    theoryQuestionListPreview({
      questionText: "Discuss five ways by which an individual can promote the development of his or her capabilities.",
      parts: [{ sourceLabel: "a", prompt: "Ignored when stem is rich.", parentPartId: null, displayOrder: 1 }],
    }).startsWith("Discuss five ways"),
    true,
  );

  assert.equal(theoryQuestionListPreview({ questionText: "5.", parts: [] }), "5.");
});

test("bulk summaries preserve every returned reason", () => {
  const outcome = summariseTheoryAutoBulkResults([
    { ok: true, skipped: false },
    { ok: true, skipped: true, reason: "missing_or_unapproved_guide" },
    { ok: false, skipped: true, reason: "missing_or_unapproved_guide" },
    { ok: true, skipped: true, reason: "already_queued" },
    { ok: true, skipped: true, reason: "manual_draft" },
  ]);
  assert.equal(outcome.queued, 1);
  assert.equal(outcome.skipped, 4);
  assert.equal(outcome.alreadyActive, 1);
  assert.deepEqual(outcome.groups, [
    { reason: "missing_or_unapproved_guide", count: 2 },
    { reason: "already_queued", count: 1 },
    { reason: "manual_draft", count: 1 },
  ]);

  const preview = summariseTheoryAutoBulkPreview(
    [
      { eligible: true },
      { eligible: false, reason: "missing_or_unapproved_guide" },
      { eligible: false, reason: "already_queued" },
    ],
    2,
  );
  assert.equal(preview.submissions, 2);
  assert.equal(preview.answers, 3);
  assert.equal(preview.eligible, 1);
  assert.equal(preview.alreadyActive, 1);
});
