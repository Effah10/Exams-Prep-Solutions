import assert from "node:assert/strict";
import test from "node:test";

import { canEnableFromBank, guideAfterReload, guideDraftFromView, guideDraftProblems, prefillImportedCriteria, type TheoryAutoGuideView } from "./theory-auto-guide.ts";

const revision = "a".repeat(64);

function view(overrides: Partial<TheoryAutoGuideView> = {}): TheoryAutoGuideView {
  return {
    questionId: "68a00000-0000-4000-8000-000000000010",
    attemptQuestionId: null,
    questionText: "Synthetic question.",
    status: "missing",
    reason: null,
    questionRevision: revision,
    maximum: 4,
    allocations: [{ key: "", label: null, maximum: 4 }],
    importedPoints: [],
    setupPreview: {
      status: "ready",
      markingMode: null,
      proposedMode: "reference",
      maximum: 4,
      referencePreview: "Reference prose for the whole question.",
      referenceSource: "model_answer",
      setupIssues: [],
      questionRevision: revision,
      guideEnabled: false,
      guideRevision: null,
      policyId: "theory_auto_default_policy_v1",
      policyVersion: 1,
    },
    referenceReviews: [],
    guide: null,
    ...overrides,
  };
}

test("bank enable is ready only when setup issues are clear and a mode is proposed", () => {
  assert.equal(canEnableFromBank(view().setupPreview), true);
  assert.equal(canEnableFromBank({ ...view().setupPreview!, setupIssues: ["missing_reference_answer"] }), false);
  assert.equal(canEnableFromBank({ ...view().setupPreview!, status: "configured", guideEnabled: true }), false);
});

test("imported points fill the form only when their marks already match, and they are not approved", () => {
  const ready = view({
    importedPoints: [
      { text: "Hospitals", marks: 2, partKey: "" },
      { text: "Workers", marks: 2, partKey: "" },
    ],
  });
  const draft = guideDraftFromView(ready);
  assert.equal(draft.criteria.length, 2);
  assert.equal(draft.criteria[0]?.text, "Hospitals");
  assert.equal(draft.partialCreditRules, "");
  assert.equal(ready.status, "missing");
  assert.equal(prefillImportedCriteria(view({
    importedPoints: [{ text: "Only one point", marks: 2, partKey: "" }],
  })), null);
});

test("a reload keeps entered criteria and a short total cannot be approved", () => {
  const current = guideDraftFromView(view());
  current.criteria[0] = { id: "c1", partKey: "", text: "Typed point", marks: "4", alternatives: "another way" };
  current.partialCreditRules = "Award the point when it is present.";
  const next = view({ questionRevision: "b".repeat(64), status: "renew", reason: "question_changed" });
  const kept = guideAfterReload(current, true, next);
  assert.equal(kept.criteria[0]?.text, "Typed point");
  assert.deepEqual(guideDraftProblems(view(), { ...current, criteria: [{ ...current.criteria[0], marks: "1" }] }), ["allocation_mismatch"]);
  assert.deepEqual(guideDraftProblems(view(), current), []);
});
