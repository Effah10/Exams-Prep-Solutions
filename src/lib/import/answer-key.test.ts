import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import { extractDocx } from "./docx/index.ts";
import { chunkAnswerKeySource, parseAnswerKeyText } from "./answer-key.ts";
import { matchAnswerKeyToQuestions } from "./answer-match.ts";

const FIXTURE =
  "C:/Users/Effah/Downloads/EXAMS PREP QUESTIONS/1993 - 2021 EXPLANATION OF OBJECTIVE ANSWERS.docx";

test("answer key parser keeps SSSCE 1997 Q27 as a conflict", () => {
  const bytes = new Uint8Array(readFileSync(FIXTURE));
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
