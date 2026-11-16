import assert from "node:assert/strict";
import test from "node:test";

import {
  currentSuggestionApproval,
  pendingSuggestionKeys,
  theoryDisplayStatus,
  theoryRubricRevision,
  theorySuggestionRevision,
} from "./theory-review-status.ts";
import type { TheoryWorkingTree } from "./theory-stage.ts";

function tree(partial: Partial<TheoryWorkingTree> = {}): TheoryWorkingTree {
  return {
    prompt: "Discuss five ways.",
    sourceLabel: "1.",
    parts: [],
    suggestion: { blocks: [{ text: "Time management" }, { text: "Reading" }] },
    approvals: {},
    rubric: [],
    rubricApproval: null,
    ...partial,
  };
}

test("suggestion revision follows the prompt chain and suggestion blocks", () => {
  const item = tree({
    parts: [{
      stableKey: "a",
      label: "a",
      prompt: "Part a",
      order: 1,
      marks: null,
      parts: [{
        stableKey: "a/i",
        label: "i",
        prompt: "Nested",
        order: 1,
        marks: null,
        parts: [],
        suggestion: { blocks: [{ text: "One example" }] },
      }],
    }],
  });
  assert.equal(theorySuggestionRevision(item, "root"), "Discuss five ways.\nTime management\nReading");
  assert.equal(theorySuggestionRevision(item, "a/i"), "Discuss five ways.\nPart a\nNested\nOne example");
});

test("a matching revision is approved and a prompt edit clears it", () => {
  const item = tree();
  const revision = theorySuggestionRevision(item, "root");
  const approval = { by: "reviewer", at: "2026-10-11T09:30:00.000Z", revision };
  assert.equal(currentSuggestionApproval(item, approval, "root")?.by, "reviewer");
  const edited = tree({ prompt: "Discuss six ways." });
  assert.equal(currentSuggestionApproval(edited, approval, "root"), null);
  assert.deepEqual(pendingSuggestionKeys(item, { ...item, approvals: { root: approval } }), []);
  assert.deepEqual(pendingSuggestionKeys(item, item), ["root"]);
});

test("rubric revision includes the point and the prompt context", () => {
  const item = tree();
  const revision = theoryRubricRevision(item, [{ partKey: "", pointText: "Names a duty", marks: 2 }]);
  assert.match(revision, /^1\n\nNames a duty\n2\nDiscuss five ways\.\n$/);
});

test("a saved import stays saved when the suggestion is approved, even without a rubric", () => {
  const base = { warnings: [], resolvedWarnings: [] as string[], sectionPaperId: "paper" };
  const pendingSuggestion = tree();
  assert.equal(theoryDisplayStatus({ ...base, reviewState: "saved", theory: pendingSuggestion, theoryExtracted: pendingSuggestion }), "needs_review");
  const revision = theorySuggestionRevision(pendingSuggestion, "root");
  const complete = tree({ approvals: { root: { by: "reviewer", at: "2026-10-11T09:30:00.000Z", revision } } });
  assert.equal(theoryDisplayStatus({ ...base, reviewState: "saved", theory: complete, theoryExtracted: complete }), "saved");
  const withRubric = tree({
    approvals: complete.approvals,
    rubric: [{ partKey: "", pointText: "Names a duty", marks: 2 }],
  });
  assert.equal(theoryDisplayStatus({ ...base, reviewState: "saved", theory: withRubric, theoryExtracted: withRubric }), "saved");
  const noSuggestion = tree();
  delete noSuggestion.suggestion;
  assert.equal(theoryDisplayStatus({ ...base, reviewState: "saved", theory: noSuggestion, theoryExtracted: noSuggestion }), "saved");
});

test("ready follows suggestion review and a linked paper, not rubric or item approval", () => {
  const item = tree();
  const revision = theorySuggestionRevision(item, "root");
  const approvedTree = tree({ approvals: { root: { by: "reviewer", at: "2026-10-11T09:30:00.000Z", revision } } });
  const base = { warnings: [], resolvedWarnings: [] as string[], theory: approvedTree, theoryExtracted: approvedTree };
  assert.equal(theoryDisplayStatus({ ...base, reviewState: "pending", sectionPaperId: "paper" }), "ready");
  assert.equal(theoryDisplayStatus({ ...base, reviewState: "pending", sectionPaperId: null }), "needs_review");
  assert.equal(theoryDisplayStatus({ ...base, reviewState: "pending", sectionPaperId: "paper", theory: item, theoryExtracted: item }), "needs_review");
  assert.equal(theoryDisplayStatus({
    ...base,
    reviewState: "approved",
    sectionPaperId: "paper",
    warnings: [{ code: "prompt_answer_scope_mismatch", severity: "warning" }],
  }), "blocked");
  assert.equal(theoryDisplayStatus({ ...base, reviewState: "excluded", sectionPaperId: "paper" }), "skipped");
  assert.equal(theoryDisplayStatus({
    ...base,
    reviewState: "pending",
    sectionPaperId: "paper",
    warnings: [{ code: "unsupported_content", severity: "error", message: "Paragraph 490 contains unsupported content." }],
    resolvedWarnings: [],
  }), "blocked");
  assert.equal(theoryDisplayStatus({
    ...base,
    reviewState: "pending",
    sectionPaperId: "paper",
    warnings: [{ code: "unsupported_content", severity: "error", message: "Paragraph 490 contains unsupported content." }],
    resolvedWarnings: ["unsupported_content:490"],
  }), "ready");
  assert.equal(theoryDisplayStatus({
    ...base,
    reviewState: "pending",
    sectionPaperId: "paper",
    paperNumberOccupied: true,
  }), "needs_review");
  assert.equal(theoryDisplayStatus({
    ...base,
    reviewState: "pending",
    sectionPaperId: "paper",
    hasUnresolvedExactMatch: true,
  }), "needs_review");
});
