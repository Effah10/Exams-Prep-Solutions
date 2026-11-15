import assert from "node:assert/strict";
import test from "node:test";

import { warningInstanceKey } from "./warning-identity.ts";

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
