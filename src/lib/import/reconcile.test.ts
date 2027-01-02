import assert from "node:assert/strict";
import { test } from "node:test";

import { comparableText, compareContent, reconcileImports, reconcileItems, type ReconcileItem, type ReconcileQuestion } from "./reconcile.ts";

const OPTIONS = ["bird attack.", "insect attack.", "mechanical injury.", "high humidity."];
const options = (texts: string[]) => texts.map((text, index) => ({ label: "ABCD"[index], text }));
const item = (id: string, number: number | null, text: string, texts = OPTIONS, correct = "B"): ReconcileItem =>
  ({ itemId: id, kind: "objective", number, text, options: options(texts), correct });
const question = (id: string, number: number | null, text: string, texts = OPTIONS, correct = "B"): ReconcileQuestion =>
  ({ questionId: id, kind: "objective", number, text, options: options(texts), correct });
const PEST = "The major cause of pest harvest loss of stored millet in Ghana is";
const POST = "The major cause of post harvest loss of stored millet in Ghana is";

test("formatting is ignored but numbers and formulas are not", () => {
  assert.equal(comparableText("CO₂  is **acidic**."), comparableText("CO2 is acidic"));
  assert.notEqual(comparableText("−112 °C"), comparableText("112 °C"));
  assert.equal(compareContent(item("i", 1, "Which is neutral?", ["CO₂", "NO₂", "MgO", "CO"]), question("q", 1, "Which is\n\nneutral?", ["CO2", "NO2", "MgO", "CO"])).verdict, "identical");
});

test("a spelling correction is the same question", () => {
  const [match] = reconcileItems([item("i", 14, POST)], [question("q", 14, PEST)]);
  assert.deepEqual([match.verdict, match.questionId, match.differences], ["wording", "q", ["text"]]);
});

test("a changed answer, value or formula needs a person", () => {
  assert.equal(reconcileItems([item("i", 14, POST, OPTIONS, "C")], [question("q", 14, POST)])[0].verdict, "review");
  const formula = reconcileItems([item("i", 38, "Which is a hydrocarbon?", ["C₃H₈", "x", "y", "z"], "A")], [question("q", 38, "Which is a hydrocarbon?", ["C5H8", "x", "y", "z"], "A")])[0];
  assert.equal(formula.verdict, "review");
  assert.ok(formula.differences.includes("values"));
});

test("the same number alone is never a match", () => {
  const [match] = reconcileItems([item("i", 14, "Name the unit of electric current", ["volt", "ampere", "ohm", "watt"])], [question("q", 14, POST)]);
  assert.deepEqual([match.verdict, match.questionId], ["different", null]);
  assert.equal(reconcileItems([item("i", 15, "Name the unit of electric current", ["volt", "ampere", "ohm", "watt"])], [question("q", 14, POST)])[0].verdict, "missing");
});

test("a match under another number, or of another kind, is never automatic", () => {
  assert.equal(reconcileItems([item("i", 3, POST)], [question("q", 14, POST)])[0].verdict, "review");
  assert.equal(reconcileItems([{ ...item("i", 14, POST), kind: "theory" }], [question("q", 14, POST)])[0].questionId, null);
});

test("one question is matched once, and used questions are not offered", () => {
  const matches = reconcileItems([item("a", 14, POST), item("b", 14, POST)], [question("q", 14, POST)]);
  assert.deepEqual(matches.map((match) => match.questionId), ["q", null]);
  assert.equal(reconcileItems([item("a", 14, POST)], [question("q", 14, POST)], ["q"])[0].questionId, null);
});

test("a second upload of the same paper matches the same questions as the first", () => {
  const first = { ...item("i1", 14, PEST), batchId: "upload-1" };
  const found = reconcileImports([first], [question("q14", 14, POST)], [{ batchId: "upload-2", questionId: "q14" }]);
  assert.equal(found[0].questionId, "q14");
  assert.equal(reconcileImports([first], [question("q14", 14, POST)], [{ batchId: "upload-1", questionId: "q14" }])[0].questionId, null);
});
