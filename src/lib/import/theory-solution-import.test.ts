import assert from "node:assert/strict";
import test from "node:test";

import {
  extractTheorySolutionsFromBlocks,
  isHeadingOnlyTheoryAnswer,
  isVocabularyAlternativeAnswer,
  matchTheorySolutionsToPaperQuestions,
} from "./theory-solution-import.ts";
import { buildProposedTheoryMarkingGuide } from "../content/theory-ai-guide-draft.ts";
import { createAutoFakeProvider } from "../ai/theory-assessment/auto-worker.ts";
import { buildAutoPrompt, validateAutoOutput } from "../ai/theory-assessment/auto-prompt.ts";
import type { AutoGuide } from "../ai/theory-assessment/auto-guide.ts";
import type { Block } from "./docx/wordml.ts";

function para(index: number, text: string, listLabel?: string): Block {
  return {
    kind: "paragraph",
    index,
    text,
    runs: [{ text, bold: false, italic: false, underline: false, highlight: null, color: null }],
    list: listLabel
      ? { numId: "1", abstractNumId: "1", level: 0, format: "lowerLetter", value: 1, label: listLabel }
      : null,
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
  // Both parts have no matched answer, so they must be explicitly flagged as unresolved
  assert.deepEqual(withoutSource.unresolvedPartKeys, ["c.i", "c.ii"]);
});

test("extractTheorySolutionsFromBlocks handles combined-paper named answer sections without THEORY heading", () => {
  const blocks: Block[] = [
    para(1, "COMPREHENSION 1"),
    para(2, "Read the passage carefully."),
    para(3, "Answers to Comprehension 1"),
    para(4, "Ama suspected Kofi Babon because she caught him sprinkling powder.", "a)"),
    para(5, "(i) sneaked – went secretly; tiptoed", "e)"),
    para(6, "(ii) betraying – portraying; revealing; showing"),
    para(7, "Answers to Comprehension 2"),
    para(8, "(i) His coat was dirty and heavily patched.", "a)"),
    para(9, "(ii) Torn hat"),
    para(10, "Answers to Summary (Advertisements)"),
    para(11, "(a) Advertisements inform the public about available goods."),
    para(12, "(b) Advertisements create jobs for people."),
  ];

  const extracted = extractTheorySolutionsFromBlocks(blocks);
  assert.equal(extracted.status, "ok");
  assert.equal(extracted.hasTheoryHeading, false);
  assert.ok(extracted.solutions.length >= 3);
  const comp1 = extracted.solutions.find(
    (s) => s.sectionTitle?.includes("Comprehension 1") && s.part === "e" && s.subpart === "i",
  );
  assert.ok(comp1);
  assert.match(comp1.text, /sneaked.*went secretly; tiptoed/i);
});

test("heading-only answers are rejected, vocabulary alternatives count once, and any-N caps awards", () => {
  assert.equal(isHeadingOnlyTheoryAnswer("Answers to Comprehension 2"), true);
  assert.equal(isHeadingOnlyTheoryAnswer("Answers to Summary (Advertisements)"), true);
  assert.equal(isHeadingOnlyTheoryAnswer("Ama suspected Kofi Babon."), false);

  assert.equal(isVocabularyAlternativeAnswer("sneaked – went secretly; tiptoed"), true);

  const guide = buildProposedTheoryMarkingGuide({
    questionText: "Comprehension 1",
    parts: [
      {
        key: "e.i",
        label: "i",
        prompt: "Give another word or phrase that means the same as sneaked.",
        marks: null,
        answer: "sneaked – went secretly; tiptoed",
      },
      {
        key: "a",
        label: "a",
        prompt: "State any two signs of hardship from the passage.",
        marks: null,
        answer: "(i) His coat was dirty.\n(ii) Torn hat.\n(iii) Wrinkled face.\n(iv) Dirty hair.",
      },
    ],
    matchedSolution: "Answers to Comprehension 2",
    sourceMaximum: 2,
    sourceMaximumIsPrinted: false,
  });

  // Vocabulary synonym alternatives count as ONE award (1 mark), not two separate marks
  const vocabPart = guide.parts.find((p) => p.partKey === "e.i");
  assert.ok(vocabPart);
  assert.equal(vocabPart.points.length, 1);
  assert.equal(vocabPart.maximumMarks, 1);

  // "any two" with 4 acceptable examples shows all 4 examples but caps the award at 2
  const cappedPart = guide.parts.find((p) => p.partKey === "a");
  assert.ok(cappedPart);
  assert.equal(cappedPart.creditCap, 2);
  assert.equal(cappedPart.maximumMarks, 2);
  assert.match(cappedPart.points[0].text, /Torn hat/i);
  assert.match(cappedPart.points[0].text, /Dirty hair/i);

  // Whole question total = 1 + 2 = 3 (not crushed down to placeholder 2)
  assert.equal(guide.proposedMaximum, 3);
});

