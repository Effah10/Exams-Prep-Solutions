import assert from "node:assert/strict";
import test from "node:test";

import { parseTheoryReferenceReview, theorySuggestionPlainText } from "./theory-auto-reference.ts";

test("plain text reads imported root blocks and nested suggestion blocks", () => {
  assert.equal(
    theorySuggestionPlainText({
      blocks: [{ text: "Time Management" }, { text: "Education" }],
    }),
    "Time Management\n\nEducation",
  );

  assert.equal(
    theorySuggestionPlainText({
      suggestion: { blocks: [{ text: "Nested form" }] },
    }),
    "Nested form",
  );

  assert.equal(theorySuggestionPlainText({ blocks: [] }), null);
});

test("reference review reports root-block imports without inventing approval", () => {
  const review = parseTheoryReferenceReview({
    id: "b91519b6-2040-474f-b552-6691f61b91e4",
    part_id: null,
    stable_key: "",
    approval_status: "approved",
    working_content: {
      blocks: [{ text: "Ways by which the individual can promote capabilities" }],
    },
  });
  assert.equal(review?.approvalStatus, "approved");
  assert.equal(review?.usesRootBlocks, true);
  assert.match(review?.plainText ?? "", /promote capabilities/);
});
