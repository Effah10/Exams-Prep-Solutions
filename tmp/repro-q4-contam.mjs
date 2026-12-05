import { planTheoryGuideRepair } from "./src/lib/content/theory-guide-repair.ts";

const q = {
  questionId: "q4",
  paperId: "p",
  paperTitle: "SS",
  questionLabel: "Q4",
  questionText:
    "Answer all parts. What is self-identity? Justify any four reasons that makes it necessary for an individual to know him/herself.",
  modelAnswer:
    "(a)(i) An organic functional group is a specific atom or group of atoms within an organic molecule that is responsible for the molecule's characteristic chemical properties and reactions. (a) HCOOH: The functional group",
  points: [
    {
      text: "(a)(i) An organic functional group is a specific atom or group of atoms within an organic molecule.",
      marks: 2,
    },
    { text: "(a) HCOOH: carboxyl", marks: 2 },
  ],
  isApproved: false,
  updatedAt: "2026-12-05",
  parts: [
    { key: "a.i", label: "i", prompt: "What is self-identity?", marks: 2 },
    {
      key: "a.ii",
      label: "ii",
      prompt: "Highlight two ways the concept self can be expressed in an individual.",
      marks: 2,
    },
    {
      key: "b",
      label: "b",
      prompt:
        "Justify any four reasons that makes it necessary for an individual to know him/herself.",
      marks: null,
    },
    {
      key: "b.i",
      label: "i",
      prompt:
        "**Discovery and building aware of individual's weakness:** The individual may not be able to have all the human qualities.",
      marks: 2,
    },
    {
      key: "b.ii",
      label: "ii",
      prompt:
        "***Discovery and building aware of individual's strengths:*** the moment an individual is able to discover his/her strength.",
      marks: 2,
    },
    {
      key: "b.iii",
      label: "iii",
      prompt:
        "***Enabling the individual to relate, interact and communicate well with other people:*** whenever an individual knows himself.",
      marks: 2,
    },
    {
      key: "b.iv",
      label: "iv",
      prompt:
        "***Enabling the individual to understand and accept him/herself:*** Sometime, individuals try to blame others.",
      marks: 2,
    },
    {
      key: "b.v",
      label: "v",
      prompt:
        "***It helps the individual to make the right decision:*** Individuals make decisions according to whom they are.",
      marks: 2,
    },
  ],
};

const p = planTheoryGuideRepair(q);
console.log(
  JSON.stringify(
    {
      status: p?.status,
      requiresCorrectDocx: p?.requiresCorrectDocx,
      issues: p?.issues,
      summary: p?.summary,
      max: p?.proposedStudentMaximum,
      model: p?.proposedModelAnswer?.slice(0, 250),
      points: p?.proposedPoints,
    },
    null,
    2,
  ),
);
