import assert from "node:assert/strict";
import test from "node:test";

import {
  buildPaperWorkspaceReturn,
  emptyExamPaperDraft,
  examPaperFilterQuery,
  examPaperPayload,
  memberNeedsAttention,
  nextPaperQueueQuestionId,
  paperDisplayName,
  paperTypeChoices,
  parseExamPaperFilters,
  parseExamPaperMemberFilter,
  sanitizePaperQueue,
  sanitizePaperReturnPath,
  theoryActionableReasons,
  validateExamPaper,
} from "./exam-paper-rules.ts";

const SUBJECT = "21000000-0000-4000-8000-000000000010";
const PAPER = "21000000-0000-4000-8000-000000000020";
const Q1 = "21000000-0000-4000-8000-000000000031";
const Q2 = "21000000-0000-4000-8000-000000000032";
const Q3 = "21000000-0000-4000-8000-000000000033";

test("exam paper drafts only require a subject to be saved", () => {
  const draft = emptyExamPaperDraft(SUBJECT);
  assert.equal(draft.examBody, "WAEC");
  assert.equal(draft.examination, "WASSCE");
  assert.equal(draft.durationMinutes, "");
  assert.equal(draft.paperNumber, "");
  assert.deepEqual(validateExamPaper(draft), { ok: true });
  const missing = validateExamPaper(emptyExamPaperDraft());
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.errors.subjectId, "subjectRequired");
});

test("ordinary paper saves keep a stored title and carry the expected count", () => {
  const payload = examPaperPayload({
    ...emptyExamPaperDraft(SUBJECT),
    title: "Stored title",
    expectedQuestionCount: "50",
    year: "2022",
    paperType: "objective",
  });
  assert.equal("title" in payload, false);
  assert.equal(payload.expected_question_count, "50");
  // An editor who clears the field means "no known total", not "match what was uploaded".
  assert.equal(examPaperPayload({ ...emptyExamPaperDraft(SUBJECT), expectedQuestionCount: "" }).expected_question_count, null);
  assert.equal(payload.exam_body, "WAEC");
  assert.equal(payload.year, "2022");
  assert.deepEqual(paperTypeChoices(""), ["objective", "theory", "mixed"]);
  assert.deepEqual(paperTypeChoices("practical"), ["objective", "theory", "mixed", "practical"]);
});

test("exam paper form validation bounds publication metadata", () => {
  const draft = {
    ...emptyExamPaperDraft(SUBJECT),
    year: "1989",
    countryCode: "GHA",
    durationMinutes: "0",
    expectedQuestionCount: "501",
  };
  const result = validateExamPaper(draft);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.errors.year, "yearInvalid");
    assert.equal(result.errors.countryCode, "countryInvalid");
    assert.equal(result.errors.durationMinutes, "durationInvalid");
    assert.equal(result.errors.expectedQuestionCount, "expectedCountInvalid");
  }
});

test("exam paper filters are constrained and round-trip to a query", () => {
  const filters = parseExamPaperFilters({
    q: "  WASSCE   social ",
    subject: SUBJECT,
    status: "published",
    type: "objective",
  });
  assert.deepEqual(filters, {
    q: "WASSCE social",
    subjectId: SUBJECT,
    status: "published",
    type: "objective",
    view: "active",
  });
  assert.equal(examPaperFilterQuery(filters).toString(), `q=WASSCE+social&subject=${SUBJECT}&status=published&type=objective`);
  assert.deepEqual(parseExamPaperFilters({ subject: "bad", status: "withdrawn", type: "essay" }), {
    q: "",
    subjectId: "",
    status: "",
    type: "",
    view: "active",
  });
  assert.deepEqual(parseExamPaperFilters({ view: "archived" }), {
    q: "",
    subjectId: "",
    status: "archived",
    type: "",
    view: "archived",
  });
  assert.equal(examPaperFilterQuery(parseExamPaperFilters({ view: "archived" })), "view=archived");
});

