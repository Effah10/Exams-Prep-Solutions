import test from "node:test";
import assert from "node:assert/strict";

import {
  assessSolutionFileCompatibility,
  matchTheorySolutionsToPaperQuestions,
  type ExtractedTheorySolutionBlock,
  type PaperTheoryQuestionTarget,
} from "../import/theory-solution-import.ts";
import {
  planTheoryGuideRepair,
  splitLabelledDefinitionsAcrossSiblingParts,
  type SavedTheoryQuestionForRepair,
} from "./theory-guide-repair.ts";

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

const q4Parts: SavedTheoryQuestionForRepair["parts"] = [
  { key: "a.i", label: "i", prompt: "What is self-identity?", marks: 2 },
  { key: "a.ii", label: "ii", prompt: "Highlight two ways the concept self can be expressed in an individual.", marks: 2 },
  { key: "b", label: "b", prompt: "Justify any four reasons that makes it necessary for an individual to know him/herself.", marks: null },
  { key: "b.i", label: "i", prompt: "**Discovery and building aware of individual's weakness:** The individual may not be able to have all the human qualities.", marks: 2 },
  { key: "b.ii", label: "ii", prompt: "***Discovery and building aware of individual's strengths:*** the moment an individual is able to discover his/her strength he/she tries to build on that.", marks: 2 },
  { key: "b.iii", label: "iii", prompt: "***Enabling the individual to relate, interact and communicate well with other people:*** whenever an individual is able to know himself, he learns how to relate.", marks: 2 },
  { key: "b.iv", label: "iv", prompt: "***Enabling the individual to understand and accept him/herself:*** Sometime, individuals tries to blame others for some happenings.", marks: 2 },
  { key: "b.v", label: "v", prompt: "***It helps the individual to make the right decision:*** Individuals make decisions according to whom they are.", marks: 2 },
];

