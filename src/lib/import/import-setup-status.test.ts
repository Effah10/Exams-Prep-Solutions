import assert from "node:assert/strict";
import test from "node:test";

import { importSetupLifecycle, importSetupMatchesStored, importSetupWouldReplace } from "./import-setup-status.ts";

const stored = {
  instructions: "Answer three questions.",
  durationMinutes: 150,
  expectedQuestionCount: 7,
  storedInstructions: "Answer three questions.",
  storedDurationMinutes: 150,
  storedExpectedQuestionCount: 7,
  storedStructure: true,
};

test("confirmed setup matches stored instructions and does not require replacement", () => {
  assert.equal(importSetupMatchesStored(stored), true);
  assert.equal(importSetupWouldReplace(stored), false);
  assert.equal(importSetupLifecycle({ saving: false, matches: true, wouldReplace: false }), "confirmed");
});

test("changed instructions require a fresh confirmation", () => {
  const changed = { ...stored, instructions: "Answer four questions." };
  assert.equal(importSetupMatchesStored(changed), false);
  assert.equal(importSetupWouldReplace(changed), true);
  assert.equal(importSetupLifecycle({ saving: false, matches: false, wouldReplace: true }), "modified");
});

test("empty papers stay pending and do not show replacement", () => {
  const empty = { ...stored, storedInstructions: null, storedDurationMinutes: null, storedExpectedQuestionCount: null, storedStructure: false };
  assert.equal(importSetupWouldReplace(empty), false);
  assert.equal(importSetupLifecycle({ saving: true, matches: false, wouldReplace: false }), "saving");
});
