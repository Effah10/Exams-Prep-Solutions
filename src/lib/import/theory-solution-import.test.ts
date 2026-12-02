import assert from "node:assert/strict";
import test from "node:test";

import {
  extractTheorySolutionsFromBlocks,
  matchTheorySolutionsToPaperQuestions,
} from "./theory-solution-import.ts";
import { buildProposedTheoryMarkingGuide } from "../content/theory-ai-guide-draft.ts";
import type { Block } from "./docx/wordml.ts";

function para(index: number, text: string): Block {
  return {
    kind: "paragraph",
    index,
    text,
    runs: [{ text, bold: false, italic: false, underline: false, highlight: null, color: null }],
    list: null,
    styleId: null,
    unsupported: [],
    mediaRefs: [],
  };
}

test("extractTheorySolutionsFromBlocks ignores objective section before THEORY and parses Question/part/subpart headers", () => {
  const blocks: Block[] = [
    para(1, "OBJECTIVE TEST"),
    para(2, "1. A"),
    para(3, "2. B"),
    para(4, "THEORY"),
    para(5, "Question 1(a)."),
    para(6, "Chromosomes are thread-like structures made of DNA."),
    para(7, "Uses of DNA testing in humans."),
    para(8, "Paternity testing and forensic identification."),
    para(9, "Question2(c)"),
    para(10, "A reflex action is an involuntary response."),
  ];

  const extracted = extractTheorySolutionsFromBlocks(blocks);
  assert.equal(extracted.status, "ok");
  assert.equal(extracted.hasTheoryHeading, true);
  assert.equal(extracted.solutions.length, 2);
  assert.equal(extracted.solutions[0].questionNumber, 1);
  assert.equal(extracted.solutions[0].part, "a");
  assert.equal(extracted.solutions[1].questionNumber, 2);
  assert.equal(extracted.solutions[1].part, "c");
});

test("matchTheorySolutionsToPaperQuestions matches by question, part, and subpart — never by list position", () => {
  const blocks: Block[] = [
    para(1, "THEORY"),
    para(2, "Question 2(b)"),
    para(3, "(i) Saponification is alkaline hydrolysis of fat."),
    para(4, "(ii) Brine precipitates the soap out of solution."),
    para(5, "Question 99(a)"),
    para(6, "Unmatched extra question."),
  ];
  const extracted = extractTheorySolutionsFromBlocks(blocks);
  assert.equal(extracted.status, "ok");

  // Only Q2 exists (at displayOrder 1, NOT position 2), plus Q1 with no solution in file
  const report = matchTheorySolutionsToPaperQuestions(extracted.solutions, [
    {
      questionId: "q-two",
      sourceNumber: 2,
      displayOrder: 1,
      questionText: "Q2",
      marks: 10,
      parts: [
        { key: "b.i", label: "i", prompt: "Define saponification.", marks: 2 },
        { key: "b.ii", label: "ii", prompt: "Explain the role of brine.", marks: 2 },
      ],
    },
    {
      questionId: "q-one",
      sourceNumber: 1,
      displayOrder: 2,
      questionText: "Q1",
      marks: 10,
      parts: [{ key: "a", label: "a", prompt: "What are chromosomes?", marks: 2 }],
    },
  ]);

  assert.equal(report.totalQuestionsMatched, 1);
  assert.equal(report.matched[0].questionId, "q-two");
  assert.deepEqual(report.matched[0].matchedParts, ["b"]);
  assert.equal(report.totalSubpartsMatched, 2);
  assert.equal(report.unmatchedSolutions.length, 1);
  assert.equal(report.unmatchedSolutions[0].questionNumber, 99);
});

test("buildProposedTheoryMarkingGuide preserves source marks when present and flags AI estimates when absent", () => {
  const withSource = buildProposedTheoryMarkingGuide({
    questionText: "Define chromosomes and state two uses of DNA testing.",
    parts: [
      { key: "a.i", label: "i", prompt: "What are chromosomes?", marks: 2 },
      { key: "a.ii", label: "ii", prompt: "State two uses of DNA testing.", marks: 2 },
    ],
    matchedSolution: "(a)\nChromosomes are thread-like DNA structures.\nUsed in paternity testing and forensics.",
    sourceMaximum: 4,
  });
  assert.equal(withSource.marksAreAiEstimate, false);
  assert.equal(withSource.marksSource, "source");
  assert.equal(withSource.proposedMaximum, 4);

  const withoutSource = buildProposedTheoryMarkingGuide({
    questionText: "Explain reflex action and give two examples.",
    parts: [
      { key: "c.i", label: "i", prompt: "Define reflex action.", marks: null },
      { key: "c.ii", label: "ii", prompt: "Give two examples of reflex actions.", marks: null },
    ],
    matchedSolution: null,
    sourceMaximum: null,
  });
  assert.equal(withoutSource.marksAreAiEstimate, true);
  assert.equal(withoutSource.marksSource, "ai_estimate");
  assert.ok(withoutSource.proposedMaximum > 0);
  assert.ok(withoutSource.points.length >= 2);
});
