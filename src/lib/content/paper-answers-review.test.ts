import assert from "node:assert/strict";
import test from "node:test";

import { capPointsToMaximum, extractPrintedMarks, resolveMarksSource } from "./paper-answers-review.ts";

test("extractPrintedMarks reads a printed marks figure from the stem", () => {
  assert.equal(extractPrintedMarks("Explain three causes. [8 marks]"), 8);
  assert.equal(extractPrintedMarks("No marks stated"), null);
});

test("resolveMarksSource prefers printed then extracted then ai then manual", () => {
  assert.equal(resolveMarksSource({ paperMarks: 5, printedMarks: 8, points: [], staffEditedPoints: false }), "printed");
  assert.equal(resolveMarksSource({ paperMarks: 5, printedMarks: null, points: [], staffEditedPoints: false }), "extracted");
  assert.equal(
    resolveMarksSource({ paperMarks: null, printedMarks: null, points: [{ text: "Point", marks: 2 }], staffEditedPoints: false }),
    "ai",
  );
  assert.equal(resolveMarksSource({ paperMarks: 5, printedMarks: 8, points: [], staffEditedPoints: true }), "manual");
});

test("capPointsToMaximum scales points to the question maximum", () => {
  const capped = capPointsToMaximum(
    [
      { text: "A", marks: 4 },
      { text: "B", marks: 4 },
      { text: "C", marks: 4 },
    ],
    6,
  );
  assert.equal(capped.reduce((sum, point) => sum + point.marks, 0), 6);
});
