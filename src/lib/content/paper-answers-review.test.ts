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

test("capPointsToMaximum no longer silently rescales — mismatch stays visible", () => {
  const capped = capPointsToMaximum(
    [
      { text: "A", marks: 4 },
      { text: "B", marks: 4 },
      { text: "C", marks: 4 },
    ],
    6,
  );
  assert.equal(capped.reduce((sum, point) => sum + point.marks, 0), 12);
});

test("draftAnswerAndMarks fills a blank theory card from stem parts", async () => {
  const { draftAnswerAndMarks } = await import("./paper-answers-review.ts");
  const draft = draftAnswerAndMarks({
    questionText: "(a) Define subsistence farming.\n(b) State two advantages.",
    importedSuggestion: "",
    existingAnswer: "",
    existingPoints: [],
    maximum: 4,
  });
  assert.ok(draft.modelAnswer.length > 0);
  assert.ok(draft.points.length >= 2);
  assert.equal(draft.answerSource, "ai");
  assert.equal(draft.blockedReason, null);
  assert.ok(!draft.modelAnswer.toLowerCase().startsWith("draft answer based on the question:"));
});

test("draftAnswerAndMarks fills a known Define stem with a real definition, not generic points", async () => {
  const { draftAnswerAndMarks, isPromptDerivedText } = await import("./paper-answers-review.ts");
  const questionText = "Define opportunity cost.";
  const draft = draftAnswerAndMarks({
    questionText,
    importedSuggestion: "",
    existingAnswer: "",
    existingPoints: [],
    maximum: 2,
  });
  assert.match(draft.modelAnswer, /next best alternative forgone/i);
  assert.ok(draft.points.length >= 2);
  assert.equal(draft.answerSource, "local");
  assert.equal(draft.blockedReason, null);
  assert.equal(isPromptDerivedText(questionText, draft.modelAnswer), false);
  for (const point of draft.points) {
    assert.equal(isPromptDerivedText(questionText, point.text), false);
    assert.ok(!/^states the meaning of /i.test(point.text));
    assert.ok(!/^valid point \d+/i.test(point.text));
  }
});

test("draftAnswerAndMarks refuses an unknown Define stem instead of inventing generic points", async () => {
  const { draftAnswerAndMarks } = await import("./paper-answers-review.ts");
  const draft = draftAnswerAndMarks({
    questionText: "Define quasiperiodic lattice entropy.",
    importedSuggestion: "",
    existingAnswer: "",
    existingPoints: [],
    maximum: 2,
  });
  assert.equal(draft.modelAnswer, "");
  assert.equal(draft.points.length, 0);
  assert.equal(draft.blockedReason, "nothing_to_draft");
});

test("recovered figure caption with a working eps-asset is readable", async () => {
  const { extractFigures, detectDiagramFlag, isBareMarkPlaceholder, meaningfulPoints } = await import("./paper-answers-review.ts");
  const text =
    "Study the diagram.\n\n![Recovered figure for paragraph 422](eps-asset:batch/assets/tax-graph.png.png)";
  const figures = extractFigures(text);
  assert.equal(figures.length, 1);
  assert.equal(figures[0]!.unreadable, false);
  assert.equal(detectDiagramFlag(text), "ok");
  assert.equal(isBareMarkPlaceholder({ text: "1", marks: 1 }), true);
  assert.equal(meaningfulPoints([{ text: "1", marks: 1 }]).length, 0);
  assert.equal(meaningfulPoints([{ text: "Defines opportunity cost", marks: 1 }]).length, 1);
});

test("review draft working content preserves draftSource across reload payloads", async () => {
  const { buildSuggestionWorkingContent, suggestionDraftSource, suggestionBlocksToText, suggestionPointsFromContent } =
    await import("./paper-answers-review.ts");
  const working = buildSuggestionWorkingContent(
    "Opportunity cost is the value of the next best alternative forgone when a choice is made.",
    [
      { text: "Defines opportunity cost as the next best alternative forgone", marks: 1 },
      { text: "Links the idea to a choice between alternatives", marks: 1 },
    ],
    "local",
  );
  assert.equal(working.draftSource, "local");
  assert.equal(suggestionDraftSource(working), "local");
  assert.match(suggestionBlocksToText(working), /opportunity cost/i);
  assert.equal(suggestionPointsFromContent(working).length, 2);
  assert.equal(suggestionDraftSource({ blocks: [{ text: "x" }], markingPoints: [] }), null);
});

test("draftAnswerAndMarks prefers imported solutions and never awards prompt copies", async () => {
  const { draftAnswerAndMarks, isPromptDerivedText, isUsableStaffRubric } = await import("./paper-answers-review.ts");
  const question =
    "State any two roles of the International Monetary Fund (IMF). The International Monetary Fund supports exchange stability.";
  assert.equal(isPromptDerivedText(question, "State any two roles of the International Monetary Fund (IMF)."), true);
  const draft = draftAnswerAndMarks({
    questionText: question,
    importedSuggestion: "Provides short-term balance of payments support.\nPromotes exchange-rate stability.",
    existingAnswer: "",
    existingPoints: [],
    maximum: 2,
  });
  assert.match(draft.modelAnswer, /balance of payments/i);
  assert.ok(draft.points.length >= 1);
  assert.equal(
    isUsableStaffRubric(question, "Draft answer based on the question: " + question, [
      { text: question, marks: 1 },
    ]),
    false,
  );
});

test("unreadable diagram is flagged instead of inventing an answer", async () => {
  const { draftAnswerAndMarks, detectDiagramFlag, extractTableText } = await import("./paper-answers-review.ts");
  assert.equal(detectDiagramFlag("Study ![Recovered figure unreadable](eps-asset:x.png)"), "unreadable");
  const draft = draftAnswerAndMarks({
    questionText: "The diagram below. ![Recovered figure unreadable](#)",
    importedSuggestion: "",
    existingAnswer: "",
    existingPoints: [],
    maximum: 8,
  });
  assert.equal(draft.diagramFlag, "unreadable");
  assert.equal(draft.modelAnswer, "");
  assert.equal(draft.blockedReason, "unreadableDiagram");
  const table = extractTableText("| AGE | % |\n| --- | --- |\n| 0-14 | 40 |\n| 15-64 | 55 |");
  assert.ok(table && table.includes("0-14 | 40"));
});
