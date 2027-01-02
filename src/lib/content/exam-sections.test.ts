import assert from "node:assert/strict";
import { test } from "node:test";

import { parseSelectionConfig } from "../student/past-papers/parse.ts";
import { theoryChoiceGroup, type TheoryPastPaperSession } from "../student/past-papers/types.ts";
import { parseExamStructure, sectionRows, sectionTotals, structureFromRows, type SectionRow } from "./exam-structure.ts";

const row = (label: string, from: number, to: number, pick: number | null = null): SectionRow => ({ key: "", label, instructions: "", from, to, pick, questionMarks: null });
const empty = { rule: null, config: null, members: [], expectedCount: null };

test("sections of any subject survive saving and reopening", () => {
  const rows = [row("Part I", 1, 4, 2), row("Part II", 5, 9), row("Part III", 10, 12, 1)];
  const structure = structureFromRows(rows, null, "theory");
  const stored = parseExamStructure(JSON.parse(JSON.stringify(structure)));
  assert.ok(stored);
  assert.deepEqual(sectionRows({ structure: stored, ...empty }).map(({ label, from, to, pick }) => ({ label, from, to, pick })), rows.map(({ label, from, to, pick }) => ({ label, from, to, pick })));
  assert.equal(structureFromRows([], stored, "theory"), null);
});

test("changing a section keeps its key and drops a printed total that no longer fits", () => {
  const first = structureFromRows([row("Section A", 1, 3)], null, "theory")!;
  first.parts[0].sections[0].marks = 30;
  const [saved] = sectionRows({ structure: first, ...empty });
  assert.equal(structureFromRows([saved], first, "theory")!.parts[0].sections[0].marks, 30);
  const edited = structureFromRows([{ ...saved, to: 4 }], first, "theory")!.parts[0].sections[0];
  assert.equal(edited.key, saved.key);
  assert.equal(edited.marks, undefined);
});

test("totals count the chosen number and name questions outside every section", () => {
  assert.deepEqual(sectionTotals([row("A", 1, 5, 1), row("B", 6, 7)], [1, 2, 3, 4, 5, 6, 7, 8]), { answer: 3, total: 7, outside: [8] });
});

test("a student's choice is limited inside its own section", () => {
  const config = parseSelectionConfig({ additionalCount: 2, requiredQuestionIds: ["q5"], groups: [{ label: "A", pick: 1, questionIds: ["q1", "q2"] }, { label: "B", pick: 1, questionIds: ["q3", "q4"] }, { pick: 0, questionIds: [] }, null] });
  assert.equal(config?.groups?.length, 2);
  const session = {
    paper: { questionSelectionConfig: config },
    questions: ["q1", "q2", "q3", "q4", "q5"].map((questionId) => ({ included: questionId === "q1" || questionId === "q5", question: { questionId } })),
  } as unknown as TheoryPastPaperSession;
  assert.equal(theoryChoiceGroup(session, "q2")?.selected, 1);
  assert.equal(theoryChoiceGroup(session, "q3")?.selected, 0);
  assert.equal(theoryChoiceGroup(session, "q5"), null);
});
