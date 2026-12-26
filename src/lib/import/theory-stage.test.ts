import assert from "node:assert/strict";
import test from "node:test";

import type { ExtractionResult } from "./docx/extract.ts";
import type { PaperExtractionResult } from "./docx/paper.ts";
import type { ExtractedTheoryQuestion, TheoryExtractionResult } from "./docx/theory.ts";
import { importUiStatus } from "./batch-rules.ts";
import {
  buildPaperImportPlan,
  detectedMetadata,
  draftMark,
  marksConflict,
  overlayCanonicalPaperMarks,
  paperHasTheorySection,
  parseTheoryWorking,
  partMarkRollup,
  theoryItemCanSave,
  theoryScopeMismatch,
  theoryScopeText,
  theoryTreeFromQuestion,
} from "./theory-stage.ts";

function objectiveResult(): ExtractionResult {
  return {
    format: "numbered-objective-v1",
    preamble: [],
    paperSuggestions: [{ field: "year", value: "2032", source: "detected" }, { field: "duration", value: "120", source: "detected" }],
    questions: [],
    documentWarnings: [],
    summary: {
      paragraphs: 1,
      questions: 0,
      options: 0,
      answerCandidates: 0,
      missingExplanations: 0,
      byStatus: { needs_confirmation: 0, needs_attention: 0, blocked: 0 },
      warningCounts: {},
    },
  };
}

function theoryQuestion(): ExtractedTheoryQuestion {
  return {
    sequence: 1,
    sourceNumber: 1,
    sourceLabel: "1.",
    numbering: "typed",
    section: "A",
    prompt: "Explain the first idea.",
    promptParagraphs: [1],
    parts: [
      {
        label: "a",
        prompt: "Give one reason.",
        promptParagraphs: [2],
        parts: [
          {
            label: "i",
            prompt: "Name the group.",
            promptParagraphs: [3],
            parts: [],
            suggestedAnswer: { heading: { kind: "heading", text: "Suggested", paragraph: 4, listLabel: null, unsupported: [] }, blocks: [{ kind: "paragraph", text: "Citizens.", paragraph: 5, listLabel: null, unsupported: [] }], source: { startParagraph: 4, endParagraph: 5 } },
            warnings: [],
            source: { startParagraph: 3, endParagraph: 5 },
          },
        ],
        suggestedAnswer: null,
        warnings: [],
        source: { startParagraph: 2, endParagraph: 5 },
      },
    ],
    suggestedAnswer: null,
    warnings: [{ code: "missing_suggested_answer", severity: "warning", message: "No suggested answer." }],
    unsupported: [],
    source: { startParagraph: 1, endParagraph: 5 },
    reviewStatus: "needs_attention",
  };
}

function theoryResult(): TheoryExtractionResult {
  return {
    format: "numbered-theory-prototype-v1",
    heading: { text: "THEORY", paragraph: 2 },
    paperSuggestions: [{ field: "subject", value: "Social Studies", source: "detected" }, { field: "duration", value: "90", source: "detected" }],
    sections: [{ label: "A", title: "Civic life", headingParagraph: 3, titleParagraph: 4, sharedPrompts: [] }],
    sharedPrompts: [{ kind: "paragraph", text: "Use examples.", paragraph: 5, listLabel: null, unsupported: [] }],
    questions: [theoryQuestion()],
    documentWarnings: [],
    summary: { paragraphs: 5, questions: 1, parts: 2, suggestedAnswers: 1, ambiguousItems: 0, unsupportedItems: 0, byStatus: { needs_confirmation: 0, needs_attention: 1, blocked: 0 } },
  };
}

function mixedPaper(): PaperExtractionResult {
  return {
    format: "paper-sections-prototype-v1",
    sections: [
      { kind: "objective", heading: { text: "OBJECTIVE TEST", paragraph: 1 }, extraction: { ...objectiveResult(), questions: [] } },
      { kind: "theory", heading: { text: "THEORY", paragraph: 2 }, extraction: theoryResult() },
    ],
    warnings: [],
    contentKind: "mixed",
    summary: { objectiveQuestions: 0, theoryQuestions: 1, sectionKinds: ["objective", "theory"] },
  };
}

