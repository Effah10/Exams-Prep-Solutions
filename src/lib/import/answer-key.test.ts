import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import { extractDocx } from "./docx/index.ts";
import { chunkAnswerKeySource, parseAnswerKeyText } from "./answer-key.ts";
import { matchAnswerKeyToQuestions } from "./answer-match.ts";

const FIXTURE =
  "C:/Users/Effah/Downloads/EXAMS PREP QUESTIONS/1993 - 2021 EXPLANATION OF OBJECTIVE ANSWERS.docx";

test("answer key parser keeps SSSCE 1997 Q27 as a conflict", (context) => {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(readFileSync(FIXTURE));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    context.skip("Original external SSSCE answer-key DOCX is unavailable");
    return;
  }
  const extracted = extractDocx(bytes);
  assert.equal(extracted.status, "ok");
  if (extracted.status !== "ok") return;
  const parsed = parseAnswerKeyText(chunkAnswerKeySource(extracted.result.questions.map((q) => q.questionText)));
  const conflict = parsed.conflicts.find((item) => item.key.includes("|1997|") && item.key.endsWith("|27"));
  assert.ok(conflict, "expected SSSCE 1997 Q27 conflict");
  assert.deepEqual(conflict!.labels.sort(), ["A", "B"]);
});

test("answer matching never auto-picks a conflicting letter", () => {
  const parsed = parseAnswerKeyText([
    "B = Conservation\n\nSSSCE 1997 Qu 27",
    "A = Competing and winning\n\nSSSCE 1997 Qu 27",
    "C = Personality\n\nSSSCE 1998 Qu 1",
  ]);
  const summary = matchAnswerKeyToQuestions(parsed, [
    {
      itemId: "q27",
      sourceNumber: 27,
      exam: "SSSCE",
      year: 1997,
      optionLabels: ["A", "B", "C", "D"],
      existingAnswer: null,
    },
    {
      itemId: "q1",
      sourceNumber: 1,
      exam: "SSSCE",
      year: 1998,
      optionLabels: ["A", "B", "C", "D"],
      existingAnswer: null,
    },
  ]);
  assert.equal(summary.conflicts.length, 1);
  assert.equal(summary.conflicts[0].itemId, "q27");
  assert.equal(summary.conflicts[0].answerLabel, null);
  assert.equal(summary.matched.length, 1);
  assert.equal(summary.matched[0].answerLabel, "C");
});

test("numbered prose answer keys preserve formulas, never shift across source gaps, and do not double-count unmatched", () => {
  const parsed = parseAnswerKeyText(
    [
      { questionNumber: 1, text: "Boiling occurs at a fixed temperature. Hence, **A** is the correct answer." },
      { questionNumber: 2, text: "I = P / V\nI=(120W)/(240V)=0.5A\nHence, **B** is the correct answer." },
      { questionNumber: 3, text: "Gap item three. Hence, **C** is the correct answer." },
      { questionNumber: 4, text: "Gap item four. Hence, **D** is the correct answer." },
      { questionNumber: 5, text: "Central nervous system includes brain and spinal cord. Hence, **B** is the correct answer." },
    ],
    { defaults: { year: 2024, session: "June" } },
  );
  assert.equal(parsed.entries.length, 5);
  assert.equal(parsed.unmatched.length, 0);

  const summary = matchAnswerKeyToQuestions(parsed, [
    { itemId: "item-1", sourceNumber: 1, year: 2024, optionLabels: ["A", "B", "C", "D"], existingAnswer: null },
    { itemId: "item-2", sourceNumber: 2, year: 2024, optionLabels: ["A", "B", "C", "D"], existingAnswer: null },
    // Q3 and Q4 missing in the question document; Q5 must match answer 5, never answer 3.
    { itemId: "item-5", sourceNumber: 5, year: 2024, optionLabels: ["A", "B", "C", "D"], existingAnswer: null },
  ]);

  assert.equal(summary.matched.length, 3);
  assert.equal(summary.matched.find((m) => m.itemId === "item-2")?.explanation?.includes("I=(120W)/(240V)=0.5A"), true);
  assert.equal(summary.matched.find((m) => m.itemId === "item-5")?.answerLabel, "B");
  assert.equal(summary.unmatchedQuestions.length, 0);
  assert.deepEqual(
    summary.unmatchedAnswers.map((a) => a.questionNumber),
    [3, 4],
  );
});

test("ambiguous answer prose naming two distinct letters is left unmatched instead of guessed", () => {
  const parsed = parseAnswerKeyText(
    [{ questionNumber: 1, text: "Hence, A is the correct answer. Therefore, B is the correct answer." }],
    { defaults: { year: 2024 } },
  );
  assert.equal(parsed.entries[0]?.answerLabel, null);
  assert.equal(parsed.unmatched.length, 1);
  const summary = matchAnswerKeyToQuestions(parsed, [
    { itemId: "item-1", sourceNumber: 1, year: 2024, optionLabels: ["A", "B", "C", "D"], existingAnswer: null },
  ]);
  assert.equal(summary.matched.length, 0);
  assert.equal(summary.unmatchedAnswers.length, 1);
});
