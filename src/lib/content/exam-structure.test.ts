import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import {
  detectDeclaredProvenance,
  detectEnglishComponent,
  englishComponentRange,
  englishPaper1Structure,
  englishPaper2Structure,
  examStructureIssues,
  mathsPaper1Structure,
  mathsPaper2Structure,
  parseExamStructure,
  structureComponents,
  structurePosition,
  structureQuestionTotal,
} from "./exam-structure.ts";
import { findSharedPassages, stripSharedPassage } from "./shared-passages.ts";
import { extractPaperDocx } from "../import/docx/index.ts";

const FIXTURES = "C:/Users/Effah/Downloads/EXAMS PREP QUESTIONS/";
const ENGLISH_A = `${FIXTURES}ENGLISH LANGUAGE/OBJ/English Language 2026 May June Objective.docx`;
const ENGLISH_B = `${FIXTURES}ENGLISH LANGUAGE/PART B/English Language 2026 May June Part B Literature Objective.docx`;

test("every built-in profile is valid and survives a JSON round trip", () => {
  for (const structure of [englishPaper1Structure(), englishPaper2Structure(), mathsPaper1Structure(), mathsPaper2Structure()]) {
    assert.deepEqual(examStructureIssues(structure), [], structure.profile);
    const parsed = parseExamStructure(JSON.parse(JSON.stringify(structure)));
    assert.ok(parsed);
    assert.deepEqual(examStructureIssues(parsed), []);
  }
});

test("fractional or unsafe numbers are rejected rather than rounded", () => {
  const base = JSON.parse(JSON.stringify(mathsPaper1Structure()));
  const withSection = (patch: Record<string, unknown>) => {
    const copy = JSON.parse(JSON.stringify(base));
    Object.assign(copy.parts[0].sections[0], patch);
    return copy;
  };
  assert.equal(parseExamStructure(withSection({ from: 1.5 })), null);
  assert.equal(parseExamStructure(withSection({ to: 1e300 })), null);
  assert.equal(parseExamStructure(withSection({ rule: { mode: "choose", pick: 2.5 } })), null);
  assert.equal(parseExamStructure({ ...base, totalQuestions: 49.5 })?.totalQuestions, undefined);
  assert.ok(parseExamStructure(base));
});

test("English Paper 1 has Part A in five sections and Literature numbered 51 to 80", () => {
  const structure = englishPaper1Structure();
  assert.equal(structureQuestionTotal(structure), 80);
  assert.deepEqual(
    structure.parts[0].sections.map((section) => [section.title, section.from, section.to]),
    [
      ["Antonyms", 1, 10],
      ["Sentence completion", 11, 20],
      ["Synonyms", 21, 30],
      ["Interpretation", 31, 40],
      ["Passage completion", 41, 50],
    ],
  );
  assert.deepEqual(englishComponentRange("p1_part_b", structure), [51, 80]);
  assert.deepEqual(englishComponentRange("p1_complete", structure), [1, 80]);
  assert.equal(structurePosition(structure, 51)?.firstInPart, true);
  assert.equal(structurePosition(structure, 41)?.section.title, "Passage completion");
  assert.equal(structurePosition(structure, 81), null);
});

test("English Paper 2 and Mathematics Paper 2 express their optional sections as configurable rules", () => {
  const english = englishPaper2Structure();
  assert.deepEqual(
    structureComponents(english).map((item) => [item.key, item.from, item.to, item.kind]),
    [
      ["p2_section_a", 1, 5, "essay"],
      ["p2_section_b", 6, 6, "comprehension"],
      ["p2_section_c", 7, 7, "summary"],
    ],
  );
  assert.deepEqual(english.parts[0].sections[0].rule, { mode: "choose", pick: 1 });
  const maths = mathsPaper2Structure({ sectionA: 6, sectionB: 7, sectionBPick: 4 });
  assert.deepEqual(maths.parts[0].sections[1], { ...maths.parts[0].sections[1], from: 7, to: 13, rule: { mode: "choose", pick: 4 } });
  assert.deepEqual(examStructureIssues(maths), []);
});

test("structure validation reports overlapping ranges, impossible picks and unknown publication components", () => {
  const broken = englishPaper2Structure();
  broken.parts[0].sections[1].from = 5;
  broken.parts[0].sections[0].rule = { mode: "choose", pick: 9 };
  broken.publication = { scope: "component", components: ["nope"] };
  assert.deepEqual(examStructureIssues(broken), [
    "structure_publication_invalid",
    "structure_range_overlap",
    "structure_rule_invalid",
  ]);
});

