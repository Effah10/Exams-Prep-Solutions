import assert from "node:assert/strict";
import test from "node:test";

import { buildPaperStructureRecoveryPreview } from "./exam-paper-structure-recovery.ts";

test("paper structure recovery previews missing headings and collapsed paragraphs without overwriting staff edits", () => {
  const extracted = {
    format: "paper-sections-prototype-v1" as const,
    contentKind: "mixed" as const,
    warnings: [],
    summary: { objectiveQuestions: 2, theoryQuestions: 1, sectionKinds: ["objective" as const, "theory" as const] },
    sections: [
      {
        kind: "objective" as const,
        heading: null,
        extraction: {
          format: "numbered-objective-v1" as const,
          preamble: [],
          paperSuggestions: [],
          documentWarnings: [],
          summary: {
            paragraphs: 0,
            questions: 2,
            options: 0,
            answerCandidates: 0,
            missingExplanations: 0,
            byStatus: { needs_confirmation: 0, needs_attention: 0, blocked: 0 },
            warningCounts: {},
          },
          questions: [
            {
              sequence: 1,
              sourceNumber: 1,
              sourceLabel: "Question 1",
              numbering: "typed" as const,
              stem: "**PART A**\n\n**SECTION I**\n\nChoose the opposite.\n\nStem one ++word++.",
              statements: [],
              questionText: "**PART A**\n\n**SECTION I**\n\nChoose the opposite.\n\nStem one ++word++.",
              options: [],
              answer: { status: "missing" as const, label: null, optionIndex: null, basis: null, evidence: "" },
              explanation: null,
              metadata: {},
              paragraphs: { question: 1, all: [1] },
              unsupported: [],
              warnings: [],
              reviewStatus: "needs_attention" as const,
            },
            {
              sequence: 2,
              sourceNumber: 2,
              sourceLabel: "Question 2",
              numbering: "typed" as const,
              stem: "**PART A**\n\n**SECTION I**\n\nChoose the opposite.\n\nStem two.",
              statements: [],
              questionText: "**PART A**\n\n**SECTION I**\n\nChoose the opposite.\n\nStem two.",
              options: [],
              answer: { status: "missing" as const, label: null, optionIndex: null, basis: null, evidence: "" },
              explanation: null,
              metadata: {},
              paragraphs: { question: 2, all: [2] },
              unsupported: [],
              warnings: [],
              reviewStatus: "needs_attention" as const,
            },
          ],
        },
      },
      {
        kind: "theory" as const,
        heading: null,
        extraction: {
          format: "numbered-theory-prototype-v1" as const,
          heading: null,
          paperSuggestions: [],
          sections: [],
          sharedPrompts: [],
          documentWarnings: [],
          summary: {
            paragraphs: 0,
            questions: 1,
            parts: 0,
            suggestedAnswers: 0,
            ambiguousItems: 0,
            unsupportedItems: 0,
            byStatus: { needs_confirmation: 1, needs_attention: 0, blocked: 0 },
          },
          questions: [
            {
              sequence: 1,
              sourceNumber: 1,
              sourceLabel: "Summary",
              numbering: "typed" as const,
              section: null,
              prompt: "**Summary**\n\nRead carefully.\n\nNo one can pretend.",
              promptParagraphs: [10],
              parts: [],
              suggestedAnswer: null,
              warnings: [],
              unsupported: [],
              source: { startParagraph: 10, endParagraph: 12 },
              reviewStatus: "needs_confirmation" as const,
            },
          ],
        },
      },
    ],
  };

  const preview = buildPaperStructureRecoveryPreview(extracted, [
    { questionId: "q1", questionType: "objective", sourceNumber: 1, displayOrder: 1, questionText: "Stem one ++word++." },
    { questionId: "q2", questionType: "objective", sourceNumber: 2, displayOrder: 2, questionText: "Staff edited stem two." },
    { questionId: "q99", questionType: "objective", sourceNumber: 99, displayOrder: 3, questionText: "Unknown question." },
    { questionId: "t1", questionType: "theory", sourceNumber: 1, displayOrder: 4, questionText: "**Summary** Read carefully. No one can pretend." },
  ]);

  assert.deepEqual(preview.ready.map((i) => i.questionId), ["q1", "t1"]);
  assert.deepEqual(preview.staffEdited.map((i) => i.questionId), ["q2"]);
  assert.deepEqual(preview.uncertain.map((i) => i.questionId), ["q99"]);
});
