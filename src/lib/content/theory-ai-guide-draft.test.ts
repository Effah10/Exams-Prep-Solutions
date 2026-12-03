import assert from "node:assert/strict";
import test from "node:test";

import {
  buildProposedTheoryMarkingGuide,
  extractSavedPartGuideMap,
  isNonCreditAnswerHeading,
} from "./theory-ai-guide-draft.ts";

test("isNonCreditAnswerHeading excludes prompt-echo headings from credit-earning answers", () => {
  assert.equal(isNonCreditAnswerHeading("Uses of DNA testing in humans.", "State three uses of DNA testing in humans."), true);
  assert.equal(isNonCreditAnswerHeading("Noble gases present in the air", "Name three noble gases present in the air."), true);
  assert.equal(
    isNonCreditAnswerHeading(
      "Precautions taken by farmers to minimize post-harvest losses of cereals in Ghana.",
      "State three precautions taken by farmers to minimize post-harvest losses of cereals in Ghana.",
    ),
    true,
  );
  assert.equal(
    isNonCreditAnswerHeading(
      "DNA is used in paternity and maternity testing to determine the biological relationship between a child and a potential father.",
      "State three uses of DNA testing in humans.",
    ),
    false,
  );
  assert.equal(isNonCreditAnswerHeading("Argon (Ar)", "Name three noble gases present in the air."), false);
});

test("buildProposedTheoryMarkingGuide excludes headings from credit-earning points and keys modelAnswer by full part id", () => {
  const guide = buildProposedTheoryMarkingGuide({
    questionText: "Integrated Science Q1",
    parts: [
      {
        key: "a.i",
        label: "i",
        prompt: "What are chromosomes?",
        marks: null,
        answer: "Chromosomes are thread-like structures made of DNA and proteins found in the nucleus of a cell.",
      },
      {
        key: "a.ii",
        label: "ii",
        prompt: "State three uses of DNA testing in humans.",
        marks: null,
        answer: [
          "Uses of DNA testing in humans.",
          "DNA is used in paternity and maternity testing.",
          "It helps in forensic investigations to identify suspects.",
          "It is used to diagnose genetic disorders.",
        ].join("\n"),
      },
      {
        key: "b.i",
        label: "i",
        prompt: "Name three noble gases present in the air.",
        marks: null,
        answer: ["Noble gases present in the air", "Argon (Ar)", "Helium (He)", "Neon (Ne)", "Krypton (Kr)"].join("\n"),
      },
    ],
    matchedSolution: "(a)\nChromosomes...\n(b)\nArgon",
    sourceMaximum: null,
  });

  assert.deepEqual(guide.unresolvedPartKeys, []);
  const a2 = guide.parts.find((p) => p.partKey === "a.ii");
  assert.ok(a2);
  assert.ok(!a2.points[0].text.includes("Uses of DNA testing in humans"), "heading must not earn credit");
  assert.ok(a2.points[0].text.includes("paternity and maternity testing"));

  const b1 = guide.parts.find((p) => p.partKey === "b.i");
  assert.ok(b1);
  assert.ok(!b1.points[0].text.includes("Noble gases present in the air"), "heading must not earn credit");
  assert.ok(b1.points[0].text.includes("Argon (Ar)"));

  assert.ok(guide.modelAnswer.includes("(a)(i) Chromosomes are thread-like structures"));
  assert.ok(guide.modelAnswer.includes("(b)(i) Argon (Ar)"));
});

test("buildProposedTheoryMarkingGuide hydrates approved leaf parts from saved theory_marking_points after reload", () => {
  const savedPoints = [
    { text: "(a)(i) Chromosomes are thread-like structures made of DNA and proteins.", marks: 2 },
    { text: "(b)(i) Any 3 acceptable: Argon (Ar); Helium (He); Neon (Ne)", marks: 3 },
  ];
  const map = extractSavedPartGuideMap(savedPoints);
  assert.equal(map.get("a.i")?.marks, 2);
  assert.equal(map.get("b.i")?.marks, 3);

  const guide = buildProposedTheoryMarkingGuide({
    questionText: "Integrated Science Q1",
    parts: [
      { key: "a.i", label: "i", prompt: "What are chromosomes?", marks: null, answer: null },
      { key: "b.i", label: "i", prompt: "Name three noble gases present in the air.", marks: null, answer: null },
    ],
    // Legacy saved model_answer with only (a) / (b) headers
    matchedSolution: "(a)\nChromosomes are thread-like structures...\n(b)\nArgon (Ar)",
    sourceMaximum: 5,
    savedGuidePoints: savedPoints,
  });

  assert.deepEqual(guide.unresolvedPartKeys, []);
  assert.equal(guide.parts.length, 2);
  assert.equal(guide.parts[0].unresolved, false);
  assert.ok(guide.parts[0].modelAnswer.includes("Chromosomes are thread-like structures"));
  assert.equal(guide.parts[0].maximumMarks, 2);
  assert.equal(guide.parts[1].unresolved, false);
  assert.ok(guide.parts[1].modelAnswer.includes("Argon (Ar)"));
  assert.equal(guide.parts[1].maximumMarks, 3);
});
