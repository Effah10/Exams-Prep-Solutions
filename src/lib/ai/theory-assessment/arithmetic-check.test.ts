import assert from "node:assert/strict";
import test from "node:test";

import { wrongSums } from "./arithmetic-check.ts";

const values = (text: string, context?: string) => wrongSums(text, context).map((item) => item.correctValue);

test("plain sums that do not add up are reported with the right value", () => {
  assert.deepEqual(values("40x0.5=20, 26-20 = 5"), [6]);
  assert.deepEqual(values("GH¢26.00 − GH¢20.00 = GH¢5.00"), [6]);
  assert.deepEqual(values("1,200 + 300 = 1,600"), [1500]);
  assert.deepEqual(values("2 + 3 × 4 = 20"), [14]);
  assert.deepEqual(values("5/20 x 100 = 30%"), [25]);
  assert.deepEqual(values("3^2 = 6"), [9]);
});

test("correct, rounded and percentage sums are left alone", () => {
  for (const text of ["40 x 0.50 = 20", "7/3 = 2.33", "6/20 = 30%", "6/20 x 100 = 30%", "22/7 x 7 x 7 = 154 cm", "10 ÷ 4 = 2.5", "7/2 = 3 r 1"]) {
    assert.deepEqual(values(text), [], text);
  }
});

test("algebra, brackets, longer statements, clock times and number bases are not judged", () => {
  for (const text of ["3x - 6 = 2x + 5", "3x + 2 = 11", "2x - 5 = 7", "x - 3 = 5", "3x - 2x = 5 - 6", "2(3 + 4) = 14", "(5 - 2) x 3 = 9", "10 - 4 = 2y", "5 + 3 = 4 + 4", "10:30 - 9:30 = 1", "y = 4 - 1 = 3", "2y + 3 = 9", "a/2 + 3 = 9", "-5 + 3 = -2", "2 1/2 + 1 = 3.5"]) {
    assert.deepEqual(values(text), [], text);
  }
  assert.deepEqual(values("101 + 11 = 1000", "Add 101 and 11 in base two"), []);
  assert.deepEqual(values("7 + 8 = 3 (mod 12)"), []);
});

test("very long answers are checked quickly", () => {
  const started = Date.now();
  for (const text of ["1+".repeat(12_000), "1 ".repeat(12_000), " ".repeat(24_000) + "1", "9".repeat(24_000), "2x3=".repeat(6_000)]) wrongSums(text);
  assert.ok(Date.now() - started < 1000);
});
