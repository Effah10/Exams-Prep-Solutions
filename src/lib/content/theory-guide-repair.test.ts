import test from "node:test";
import assert from "node:assert/strict";

import {
  assessSolutionFileCompatibility,
  type ExtractedTheorySolutionBlock,
  type PaperTheoryQuestionTarget,
} from "../import/theory-solution-import.ts";
import { planTheoryGuideRepair, type SavedTheoryQuestionForRepair } from "./theory-guide-repair.ts";

test("assessSolutionFileCompatibility blocks Science solutions attached to a Social Studies paper with conflicting excerpts", () => {
  const socialStudiesPaper: PaperTheoryQuestionTarget[] = [
    {
      questionId: "ss-q1",
      sourceNumber: 1,
      displayOrder: 1,
      questionText: "Explain the concept socialization agent.",
      marks: 7,
      parts: [{ key: "a", label: "a", prompt: "Explain the concept socialization agent.", marks: null }],
    },
    {
      questionId: "ss-q4",
      sourceNumber: 4,
      displayOrder: 4,
      questionText: "Justify any four reasons that makes it necessary for an individual to know him/herself.",
      marks: 14,
      parts: [
        { key: "a.i", label: "i", prompt: "What is self-identity?", marks: null },
        { key: "a.ii", label: "ii", prompt: "Highlight two ways the concept self can be expressed in an individual.", marks: null },
        { key: "b", label: "b", prompt: "Justify any four reasons that makes it necessary for an individual to know him/herself.", marks: null },
      ],
    },
  ];

  const scienceSolutions: ExtractedTheorySolutionBlock[] = [
    {
      questionNumber: 1,
      sectionTitle: null,
      part: "a",
      subpart: null,
      rawHeader: "Question 1(a)",
      text: "Chromosomes are thread-like structures made of DNA and proteins found in the nucleus of a cell. Noble gases include Argon, Helium, Neon.",
      lines: ["Chromosomes are thread-like structures made of DNA and proteins found in the nucleus of a cell.", "Noble gases include Argon, Helium, Neon."],
    },
    {
      questionNumber: 4,
      sectionTitle: null,
      part: "a",
      subpart: null,
      rawHeader: "Question 4(a)",
      text: "An organic functional group is a specific atom or group of atoms within an organic molecule. HCOOH is carboxyl group, CH3CH(OH)CH3 is hydroxyl group.",
      lines: ["An organic functional group is a specific atom or group of atoms within an organic molecule.", "HCOOH is carboxyl group, CH3CH(OH)CH3 is hydroxyl group."],
    },
  ];

  const res = assessSolutionFileCompatibility(
    scienceSolutions,
    socialStudiesPaper,
    "Social Studies · 2024 · Theory",
  );

  assert.equal(res.status, "mismatch");
  assert.equal(res.paperTitle, "Social Studies · 2024 · Theory");
  assert.equal(res.pairedCount, 2);
  assert.equal(res.matchedWithOverlap, 0);
  assert.ok(res.conflicts.length >= 2);
  assert.match(res.conflicts[0].destinationPrompt, /socialization/i);
  assert.match(res.conflicts[0].solutionExcerpt, /Chromosomes/i);
});

test("assessSolutionFileCompatibility accepts matching Science solutions on a Science paper", () => {
  const sciencePaper: PaperTheoryQuestionTarget[] = [
    {
      questionId: "sci-q1",
      sourceNumber: 1,
      displayOrder: 47,
      questionText: "What are chromosomes? State three uses of DNA testing in humans. Name three noble gases present in the air.",
      marks: 20,
      parts: [
        { key: "a.i", label: "i", prompt: "What are chromosomes?", marks: null },
        { key: "b.i", label: "i", prompt: "Name three noble gases present in the air.", marks: null },
      ],
    },
  ];

  const scienceSolutions: ExtractedTheorySolutionBlock[] = [
    {
      questionNumber: 1,
      sectionTitle: null,
      part: "a",
      subpart: null,
      rawHeader: "Question 1(a)",
      text: "Chromosomes are thread-like structures made of DNA and proteins. Noble gases present in the air: Argon, Helium, Neon.",
      lines: ["Chromosomes are thread-like structures made of DNA and proteins.", "Noble gases present in the air: Argon, Helium, Neon."],
    },
  ];

  const res = assessSolutionFileCompatibility(scienceSolutions, sciencePaper, "Integrated Science · 2024 · Mixed");
  assert.equal(res.status, "compatible");
  assert.equal(res.matchedWithOverlap, 1);
});