test("component headings are detected and a document with several headings is a complete paper", () => {
  assert.equal(detectEnglishComponent("PART B: LITERATURE OBJECTIVE (PRACTICE SET)\n51. ...").component, "p1_part_b");
  assert.equal(detectEnglishComponent("SECTION B\nCOMPREHENSION\n").component, null);
  assert.equal(detectEnglishComponent("SECTION B: COMPREHENSION\nRead the passage").component, "p2_section_b");
  assert.equal(
    detectEnglishComponent("SECTION A: ESSAY WRITING\n...\nSECTION B: COMPREHENSION\n...\nSECTION C: SUMMARY").component,
    "p2_complete",
  );
  assert.equal(detectEnglishComponent("1. Choose the word").confident, false);
  assert.equal(detectDeclaredProvenance("ENGLISH LANGUAGE 2026\nOBJECTIVE (PRACTICE ADAPTATION)"), "practice_adaptation");
  assert.equal(detectDeclaredProvenance("PART B: LITERATURE OBJECTIVE (PRACTICE SET)"), "practice_adaptation");
  assert.equal(detectDeclaredProvenance("WAEC May/June 2019 Paper 1"), null);
});

test("an identical passage repeated across consecutive questions is found once and stripped exactly", () => {
  const passage =
    "The harmattan arrived early that year. Dust settled on every window ledge in the village. " +
    "Farmers covered their seed yams with dry grass. Children walked to school with their faces wrapped against the wind.";
  const questions = [1, 2, 3].map((n) => ({
    id: `q${n}`,
    sourceNumber: n,
    text: `Choose the most suitable word for gap [${n}] in the passage: ${passage}`,
  }));
  questions.push({ id: "q4", sourceNumber: 4, text: `Which word best describes the harmattan? ${passage.replace("early", "late")}` });
  const found = findSharedPassages(questions);
  assert.equal(found.length, 1);
  assert.equal(found[0].body, passage);
  assert.deepEqual(found[0].questionIds, ["q1", "q2", "q3"]);
  assert.equal(found[0].items[0].newText, "Choose the most suitable word for gap [1] in the passage.");
  assert.equal(stripSharedPassage(`Intro\n\n\n\n${passage}\n\nQuestion:`, passage), "Intro\n\nQuestion.");
});

test("similar but different passages are never merged", () => {
  const a = "The river rose quickly after the storm. Fishermen pulled their canoes onto the bank. The market closed early that day because of the floods.";
  const b = "The river rose slowly after the storm. Fishermen pulled their canoes onto the bank. The market closed early that day because of the rain.";
  assert.deepEqual(findSharedPassages([
    { id: "a", sourceNumber: 1, text: `Question one. ${a}` },
    { id: "b", sourceNumber: 2, text: `Question two. ${b}` },
  ]), []);
});

test("English fixture: Part A and Part B assemble into 80 questions and Q41 to Q50 share one passage", (t) => {
  if (!fs.existsSync(ENGLISH_A) || !fs.existsSync(ENGLISH_B)) return t.skip("fixtures not on this machine");
  const read = (file: string) => {
    const out = extractPaperDocx(new Uint8Array(fs.readFileSync(file)));
    assert.equal(out.status, "ok");
    if (out.status !== "ok") throw new Error("extract failed");
    const section = out.result.sections.find((item) => item.kind === "objective");
    if (!section || section.kind !== "objective") throw new Error("no objective section");
    return section.extraction.questions;
  };
  const partA = read(ENGLISH_A);
  const partB = read(ENGLISH_B);
  assert.equal(partA.length, 50);
  assert.equal(partB.length, 30);
  const numbers = [...partA, ...partB].map((question) => question.sourceNumber);
  assert.equal(new Set(numbers).size, 80);
  assert.deepEqual([Math.min(...(numbers as number[])), Math.max(...(numbers as number[]))], [1, 80]);
  const structure = englishPaper1Structure();
  assert.ok(partB.every((question) => structurePosition(structure, question.sourceNumber)?.part.key === "B"));

  const passages = findSharedPassages(
    [...partA, ...partB].map((question) => ({
      id: String(question.sourceNumber),
      sourceNumber: question.sourceNumber,
      text: question.questionText,
    })),
  );
  assert.equal(passages.length, 1);
  assert.deepEqual(passages[0].sourceNumbers, [41, 42, 43, 44, 45, 46, 47, 48, 49, 50]);
  assert.match(passages[0].body, /^During the agriculture club/);
  assert.match(passages[0].body, /hand \[50\]\.$/);
  assert.equal(passages[0].items[0].newText, "Choose the most suitable word for gap [41] in the passage.");
  assert.equal(detectEnglishComponent(partB[0].questionText).component, "p1_part_b");
});