test("theory publication setup is separate from a question that still needs review", () => {
  assert.deepEqual(theoryActionableReasons(["missing_model_answer", "missing_marking_points", "answer_unconfirmed"]), []);
  assert.deepEqual(theoryActionableReasons(["missing_model_answer", "unresolved_warnings"]), ["unresolved_warnings"]);
});

test("selection rules stay structured and reject impossible counts", () => {
  const ids = ["21000000-0000-4000-8000-000000000011", "21000000-0000-4000-8000-000000000012"];
  const invalid = validateExamPaper({
    ...emptyExamPaperDraft(SUBJECT),
    questionSelectionRule: "answer_any",
    selectionCount: "0",
    paperQuestionIds: ids,
  });
  assert.equal(invalid.ok, false);
  if (!invalid.ok) assert.equal(invalid.errors.questionSelectionRule, "selectionRuleInvalid");
  const payload = examPaperPayload({
    ...emptyExamPaperDraft(SUBJECT),
    questionSelectionRule: "answer_any",
    selectionCount: "1",
    paperQuestionIds: ids,
  });
  assert.equal(payload.question_selection_rule, "answer_any");
  assert.deepEqual(payload.question_selection_config, { count: 1 });
  const required = examPaperPayload({
    ...emptyExamPaperDraft(SUBJECT),
    questionSelectionRule: "required_plus_any",
    selectionAdditional: "1",
    requiredQuestionIds: [ids[0]],
    paperQuestionIds: ids,
  });
  assert.deepEqual(required.question_selection_config, { requiredQuestionIds: [ids[0]], additionalCount: 1 });
});

test("paper workspace filters and return paths are constrained", () => {
  assert.equal(parseExamPaperMemberFilter("theory"), "theory");
  assert.equal(parseExamPaperMemberFilter(undefined, true), "attention");
  assert.equal(parseExamPaperMemberFilter("bogus"), "all");
  const path = buildPaperWorkspaceReturn(PAPER, { memberFilter: "attention" });
  assert.equal(path, `/admin/exam-papers/${PAPER}?tab=questions&memberFilter=attention`);
  assert.equal(sanitizePaperReturnPath("https://evil.example/steal"), "");
  assert.equal(sanitizePaperReturnPath("/admin/other/123"), "");
  assert.equal(sanitizePaperReturnPath(`//evil/${PAPER}`), "");
  assert.equal(
    sanitizePaperReturnPath(`/admin/exam-papers/${PAPER}?tab=questions&memberFilter=attention&from=status%3Ddraft`),
    `/admin/exam-papers/${PAPER}?tab=questions&memberFilter=attention&from=status%3Ddraft`,
  );
  assert.equal(sanitizePaperReturnPath(`/admin/exam-papers/${PAPER}?show=problems`), `/admin/exam-papers/${PAPER}?tab=questions&memberFilter=attention`);
  assert.equal(memberNeedsAttention({ questionType: "theory", hasModelAnswer: false, hasMarkingGuide: true }), true);
  assert.equal(
    memberNeedsAttention({ questionType: "theory", hasModelAnswer: true, hasMarkingGuide: true, rubricReady: false }),
    true,
  );
  assert.equal(
    memberNeedsAttention({ questionType: "theory", hasModelAnswer: true, hasMarkingGuide: true, rubricReady: true }),
    false,
  );
  assert.equal(memberNeedsAttention({ questionType: "objective" }, { questionId: Q1, displayOrder: 1, sourceNumber: 1, reasons: ["missing_explanation"] }), true);
  const queue = sanitizePaperQueue(`${Q1},bad,${Q2}, ${Q3}`);
  assert.equal(queue, `${Q1},${Q2},${Q3}`);
  assert.equal(nextPaperQueueQuestionId(queue, Q1), Q2);
  assert.equal(nextPaperQueueQuestionId(queue, Q3), null);
});

test("paper display names use subject, year and paper type", () => {
  assert.equal(
    paperDisplayName({ subjectName: "Social Studies", year: 2022, typeLabel: "Objective" }),
    "Social Studies · 2022 · Objective",
  );
  assert.equal(paperDisplayName({ subjectName: "Social Studies" }), "Social Studies");
  assert.equal(paperDisplayName({}), "Untitled paper");
});
