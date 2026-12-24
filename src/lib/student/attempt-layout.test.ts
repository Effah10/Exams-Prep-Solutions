import assert from "node:assert/strict";
import test from "node:test";

import { englishPaper1Structure, englishPaper2Structure } from "../content/exam-structure.ts";
import { countWords, parseAttemptLayout, questionLayout, questionTextForLayout } from "./attempt-layout.ts";

test("layout without structure or passages is treated as absent", () => {
  assert.equal(parseAttemptLayout(null), null);
  assert.equal(parseAttemptLayout({ structure: null, passages: [], questions: [] }), null);
});

test("objective questions find their frozen section and shared passage", () => {
  const layout = parseAttemptLayout({
    structure: englishPaper1Structure(),
    passages: [{ id: "p1", kind: "comprehension", title: null, body: "The market opened early." }],
    questions: [
      { attemptQuestionId: "a", passageId: "p1" },
      { attemptQuestionId: "b", passageId: "p1" },
      { attemptQuestionId: "c", passageId: null },
    ],
  });
  const first = questionLayout(layout, "a", 1);
  assert.equal(first.passage?.body, "The market opened early.");
  assert.equal(first.passageContinues, false);
  assert.equal(first.position?.firstInPart, true);
  const second = questionLayout(layout, "b", 2, "a");
  assert.equal(second.passageContinues, true);
  const literature = questionLayout(layout, "c", 51, "b");
  assert.equal(literature.passage, null);
  assert.equal(literature.position?.firstInPart, true);
  assert.notEqual(literature.position?.part.key, first.position?.part.key);
});

test("the passage shown beside a question is removed from its text only for display", () => {
  const body = "The market opened early. Traders arrived before dawn with baskets of yam.";
  const layout = parseAttemptLayout({
    structure: null,
    passages: [{ id: "p1", kind: "passage", title: null, body }],
    questions: [{ attemptQuestionId: "a", passageId: "p1" }, { attemptQuestionId: "b", passageId: null }],
  });
  const text = `Read the passage.\n\n${body}\n\nWhen did the traders arrive?`;
  assert.equal(questionTextForLayout(text, questionLayout(layout, "a", 1)), "Read the passage.\n\nWhen did the traders arrive?");
  assert.equal(questionTextForLayout(text, questionLayout(layout, "b", 2)), text);
  assert.equal(questionTextForLayout(body, questionLayout(layout, "a", 1)), body);
});

test("imported part and section headings are hidden only where the structure heading replaces them", () => {
  const layout = parseAttemptLayout({
    structure: englishPaper1Structure(),
    passages: [],
    questions: [{ attemptQuestionId: "a", passageId: null }],
  });
  const text = "**PART B: LITERATURE OBJECTIVE (PRACTICE SET)**\n\n**SECTION I: Prose**\n\nIn Treasure Island, why is the inn important?";
  assert.equal(questionTextForLayout(text, questionLayout(layout, "a", 51)), "In Treasure Island, why is the inn important?");
  assert.equal(questionTextForLayout(text, questionLayout(null, "a", 51)), text);
  assert.equal(questionTextForLayout("**PART B**", questionLayout(layout, "a", 51)), "**PART B**");
  const emphasis = "**Partly true**\n\nExplain.";
  assert.equal(questionTextForLayout(emphasis, questionLayout(layout, "a", 51)), emphasis);
});

test("follow-on questions use the follow-on structure", () => {
  const layout = parseAttemptLayout({
    structure: englishPaper1Structure(),
    followOnStructure: englishPaper2Structure(),
    passages: [],
    questions: [{ attemptQuestionId: "t", passageId: null, followOn: true }],
  });
  const essay = questionLayout(layout, "t", 1);
  assert.equal(essay.position?.section.kind, "essay");
});

test("word count ignores surrounding and repeated whitespace", () => {
  assert.equal(countWords(""), 0);
  assert.equal(countWords("   "), 0);
  assert.equal(countWords(" Dear  Sir,\n\nI write to complain. "), 6);
});