test("latin gamma sub-parts stage as gamma instead of rejecting the document", () => {
  const question = theoryQuestion();
  question.parts[0]!.parts.push({
    label: "ɤ",
    prompt: "red and blue",
    promptParagraphs: [6],
    parts: [],
    suggestedAnswer: null,
    warnings: [],
    source: { startParagraph: 6, endParagraph: 6 },
  });
  const tree = theoryTreeFromQuestion(question);
  assert.equal(tree.parts[0]?.parts[1]?.stableKey, "a/gamma");
  assert.equal(tree.parts[0]?.parts[1]?.label, "ɤ");
});

test("a part-only question keeps its source label and warns instead of rejecting the document", () => {
  const question = theoryQuestion();
  question.prompt = "";
  question.parts[0]!.prompt = "";
  const tree = theoryTreeFromQuestion(question);
  assert.equal(tree.prompt, "");
  assert.equal(tree.parts[0]?.prompt, "a");
  assert.equal(tree.parts[0]?.parts[0]?.prompt, "Name the group.");
  const plan = buildPaperImportPlan({
    format: "paper-sections-prototype-v1",
    sections: [{ kind: "theory", heading: { text: "THEORY", paragraph: 1 }, extraction: { ...theoryResult(), questions: [question] } }],
    warnings: [],
    contentKind: "theory",
    summary: { objectiveQuestions: 0, theoryQuestions: 1, sectionKinds: ["theory"] },
  });
  assert.equal(plan.theoryItems[0]?.warnings.some((warning) => warning.code === "missing_stem"), true);
  assert.equal(plan.theoryItems[0]?.warnings.some((warning) => warning.code.startsWith("missing_part_prompt_")), true);
});

test("a gap in lettered parts keeps the source labels and asks for review", () => {
  const question = theoryQuestion();
  const second = structuredClone(question.parts[0]!);
  second.label = "c";
  second.parts = [];
  question.parts.push(second);
  const plan = buildPaperImportPlan({
    format: "paper-sections-prototype-v1",
    sections: [{ kind: "theory", heading: { text: "THEORY", paragraph: 1 }, extraction: { ...theoryResult(), questions: [question] } }],
    warnings: [],
    contentKind: "theory",
    summary: { objectiveQuestions: 0, theoryQuestions: 1, sectionKinds: ["theory"] },
  });
  const gap = plan.theoryItems[0]?.warnings.find((warning) => warning.code.startsWith("part_label_gap_"));
  assert.equal(gap?.code, "part_label_gap_a_c");
  assert.deepEqual(plan.theoryItems[0]?.extracted.parts.map((part) => part.label), ["a", "c"]);
});

test("theory trees use stable nested keys and keep suggestions out of the rubric", () => {
  const tree = theoryTreeFromQuestion(theoryQuestion());
  assert.equal(tree.parts[0]?.stableKey, "a");
  assert.equal(tree.parts[0]?.parts[0]?.stableKey, "a/i");
  assert.equal(tree.parts[0]?.marks, null);
  assert.deepEqual(tree.parts[0]?.parts[0]?.suggestion?.blocks.map((block) => block.text), ["Suggested", "Citizens."]);
  assert.equal("rubric" in tree, false);
  assert.equal("approvals" in tree, false);
});

test("a mixed paper plan keeps objective items on the existing shape and never stores inferred duration", () => {
  const plan = buildPaperImportPlan(mixedPaper());
  assert.equal(plan.sections[0]?.kind, "objective");
  assert.equal(plan.sections[1]?.kind, "theory");
  assert.equal(plan.sections[1]?.detected.durationMinutes, 90);
  assert.equal(plan.sections[1]?.detected.marks, null);
  assert.equal(plan.sections[1]?.detected.selectionRule, null);
  assert.equal(plan.sections[1]?.detected.subject, "Social Studies");
  assert.deepEqual(plan.sections[1]?.detected.sharedPrompts, ["Use examples."]);
  assert.equal(plan.theoryItems[0]?.sectionOrdinal, 2);
  assert.equal(plan.theoryItems[0]?.sequence, 1);
  assert.equal(plan.objectiveItems.length, 0);
});

