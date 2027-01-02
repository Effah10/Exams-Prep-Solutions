import assert from "node:assert/strict";
import { test } from "node:test";

import { marksForEachQuestion, printedMarks, withPrintedMarks } from "./printed-marks.ts";

type Leaf = { prompt: string; marks: number | null; parts: Leaf[] };
const part = (prompt: string, parts: Leaf[] = []): Leaf => ({ ...leaf(prompt), parts });
function leaf(prompt: string): Leaf {
  return { prompt, marks: null, parts: [] };
}

test("common printed forms are read and ordinary numbers are not", () => {
  for (const [text, marks] of [
    ["Define density. [3 marks]", 3], ["Define density. (2 mks)", 2], ["State two uses – 4 marks", 4], ["Explain **[1½ marks]**", 1.5],
    ["Explain.\n(10 marks)", 10], ["The pupils scored 20 marks in the test", null], ["Give 3 reasons", null], ["Name it [3]", null],
    ["First [2 marks]\nSecond [3 marks]", null], ["Built in (1957)", null],
  ] as const) assert.equal(printedMarks(text), marks, text);
});

test("an instruction for each question is read, but equal marks alone say no amount", () => {
  assert.equal(marksForEachQuestion(["Answer four questions. Each question carries 15 marks."]), 15);
  assert.equal(marksForEachQuestion(["All questions carry 20 marks each."]), 20);
  assert.equal(marksForEachQuestion(["All questions carry equal marks."]), null);
  assert.equal(marksForEachQuestion(["Each question carries 10 marks.", "Each question carries 20 marks."]), null);
});

test("nested parts give the question total, and a printed total wins", () => {
  const parts = [part("(a) State:", [leaf("mass [2 marks]"), leaf("weight [3 marks]")]), part("(b) Explain. [5 marks]")];
  const question = { prompt: "Study the table.", sourceLabel: "1", totalMarks: null, parts };
  const read = withPrintedMarks(question, 25);
  assert.equal(read.totalMarks, 10);
  assert.deepEqual(read.parts[0].parts.map((item) => item.marks), [2, 3]);
  // The conflict stays visible for review instead of being corrected silently.
  assert.equal(withPrintedMarks({ ...question, prompt: "Study the table. [Total: 12 marks]" }, null).totalMarks, 12);
  assert.equal(withPrintedMarks({ prompt: "Question 2 (20 marks)\nWrite a letter.", sourceLabel: "2", parts: [] }, null).totalMarks, 20);
});

test("bracketed numbers count only when the paper uses them consistently", () => {
  const question = (prompts: string[]) => ({ prompt: "Answer.", sourceLabel: null, parts: prompts.map((prompt) => part(prompt)) });
  assert.equal(withPrintedMarks(question(["One [2]", "Two [4]"]), null).totalMarks, 6);
  assert.equal(withPrintedMarks(question(["One [2]", "Two", "Three"]), null).totalMarks, null);
});

test("missing marks stay unknown unless the instruction gives them", () => {
  const question = { prompt: "Write an essay.", sourceLabel: "1", parts: [] };
  assert.equal(withPrintedMarks(question, null).totalMarks, null);
  assert.equal(withPrintedMarks(question, 50).totalMarks, 50);
});
