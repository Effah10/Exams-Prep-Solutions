import assert from "node:assert/strict";
import test from "node:test";

import {
  mergeOptionStructureAcknowledgements,
  nextMissingOptionLabel,
  proposeExplanationOptionPeel,
  proposeJoinedOptionSplit,
  proposeStemOptionSplit,
  resolvedOptionStructureWarnings,
} from "./option-correction.ts";

test("nextMissingOptionLabel keeps D when inserting C", () => {
  assert.equal(nextMissingOptionLabel(["A", "B", "D"]), "C");
  assert.equal(nextMissingOptionLabel(["A", "B", "C", "D"]), "E");
  assert.equal(nextMissingOptionLabel(["A", "B", "C", "D", "E", "F", "G", "H"]), null);
});

test("History Q17 joined A splits into A B C", () => {
  const parts = proposeJoinedOptionSplit("industrialists.B. explorers.C. traders.", "A");
  assert.deepEqual(parts, [
    { label: "A", text: "industrialists" },
    { label: "B", text: "explorers" },
    { label: "C", text: "traders" },
  ]);
});

test("History Q16 joined A splits into A B C", () => {
  const parts = proposeJoinedOptionSplit(
    "promotes African culture.B. fined the remains of dead Europeans.C. train the youths for subsistence agricult",
    "A",
  );
  assert.ok(parts);
  assert.equal(parts?.[0].label, "A");
  assert.equal(parts?.[1].label, "B");
  assert.equal(parts?.[2].label, "C");
  assert.match(parts?.[0].text ?? "", /African culture/i);
});

test("ambiguous joined text is not auto-split", () => {
  assert.equal(proposeJoinedOptionSplit("physical disability.", "A"), null);
  assert.equal(proposeJoinedOptionSplit("A and B together without markers", "A"), null);
});

test("Economics Q41 peels C from explanation", () => {
  const peeled = proposeExplanationOptionPeel(
    "C individuals changing jobs.\n\nFrictional unemployment happens when people are temporarily unemployed while transitioning between jobs.",
  );
  assert.ok(peeled);
  assert.deepEqual(peeled?.option, { label: "C", text: "individuals changing jobs" });
  assert.match(peeled?.remainingExplanation ?? "", /Frictional unemployment/i);
});

test("stem-embedded options peel for History-style Q4", () => {
  const peeled = proposeStemOptionSplit(
    "All the following are shortcomings of archaeology except that it A. is prone to distortion. B. gives limited account. C. is expensive. D. is scientific.",
  );
  assert.ok(peeled);
  assert.match(peeled?.questionText ?? "", /shortcomings of archaeology/i);
  assert.equal(peeled?.options.length, 4);
  assert.deepEqual(
    peeled?.options.map((option) => option.label),
    ["A", "B", "C", "D"],
  );
});

test("resolvedOptionStructureWarnings clears Q41-style errors when C is restored", () => {
  const cleared = resolvedOptionStructureWarnings({
    options: [
      { label: "A", text: "physical disability." },
      { label: "B", text: "economic depression." },
      { label: "C", text: "individuals changing jobs." },
      { label: "D", text: "change in taste and fashion." },
    ],
    correctOptionLabel: "C",
    expectedOptionCount: 4,
    warningCodes: [
      "too_few_options",
      "unexpected_option_count",
      "option_labels_irregular",
      "explicit_answer_not_an_option",
      "manual_numbering",
    ],
  });
  assert.deepEqual(cleared.sort(), [
    "explicit_answer_not_an_option",
    "option_labels_irregular",
    "too_few_options",
    "unexpected_option_count",
  ]);
});

test("removing C restores irregular / unexpected structure acknowledgements", () => {
  const warningCodes = [
    "unexpected_option_count",
    "option_labels_irregular",
    "explicit_answer_not_an_option",
    "manual_numbering",
  ];
  const withC = mergeOptionStructureAcknowledgements(
    ["manual_numbering", "unexpected_option_count", "option_labels_irregular", "explicit_answer_not_an_option"],
    {
      options: [
        { label: "A", text: "physical disability." },
        { label: "B", text: "economic depression." },
        { label: "C", text: "individuals changing jobs." },
        { label: "D", text: "change in taste and fashion." },
      ],
      correctOptionLabel: "C",
      warningCodes,
    },
  );
  assert.ok(withC.includes("unexpected_option_count"));
  assert.ok(withC.includes("option_labels_irregular"));
  assert.ok(withC.includes("explicit_answer_not_an_option"));
  assert.ok(withC.includes("manual_numbering"));

  const withoutC = mergeOptionStructureAcknowledgements(withC, {
    options: [
      { label: "A", text: "physical disability." },
      { label: "B", text: "economic depression." },
      { label: "D", text: "change in taste and fashion." },
    ],
    correctOptionLabel: null,
    warningCodes,
  });
  assert.deepEqual(withoutC.sort(), ["manual_numbering"]);
});
