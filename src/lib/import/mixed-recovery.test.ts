import assert from "node:assert/strict";
import test from "node:test";

import {
  batchNeedsMixedPaperRecovery,
  importClassificationKey,
  looksLikeMisclassifiedTheory,
  mixedRecoveryBlockedByLinkedItems,
  mixedRecoveryPreviewFingerprint,
  optionLabelsUnique,
  parseMixedRecoveryFingerprint,
  selectedOptionUnambiguous,
  snapshotImportItemForRecovery,
} from "./mixed-recovery.ts";

test("classification keys separate objective and theory source numbers", () => {
  assert.equal(
    importClassificationKey({ itemKind: "objective", sourceNumber: 4, sequence: 4, questionText: "Roads and bridges" }),
    "objective:4",
  );
  assert.equal(
    importClassificationKey({
      itemKind: "objective",
      sourceNumber: 4,
      sequence: 51,
      questionText: "(a) Define the following agents in the chain of distribution:",
    }),
    "theory:4",
  );
  assert.equal(
    importClassificationKey({ itemKind: "theory", sourceNumber: 4, sequence: 51, questionText: "anything" }),
    "theory:4",
  );
});

test("option helpers reject non-arrays, null, missing and duplicate labels", () => {
  assert.equal(optionLabelsUnique(null), false);
  assert.equal(optionLabelsUnique(undefined), false);
  assert.equal(optionLabelsUnique({ label: "A" }), false);
  assert.equal(optionLabelsUnique("A"), false);
  assert.equal(optionLabelsUnique([]), false);
  assert.equal(optionLabelsUnique([{ label: "", text: "x" }, { label: "B", text: "y" }]), false);
  assert.equal(optionLabelsUnique([{ label: "A", text: "x" }, { label: " a ", text: "y" }]), false);

  const options = [
    { label: "B", text: "Outline three roles" },
    { label: "C", text: "Explain three problems" },
    { label: "A", text: "Subsistence farming is" },
    { label: "B", text: "Role of Agriculture" },
  ];
  assert.equal(optionLabelsUnique(options), false);
  assert.equal(selectedOptionUnambiguous(options, "B"), false);
  assert.equal(selectedOptionUnambiguous(options, "C"), true);
  assert.equal(selectedOptionUnambiguous(null, "C"), false);
  assert.equal(optionLabelsUnique([
    { label: "A", text: "one" },
    { label: "B", text: "two" },
    { label: "C", text: "three" },
    { label: "D", text: "four" },
  ]), true);
});

test("flat mixed batches without theory items need recovery", () => {
  const paper = {
    format: "paper-sections-prototype-v1" as const,
    contentKind: "mixed" as const,
    warnings: [],
    summary: { objectiveQuestions: 50, theoryQuestions: 3, sectionKinds: ["objective", "theory"] as ("objective" | "theory")[] },
    sections: [
      { kind: "objective" as const, heading: null, extraction: { questions: [] } as never },
      { kind: "theory" as const, heading: null, extraction: { questions: [], summary: { questions: 3 } } as never },
    ],
  };
  assert.equal(
    batchNeedsMixedPaperRecovery({
      paper,
      sectionCount: 0,
      theoryItemCount: 0,
      items: [
        { itemKind: "objective", questionText: "An ad valorem tax is a" },
        { itemKind: "objective", questionText: "(a) Define price elasticity of supply." },
      ],
    }),
    true,
  );
  assert.equal(
    batchNeedsMixedPaperRecovery({
      paper,
      sectionCount: 2,
      theoryItemCount: 3,
      items: [{ itemKind: "theory", questionText: "(a) Define price elasticity of supply." }],
    }),
    false,
  );
});

test("misclassified theory detection and staff-edit snapshot", () => {
  assert.equal(looksLikeMisclassifiedTheory("(a) Define subsistence farming."), true);
  assert.equal(looksLikeMisclassifiedTheory("An ad valorem tax is a"), false);
  const snap = snapshotImportItemForRecovery({
    itemKind: "objective",
    sourceNumber: 6,
    sequence: 52,
    working: {
      questionText: "(a) Define price elasticity of supply. [staff]",
      explanation: "edited",
      correctOptionLabel: "C",
      options: [
        { label: "B", text: "one" },
        { label: "C", text: "two" },
        { label: "A", text: "three" },
        { label: "B", text: "four" },
      ],
    },
    extracted: {
      questionText: "(a) Define price elasticity of supply.",
      explanation: "original",
      answer: { label: "C" },
    },
    answerConfirmed: true,
    savedQuestionId: null,
    reviewState: "approved",
  });
  assert.equal(snap.key, "theory:6");
  assert.equal(snap.staffEdited, true);
  assert.equal(snap.answerConfirmed, true);
});

test("mixed recovery fingerprint encodes batch revision and planned counts", () => {
  const batchFingerprint = "a".repeat(64);
  const fingerprint = mixedRecoveryPreviewFingerprint({
    batchFingerprint,
    objectiveQuestions: 50,
    theoryQuestions: 3,
  });
  assert.equal(fingerprint, `mixed-recovery:${batchFingerprint}:50:3`);
  assert.deepEqual(parseMixedRecoveryFingerprint(fingerprint), {
    batchFingerprint,
    objectiveQuestions: 50,
    theoryQuestions: 3,
  });
  assert.equal(parseMixedRecoveryFingerprint("mixed-recovery:50:3:53"), null);
  assert.equal(parseMixedRecoveryFingerprint("mixed-recovery:only"), null);
  assert.equal(parseMixedRecoveryFingerprint(`mixed-recovery:${"b".repeat(63)}:50:3`), null);
});

test("linked saved_question_id blocks destructive mixed recovery", () => {
  assert.equal(mixedRecoveryBlockedByLinkedItems([{ reviewState: "pending", savedQuestionId: null }]), false);
  assert.equal(mixedRecoveryBlockedByLinkedItems([{ reviewState: "pending", savedQuestionId: "q1" }]), true);
  assert.equal(mixedRecoveryBlockedByLinkedItems([{ reviewState: "saved", savedQuestionId: null }]), true);
});