test("contaminated Social Studies Q4 excludes chemistry, keeps collapse intent, and is not a clear apply", () => {
  const contaminated: SavedTheoryQuestionForRepair = {
    questionId: "ss-q4-contam",
    paperId: "paper-ss",
    paperTitle: "Social Studies · 2024",
    questionLabel: "Q4",
    questionText: "What is self-identity? Justify any four reasons that makes it necessary for an individual to know him/herself.",
    modelAnswer:
      "(a)(i) An organic functional group is a specific atom or group of atoms within an organic molecule that is responsible for the molecule's characteristic chemical properties and reactions. (a) HCOOH: The functional group",
    points: [
      { text: "(a)(i) An organic functional group is a specific atom or group of atoms within an organic molecule.", marks: 2 },
      { text: "(a) HCOOH: carboxyl", marks: 2 },
    ],
    parts: q4Parts,
    isApproved: false,
    updatedAt: "2026-12-05T00:00:00Z",
  };

  const proposal = planTheoryGuideRepair(contaminated);
  assert.ok(proposal);
  assert.equal(proposal.status, "exception");
  assert.equal(proposal.requiresCorrectDocx, true);
  assert.equal(proposal.proposedModelAnswer, null);
  assert.deepEqual(proposal.proposedPoints, []);
  assert.equal(proposal.proposedStudentMaximum, null);
  assert.ok(proposal.issues.includes("wrong_subject_model_answer"));
  assert.ok(proposal.issues.includes("numbered_answers_as_subparts"));
  assert.ok(proposal.incompletePartKeys.includes("a.i"));
  assert.ok(proposal.incompletePartKeys.includes("a.ii"));
  assert.match(proposal.summary, /does not match this question's topic/i);
  assert.doesNotMatch(proposal.summary + (proposal.proposedModelAnswer ?? ""), /organic functional group|HCOOH/i);
});

test("recoverable Social Studies Q4 collapses five answers under (b), preserves sibling marks, and is idempotent", () => {
  const q4: SavedTheoryQuestionForRepair = {
    questionId: "ss-q4",
    paperId: "paper-ss",
    paperTitle: "Social Studies · 2024",
    questionLabel: "Q4",
    questionText: "Justify any four reasons that makes it necessary for an individual to know him/herself.",
    modelAnswer:
      "(a)(i) Self-identity is how an individual perceives themselves.\n(a)(ii) Through cultural affiliation; through moral choices.",
    points: [
      { text: "(a)(i) Self-identity is how an individual perceives themselves.", marks: 2, partKey: "a.i" },
      { text: "(a)(ii) Any 2 acceptable: cultural affiliation; moral choices.", marks: 2, partKey: "a.ii" },
    ],
    isApproved: false,
    updatedAt: "2026-12-03T00:00:00Z",
    parts: q4Parts,
  };

  const proposal = planTheoryGuideRepair(q4);
  assert.ok(proposal);
  assert.equal(proposal.status, "clear_match");
  assert.ok(proposal.issues.includes("numbered_answers_as_subparts"));
  assert.equal(proposal.collapseSubparts?.parentKey, "b");
  assert.equal(proposal.collapseSubparts?.removedSubpartKeys.length, 5);
  assert.equal(proposal.collapseSubparts?.capCount, 4);
  assert.equal(proposal.incompletePartKeys.length, 0);
  assert.equal(proposal.proposedStudentMaximum, 12);
  assert.equal(proposal.proposedPoints.length, 3);
  const byKey = new Map(proposal.proposedPoints.map((pt) => [pt.partKey, pt]));
  assert.equal(byKey.get("a.i")?.marks, 2);
  assert.equal(byKey.get("a.ii")?.marks, 2);
  assert.equal(byKey.get("b")?.marks, 8);
  assert.match(byKey.get("b")!.text, /Any 4 distinct justified reasons/i);
  assert.doesNotMatch(proposal.proposedModelAnswer ?? "", /organic functional group|HCOOH/i);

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

test("Social Studies Q7 splits labelled definitions onto sibling parts without collapsing", () => {
  const combined =
    "Political Independence: This is the freedom of a country to govern itself without external control or influence, achieved by Ghana in 1957 while Economic Independence: this refers to a nation's ability to control its own economy and resources, producing and trading goods without being overly dependent on others.";

  const split = splitLabelledDefinitionsAcrossSiblingParts(combined, [
    { key: "a.i", prompt: "Political independence;", marks: 2 },
    { key: "a.ii", prompt: "Economic independence.", marks: 2 },
  ]);
  assert.equal(split.ok, true);
  if (!split.ok) return;
  assert.equal(split.assignments.length, 2);
  assert.match(split.assignments[0].excerpt, /^Political Independence:/i);
  assert.match(split.assignments[1].excerpt, /^Economic Independence:/i);

  const q7: SavedTheoryQuestionForRepair = {
    questionId: "ss-q7",
    paperId: "paper-ss",
    paperTitle: "Social Studies · 2024",
    questionLabel: "Q7",
    questionText: "Distinguish between the following:",
    modelAnswer: "",
    points: [{ text: `(a)(ii) ${combined}`, marks: 2, partKey: "a.ii" }],
    isApproved: false,
    updatedAt: "2026-12-05T00:00:00Z",
    parts: [
      { key: "a.i", label: "i", prompt: "Political independence;", marks: 2, answer: null },
      { key: "a.ii", label: "ii", prompt: "Economic independence.", marks: 2, answer: combined },
    ],
  };

  const proposal = planTheoryGuideRepair(q7);
  assert.ok(proposal);
  assert.equal(proposal.status, "clear_match");
  assert.ok(proposal.issues.includes("combined_labelled_definitions"));
  assert.equal(proposal.collapseSubparts, undefined);
  assert.equal(proposal.splitLabelledDefinitions?.assignments.length, 2);
  assert.equal(proposal.proposedPoints.length, 2);
  assert.equal(proposal.proposedStudentMaximum, 4);
  assert.match(proposal.proposedModelAnswer ?? "", /\(a\)\(i\)[\s\S]*Political Independence:/i);
  assert.match(proposal.proposedModelAnswer ?? "", /\(a\)\(ii\)[\s\S]*Economic Independence:/i);

  const repaired: SavedTheoryQuestionForRepair = {
    ...q7,
    modelAnswer: proposal.proposedModelAnswer ?? "",
    points: proposal.proposedPoints,
    parts: q7.parts.map((p) => {
      const assignment = proposal.splitLabelledDefinitions?.assignments.find((a) => a.partKey === p.key);
      return assignment ? { ...p, answer: assignment.excerpt } : p;
    }),
  };
  assert.equal(planTheoryGuideRepair(repaired), null);
});

test("DOCX attach matching splits labelled definitions across sibling prompts", () => {
  const paper: PaperTheoryQuestionTarget[] = [
    {
      questionId: "ss-q7",
      sourceNumber: 7,
      displayOrder: 6,
      questionText: "Distinguish between the following:",
      marks: 4,
      parts: [
        { key: "a.i", label: "i", prompt: "Political independence;", marks: 2 },
        { key: "a.ii", label: "ii", prompt: "Economic independence.", marks: 2 },
      ],
    },
  ];
  const solutions: ExtractedTheorySolutionBlock[] = [
    {
      questionNumber: 7,
      sectionTitle: null,
      part: "a",
      subpart: null,
      rawHeader: "Question 7(a)",
      text: "Political Independence: This is the freedom of a country to govern itself without external control. Economic Independence: this refers to a nation's ability to control its own economy.",
      lines: [
        "Political Independence: This is the freedom of a country to govern itself without external control. Economic Independence: this refers to a nation's ability to control its own economy.",
      ],
    },
  ];
  const report = matchTheorySolutionsToPaperQuestions(solutions, paper);
  assert.equal(report.matched.length, 1);
  const keys = report.matched[0].matchedSubparts.map((m) => m.partKey).sort();
  assert.deepEqual(keys, ["a.i", "a.ii"]);
  assert.match(report.matched[0].matchedSubparts.find((m) => m.partKey === "a.i")!.text, /Political Independence:/i);
  assert.match(report.matched[0].matchedSubparts.find((m) => m.partKey === "a.ii")!.text, /Economic Independence:/i);
});
