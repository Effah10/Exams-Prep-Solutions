import assert from "node:assert/strict";
import test from "node:test";

import { isLabelOnlyPrompt, theoryDisplayStem, theoryPartPrompt } from "./theory-display.ts";

test("a part whose prompt only repeats its label shows the label once", () => {
  assert.equal(isLabelOnlyPrompt("a", "(a)"), true);
  assert.equal(isLabelOnlyPrompt("ii", " ii. "), true);
  assert.equal(isLabelOnlyPrompt("α", "(α)"), true);
  assert.equal(isLabelOnlyPrompt("b", ""), true);
  assert.equal(theoryPartPrompt("a", "(a)"), "");
  assert.equal(theoryPartPrompt("a", "Define osmosis."), "Define osmosis.");
  // A real prompt that happens to be a single letter word is still shown.
  assert.equal(isLabelOnlyPrompt("a", "A"), true);
  assert.equal(isLabelOnlyPrompt("a", "b"), false);
});

test("Social Studies 2023 Q6: a body equal to part (c) is not shown twice", () => {
  const parts = [
    { label: "a", prompt: "What is national development?" },
    { label: "b", prompt: "State four features of a developed nation." },
    { label: "c", prompt: "Explain four ways in which the youth can contribute to national development." },
  ];
  assert.deepEqual(
    theoryDisplayStem("Explain four ways in which the youth can contribute to national development.", parts),
    { stem: "", issue: "stem_equals_part" },
  );
});

test("Integrated Science Q1: a raw body followed by the structured parts keeps only the lead-in", () => {
  const parts = [
    { label: "a", prompt: "(a)" },
    { label: "i", prompt: "Define the term photosynthesis." },
    { label: "ii", prompt: "State two conditions necessary for photosynthesis." },
    { label: "b", prompt: "Explain why leaves are broad and flat." },
  ];
  const stem = [
    "Study the diagram below and answer the questions that follow.",
    "![Leaf](eps-asset:question-imports/x/leaf.png)",
    "(a) (i) Define the term photosynthesis.",
    "(ii) State two conditions necessary for photosynthesis.",
    "(b) Explain why leaves are broad and flat.",
  ].join("\n");
  assert.deepEqual(theoryDisplayStem(stem, parts), {
    stem: "Study the diagram below and answer the questions that follow.\n![Leaf](eps-asset:question-imports/x/leaf.png)",
    issue: "stem_contains_parts",
  });
});

test("parent instructions that do not repeat a part are kept unchanged", () => {
  const parts = [{ label: "a", prompt: "Calculate the fuel needed for a journey of 3,400 km." }];
  const stem = "A jet aircraft flies at 850 km/h and uses 5,000 litres of fuel every hour.";
  assert.deepEqual(theoryDisplayStem(stem, parts), { stem, issue: null });
});

test("a paragraph mixing new wording with a repeated prompt is kept and reported, never cut", () => {
  const parts = [{ label: "a", prompt: "State two functions of the kidney." }];
  const stem = "The kidney is an excretory organ found in the abdomen of mammals; state two functions of the kidney.";
  assert.deepEqual(theoryDisplayStem(stem, parts), { stem, issue: "ambiguous_stem" });
});

test("short prompts are never used to strip a stem", () => {
  const parts = [{ label: "a", prompt: "Define." }];
  assert.deepEqual(theoryDisplayStem("Define. Then explain the process.", parts), {
    stem: "Define. Then explain the process.",
    issue: null,
  });
});