test("Social Studies Q4(b) collapses 5 numbered acceptable answers into one capped marking guide and is idempotent", () => {
  const q4: SavedTheoryQuestionForRepair = {
    questionId: "ss-q4",
    paperId: "paper-ss",
    paperTitle: "Social Studies · 2024",
    questionLabel: "Q4",
    questionText: "Justify any four reasons that makes it necessary for an individual to know him/herself.",
    modelAnswer: "",
    points: [],
    isApproved: false,
    updatedAt: "2026-12-03T00:00:00Z",
    parts: [
      { key: "a.i", label: "i", prompt: "What is self-identity?", marks: 2 },
      { key: "a.ii", label: "ii", prompt: "Highlight two ways the concept self can be expressed in an individual.", marks: 2 },
      { key: "b", label: "b", prompt: "Justify any four reasons that makes it necessary for an individual to know him/herself.", marks: null },
      { key: "b.i", label: "i", prompt: "**Discovery and building aware of individual's weakness:** The individual may not be able to have all the human qualities.", marks: 2 },
      { key: "b.ii", label: "ii", prompt: "***Discovery and building aware of individual's strengths:*** the moment an individual is able to discover his/her strength he/she tries to build on that.", marks: 2 },
      { key: "b.iii", label: "iii", prompt: "***Enabling the individual to relate, interact and communicate well with other people:*** whenever an individual is able to know himself, he learns how to relate.", marks: 2 },
      { key: "b.iv", label: "iv", prompt: "***Enabling the individual to understand and accept him/herself:*** Sometime, individuals tries to blame others for some happenings.", marks: 2 },
      { key: "b.v", label: "v", prompt: "***It helps the individual to make the right decision:*** Individuals make decisions according to whom they are.", marks: 2 },
    ],
  };

  const proposal = planTheoryGuideRepair(q4);
  assert.ok(proposal);
  assert.equal(proposal.status, "clear_match");
  assert.ok(proposal.issues.includes("numbered_answers_as_subparts"));
  assert.equal(proposal.collapseSubparts?.parentKey, "b");
  assert.equal(proposal.collapseSubparts?.removedSubpartKeys.length, 5);
  assert.equal(proposal.collapseSubparts?.capCount, 4);
  // Part (b) is capped at 4 distinct justified reasons × 2 marks = 8; whole Q4 includes (a)(i) 2 + (a)(ii) 2 + (b) 8 = 12
  assert.equal(proposal.proposedStudentMaximum, 12);
  assert.equal(proposal.proposedPoints.length, 1);
  assert.equal(proposal.proposedPoints[0].marks, 8);
  assert.equal(proposal.proposedPoints[0].partKey, "b");
  assert.match(proposal.proposedPoints[0].text, /Any 4 distinct justified reasons/i);
  assert.match(proposal.proposedPoints[0].text, /Discovery and building aware of individual's weakness/i);
  assert.match(proposal.proposedPoints[0].text, /It helps the individual to make the right decision/i);

  // Idempotency: after applying the repair (removing b.i..b.v and saving the guide), running again returns null
  const repairedQ4: SavedTheoryQuestionForRepair = {
    ...q4,
    parts: q4.parts.filter((p) => !proposal.collapseSubparts?.removedSubpartKeys.includes(p.key)),
    modelAnswer: proposal.proposedModelAnswer ?? "",
    points: proposal.proposedPoints,
    isApproved: true,
  };
  const secondPass = planTheoryGuideRepair(repairedQ4);
  assert.equal(secondPass, null);
});

test("planTheoryGuideRepair flags wrong-subject saved model answer as an exception requiring the correct DOCX without inventing an answer", () => {
  const polluted: SavedTheoryQuestionForRepair = {
    questionId: "ss-q4-polluted",
    paperId: "paper-ss",
    paperTitle: "Social Studies · 2024",
    questionLabel: "Q4",
    questionText: "What is self-identity? Highlight two ways the concept self can be expressed in an individual.",
    modelAnswer:
      "(a)(i) An organic functional group is a specific atom or group of atoms within an organic molecule that is responsible for the molecule's characteristic chemical properties and reactions. HCOOH is carboxyl group.",
    points: [
      { text: "(a)(i) An organic functional group is a specific atom or group of atoms within an organic molecule.", marks: 2 },
    ],
    parts: [
      { key: "a.i", label: "i", prompt: "What is self-identity?", marks: 2 },
      { key: "a.ii", label: "ii", prompt: "Highlight two ways the concept self can be expressed in an individual.", marks: 2 },
    ],
    isApproved: false,
    updatedAt: "2026-12-03T00:00:00Z",
  };

  const proposal = planTheoryGuideRepair(polluted);
  assert.ok(proposal);
  assert.equal(proposal.status, "exception");
  assert.equal(proposal.requiresCorrectDocx, true);
  assert.equal(proposal.proposedModelAnswer, null);
  assert.deepEqual(proposal.proposedPoints, []);
});
