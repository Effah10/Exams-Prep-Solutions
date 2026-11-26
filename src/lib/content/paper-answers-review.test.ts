import assert from "node:assert/strict";
import test from "node:test";

import {
  capPointsToMaximum,
  extractPrintedMarks,
  isBlankDefaultPoint,
  meaningfulPoints,
  resolveMarksSource,
  suggestMarkingPointsFromAnswer,
  suggestionBlocksToText,
  totalMarks,
} from "./paper-answers-review.ts";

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

test("blank default mark row does not count as a suggestion", () => {
  assert.equal(isBlankDefaultPoint({ text: "", marks: 1 }), true);
  assert.deepEqual(meaningfulPoints([{ text: "", marks: 1 }, { text: "Define PPC", marks: 2 }]), [{ text: "Define PPC", marks: 2 }]);
  assert.equal(totalMarks([{ text: "", marks: 1 }]), 0);
});

test("suggestionBlocksToText joins imported suggestion blocks", () => {
  assert.equal(
    suggestionBlocksToText({ blocks: [{ text: "Define the curve." }, { text: "Show opportunity cost." }] }),
    "Define the curve.\nShow opportunity cost.",
  );
  assert.equal(suggestionBlocksToText({ blocks: [{ text: "  " }] }), "");
});

test("suggestMarkingPointsFromAnswer splits an answer into points", () => {
  const points = suggestMarkingPointsFromAnswer("First point about demand.\nSecond point about supply.", 4);
  assert.equal(points.length, 2);
  assert.equal(totalMarks(points), 4);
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