test("Answers to Summary matches Summary Q3 rather than Comprehension 1 with COMPREHENSION & SUMMARY banner", () => {
  const blocks: Block[] = [
    para(1, "Answers to Comprehension 1"),
    para(2, "Ama suspected Kofi Babon.", "a)"),
    para(3, "Answers to Summary (Advertisements)"),
    para(4, "Advertisements attract people's attention.", "a)"),
  ];
  const extracted = extractTheorySolutionsFromBlocks(blocks);
  assert.equal(extracted.status, "ok");

  const report = matchTheorySolutionsToPaperQuestions(extracted.solutions, [
    {
      questionId: "q-comp1",
      sourceNumber: 1,
      displayOrder: 101,
      questionText: "**COMPREHENSION & SUMMARY**\n\n**Comprehension 1**\nRead the passage...",
      marks: 2,
      parts: [],
    },
    {
      questionId: "q-summary",
      sourceNumber: 3,
      displayOrder: 103,
      questionText: "**Summary**\nRead the passage...",
      marks: 2,
      parts: [],
    },
  ]);

  assert.equal(report.totalQuestionsMatched, 2);
  const comp1Match = report.matched.find((m) => m.questionId === "q-comp1");
  const summaryMatch = report.matched.find((m) => m.questionId === "q-summary");
  assert.ok(comp1Match && summaryMatch);
  assert.match(comp1Match.modelAnswer, /Ama suspected Kofi Babon/i);
  assert.doesNotMatch(comp1Match.modelAnswer, /Advertisements attract/i);
  assert.match(summaryMatch.modelAnswer, /Advertisements attract/i);
});