test("documents without a theory section stay off the theory staging plan", () => {
  const objectiveOnly: PaperExtractionResult = {
    format: "paper-sections-prototype-v1",
    sections: [{ kind: "objective", heading: null, extraction: objectiveResult() }],
    warnings: [],
    contentKind: "objective",
    summary: { objectiveQuestions: 0, theoryQuestions: 0, sectionKinds: ["objective"] },
  };
  assert.equal(paperHasTheorySection(objectiveOnly), false);
  assert.throws(() => buildPaperImportPlan(objectiveOnly), /theory_section_required/);
});

test("detected duration is recorded when the document states it", () => {
  const detected = detectedMetadata([{ field: "duration", value: "45", source: "detected" }, { field: "year", value: "2024", source: "detected" }]);
  assert.equal(detected.year, "2024");
  assert.equal(detected.durationMinutes, 45);
  assert.equal(detectedMetadata([{ field: "duration", value: "about an hour", source: "detected" }]).durationMinutes, null);
});

test("scope mismatch follows the individual and nation headings and ignores marks", () => {
  const conflict = {
    prompt: "Discuss one individual contribution.",
    sourceLabel: "1",
    totalMarks: null,
    parts: [],
    suggestion: { blocks: [{ text: "A nation contributed." }] },
  };
  assert.equal(theoryScopeMismatch(conflict), true);
  assert.equal(theoryScopeMismatch({ ...conflict, prompt: "Discuss one national contribution." }), false);
  assert.equal(theoryScopeMismatch({ ...conflict, suggestion: { blocks: [{ text: "An individual contributed." }] } }), false);
  assert.equal(theoryScopeText(conflict) !== theoryScopeText({ ...conflict, totalMarks: 10 }), false);
});

test("mixed objective items keep the section they were detected in", () => {
  const plan = buildPaperImportPlan({
    ...mixedPaper(),
    sections: [
      {
        kind: "objective",
        heading: { text: "OBJECTIVE TEST", paragraph: 1 },
        extraction: {
          ...objectiveResult(),
          questions: [{
            sequence: 1,
            sourceNumber: 4,
            sourceLabel: "4.",
            numbering: "typed",
            stem: "Which practice promotes unity?",
            statements: [],
            questionText: "Which practice promotes unity?",
            options: [
              { label: "A", text: "Conflict", paragraph: 2, evidence: [] },
              { label: "B", text: "Tolerance", paragraph: 3, evidence: [] },
            ],
            answer: { status: "candidate", label: "B", optionIndex: 1, basis: "explicit", evidence: "B" },
            explanation: null,
            metadata: {},
            paragraphs: { question: 1, all: [1] },
            unsupported: [],
            assets: [],
            warnings: [],
            reviewStatus: "needs_confirmation",
          }],
        },
      },
      mixedPaper().sections[1]!,
    ],
    summary: { objectiveQuestions: 1, theoryQuestions: 1, sectionKinds: ["objective", "theory"] },
  });
  assert.equal(plan.objectiveItems[0]?.sectionOrdinal, 1);
  assert.equal(plan.objectiveItems[0]?.sequence, 1);
  assert.equal(plan.theoryItems[0]?.sectionOrdinal, 2);
  assert.equal(plan.theoryItems[0]?.sequence, 2);
});

