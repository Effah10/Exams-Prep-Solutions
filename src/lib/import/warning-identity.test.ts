import assert from "node:assert/strict";
import test from "node:test";

import {
  isImportWarningResolved,
  isUnsupportedContentDeferred,
  unsupportedContentResolutionKey,
  warningInstanceKey,
} from "./warning-identity.ts";

test("warning identities stay unique for repeated codes with different locations", () => {
  const a = warningInstanceKey({ code: "ambiguous_boundary", paragraphs: [12] }, 0);
  const b = warningInstanceKey({ code: "ambiguous_boundary", paragraphs: [18] }, 1);
  const c = warningInstanceKey({ code: "ambiguous_boundary", message: "x" }, 0);
  const d = warningInstanceKey({ code: "ambiguous_boundary", message: "y" }, 1);
  assert.notEqual(a, b);
  assert.notEqual(c, d);
  assert.equal(a, warningInstanceKey({ code: "ambiguous_boundary", paragraphs: [12] }, 9));
  assert.equal(
    warningInstanceKey({ code: "ambiguous_boundary", message: "Paragraph 538 resembles a part label" }, 0),
    "ambiguous_boundary:p538",
  );
});

test("unsupported content resolves per paragraph without clearing siblings", () => {
  const a = { code: "unsupported_content", message: "Paragraph 435 contains unsupported content.", paragraphs: [435] };
  const b = { code: "unsupported_content", message: "Paragraph 490 contains unsupported content." };
  assert.equal(unsupportedContentResolutionKey(435), "unsupported_content:435");
  assert.equal(isImportWarningResolved(a, ["unsupported_content:435"]), true);
  assert.equal(isImportWarningResolved(b, ["unsupported_content:435"]), false);
  assert.equal(isImportWarningResolved(b, ["unsupported_content:490"]), true);
  assert.equal(isImportWarningResolved(a, ["unsupported_content"]), true);
  assert.equal(isUnsupportedContentDeferred(a, ["unsupported_later:435"]), true);
  assert.equal(isUnsupportedContentDeferred(a, ["unsupported_content:435"]), false);
  assert.equal(isUnsupportedContentDeferred(b, ["unsupported_later:435"]), false);
});