test("partial student attempts earn credit only for answered subparts and total equals awarded marks (English & Science)", async () => {
  const provider = createAutoFakeProvider("ok");

  // 1. English 1993 Comprehension 1: student answers ONLY subpart (e)(i) correctly ("tiptoed")
  const englishGuide: AutoGuide = {
    answerKind: "typed",
    maximum: 18,
    markingMode: "criteria",
    referenceAnswer: null,
    partialCreditRules: "",
    effectivePartialCreditRules: "Credit each correct part; leave unanswered siblings at zero.",
    units: null,
    roundingRule: null,
    policyId: "theory_auto_default_policy_v2",
    policyVersion: 2,
    criteria: [
      { id: "c-a", partKey: "a", text: "(a) Ama suspected Kofi Babon because she caught him secretly sprinkling a powdered substance onto the rice and soup.", marks: 2, alternatives: [] },
      { id: "c-b", partKey: "b", text: "(b) Kofi Babon refused to let Ama see the contents of the small bottle.", marks: 2, alternatives: [] },
      { id: "c-c", partKey: "c", text: "(c) Ebo believed he was stronger than Babon and wanted to protect Kweku from being beaten.", marks: 2, alternatives: [] },
      { id: "c-d", partKey: "d", text: "(d) Metaphor (\"If he's a bull, I'm a lion\").", marks: 2, alternatives: [] },
      { id: "c-ei", partKey: "e/i", text: "(e)(i) sneaked – went secretly; tiptoed", marks: 1, alternatives: [] },
      { id: "c-eii", partKey: "e/ii", text: "(e)(ii) betraying – portraying; revealing; showing", marks: 1, alternatives: [] },
      { id: "c-eiii", partKey: "e/iii", text: "(e)(iii) intensified - increased; heightened", marks: 1, alternatives: [] },
      { id: "c-eiv", partKey: "e/iv", text: "(e)(iv) ferocity - fierceness; savagery; wildness", marks: 1, alternatives: [] },
      { id: "c-ev", partKey: "e/v", text: "(e)(v) thud - dull sound", marks: 1, alternatives: [] },
      { id: "c-evi", partKey: "e/vi", text: "(e)(vi) grabbed – seized; held tightly", marks: 1, alternatives: [] },
      { id: "c-fi", partKey: "f/i", text: "(f)(i) Adverb of manner", marks: 2, alternatives: [] },
      { id: "c-fii", partKey: "f/ii", text: "(f)(ii) It modifies the verb \"bit.\"", marks: 2, alternatives: [] },
    ],
  };

  const engAnswers = { "e/i": { text: "tiptoed" } };
  const engRaw = await provider.assess({
    system: "mark",
    user: buildAutoPrompt({ guide: englishGuide, responses: engAnswers, retry: false }).user,
    maxOutputTokens: 500,
    signal: new AbortController().signal,
  });
  assert.equal(engRaw.ok, true);
  const engValidated = validateAutoOutput(englishGuide, JSON.parse(engRaw.content), engAnswers);
  assert.equal(engValidated.ok, true);
  if (engValidated.ok) {
    assert.equal(engValidated.result.awardedTotal, 1);
    assert.equal(engValidated.result.maximumTotal, 18);
    assert.equal(engValidated.result.criteria.find((c) => c.id === "c-ei")?.awarded, 1);
    const otherAwarded = engValidated.result.criteria.filter((c) => c.id !== "c-ei").reduce((s, c) => s + c.awarded, 0);
    assert.equal(otherAwarded, 0);
  }

  // 2. Integrated Science 2024 Q1: student answers TWO different lettered parts ((a)(i) and (b)(i)) correctly
  const scienceGuide: AutoGuide = {
    answerKind: "typed",
    maximum: 22,
    markingMode: "criteria",
    referenceAnswer: null,
    partialCreditRules: "",
    effectivePartialCreditRules: "Credit each correct part; leave unanswered siblings at zero.",
    units: null,
    roundingRule: null,
    policyId: "theory_auto_default_policy_v2",
    policyVersion: 2,
    criteria: [
      { id: "s-ai", partKey: "a/i", text: "(a)(i) Chromosomes are thread-like structures made of DNA and proteins in the nucleus.", marks: 2, alternatives: [] },
      { id: "s-aii", partKey: "a/ii", text: "(a)(ii) Any 3 acceptable: paternity testing; forensic identification; genetic disorder screening.", marks: 3, alternatives: [] },
      { id: "s-bi", partKey: "b/i", text: "(b)(i) Any 3 acceptable: Argon; Helium; Neon; Krypton; Xenon.", marks: 3, alternatives: [] },
      { id: "s-bii", partKey: "b/ii", text: "(b)(ii) Noble gases have a full outer electron shell and stable configuration.", marks: 3, alternatives: [] },
      { id: "s-ci", partKey: "c/i", text: "(c)(i) Post-harvest loss is the reduction in quantity and quality of a crop after harvest.", marks: 3, alternatives: [] },
      { id: "s-cii", partKey: "c/ii", text: "(c)(ii) Any 3 acceptable: proper drying; airtight storage; pest control.", marks: 3, alternatives: [] },
      { id: "s-di", partKey: "d/i", text: "(d)(i) An inductor is a passive electronic component that stores energy in a magnetic field.", marks: 2, alternatives: [] },
      { id: "s-dii", partKey: "d/ii", text: "(d)(ii) Any 3 acceptable: electricity generation; water heating; crop drying.", marks: 3, alternatives: [] },
    ],
  };

  const sciAnswers = {
    "a/i": { text: "Chromosomes are thread-like structures made of DNA and proteins." },
    "b/i": { text: "Argon, Helium, Neon" },
  };
  const sciRaw = await provider.assess({
    system: "mark",
    user: buildAutoPrompt({ guide: scienceGuide, responses: sciAnswers, retry: false }).user,
    maxOutputTokens: 500,
    signal: new AbortController().signal,
  });
  assert.equal(sciRaw.ok, true);
  const sciValidated = validateAutoOutput(scienceGuide, JSON.parse(sciRaw.content), sciAnswers);
  assert.equal(sciValidated.ok, true);
  if (sciValidated.ok) {
    assert.equal(sciValidated.result.awardedTotal, 5);
    assert.equal(sciValidated.result.maximumTotal, 22);
    assert.equal(sciValidated.result.criteria.find((c) => c.id === "s-ai")?.awarded, 2);
    assert.equal(sciValidated.result.criteria.find((c) => c.id === "s-bi")?.awarded, 3);
    const otherAwarded = sciValidated.result.criteria
      .filter((c) => c.id !== "s-ai" && c.id !== "s-bi")
      .reduce((s, c) => s + c.awarded, 0);
    assert.equal(otherAwarded, 0);
  }
});