test("theory items stay in review until the item is approved, the paper is linked and scope warnings are clear", () => {
  const base = { warnings: [], resolvedWarnings: [] as string[], sectionPaperId: "paper" };
  assert.equal(theoryItemCanSave({ ...base, reviewState: "pending" }), false);
  assert.equal(theoryItemCanSave({ ...base, reviewState: "approved", sectionPaperId: null }), false);
  assert.equal(theoryItemCanSave({ ...base, reviewState: "approved", warnings: [{ code: "prompt_answer_scope_mismatch", severity: "warning" }] }), false);
  assert.equal(theoryItemCanSave({ ...base, reviewState: "approved" }), true);
  assert.equal(importUiStatus({ reviewState: "approved", answerConfirmed: false, warnings: [], resolvedWarnings: [], duplicateMatches: [], duplicateDecision: null, linkedQuestionId: null, working: { correctOptionLabel: null }, itemKind: "theory", theoryCanSave: true }), "ready");
  assert.equal(importUiStatus({ reviewState: "pending", answerConfirmed: false, warnings: [], resolvedWarnings: [], duplicateMatches: [], duplicateDecision: null, linkedQuestionId: null, working: { correctOptionLabel: null }, itemKind: "theory", theoryCanSave: false }), "needs_review");
});

test("explicit theory marks are kept and never inferred from parts or points", () => {
  const extracted = theoryTreeFromQuestion(theoryQuestion());
  assert.equal(extracted.totalMarks, null);
  assert.equal(extracted.parts[0]?.marks, null);
  assert.equal(extracted.parts[0]?.parts[0]?.marks, null);
  const stored = parseTheoryWorking({
    prompt: "Discuss five ways.",
    sourceLabel: "1.",
    totalMarks: 10,
    parts: [{ stableKey: "a", label: "a", prompt: "Part a", order: 1, marks: 4, parts: [{ stableKey: "a/i", label: "i", prompt: "Nested", order: 1, parts: [] }] }],
  });
  assert.equal(stored.totalMarks, 10);
  const saved = { reviewState: "saved", savedQuestionId: "q1", sectionId: "s1", theory: { totalMarks: 4 } };
  const pending = { reviewState: "pending", savedQuestionId: null, sectionId: "s1", theory: { totalMarks: 4 } };
  const overlaid = overlayCanonicalPaperMarks([saved, pending], [{ id: "s1", examPaperId: "paper" }], new Map([["paper:q1", 10]]));
  assert.equal(overlaid[0]?.theory?.totalMarks, 10);
  assert.equal(overlaid[1]?.theory?.totalMarks, 4);
  assert.equal(saved.theory.totalMarks, 4);
  assert.equal(stored.parts[0]?.marks, 4);
  assert.equal(stored.parts[0]?.parts[0]?.marks, null);
  assert.equal(draftMark("").state, "empty");
  assert.equal(draftMark("0").state, "invalid");
  assert.equal(draftMark("-1").state, "invalid");
  assert.equal(draftMark("10.555").state, "invalid");
  assert.deepEqual(draftMark("10"), { state: "value", marks: 10 });
});

test("part marks warn only when their rollup differs from an explicit question total", () => {
  const parts = [
    { stableKey: "a", label: "a", prompt: "A", order: 1, marks: 4, parts: [] },
    { stableKey: "b", label: "b", prompt: "B", order: 2, marks: 6, parts: [] },
  ];
  assert.equal(marksConflict(10, parts), null);
  assert.deepEqual(marksConflict(8, parts), { partSum: 10, total: 8 });
  assert.equal(marksConflict(null, parts), null);
  assert.equal(marksConflict(10, [{ ...parts[0]!, marks: null }, { ...parts[1]!, marks: null }]), null);
  const nested = [{
    stableKey: "a",
    label: "a",
    prompt: "A",
    order: 1,
    marks: 4,
    parts: [
      { stableKey: "a/i", label: "i", prompt: "I", order: 1, marks: 2, parts: [] },
      { stableKey: "a/ii", label: "ii", prompt: "II", order: 2, marks: 2, parts: [] },
    ],
  }];
  assert.equal(partMarkRollup(nested), 4);
  assert.equal(marksConflict(4, nested), null);
});
