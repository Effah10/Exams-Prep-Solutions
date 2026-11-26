import assert from "node:assert/strict";
import { test } from "node:test";

import { parseTheoryAssessmentResult, parsePastPaperSession } from "../student/past-papers/parse.ts";
import {
  assessmentTotals,
  mapTheoryMarkingError,
  parseIssues,
  parseMarkInput,
  parseTheoryAssessment,
  parseTheoryMarkingFilters,
  parseTheoryQueue,
  questionAwarded,
  questionReviewed,
  theoryMarkingQuery,
  type MarkScheme,
} from "./theory-marking.ts";

const ID = "47000000-0000-4000-8000-000000000010";

test("queue filters accept only known values and keep canonical links", () => {
  const filters = parseTheoryMarkingFilters({ subject: ID, paper: "not-a-uuid", status: "in_progress", page: "3" });
  assert.deepEqual(filters, { subject: ID, paper: "", status: "in_progress", page: 3 });
  assert.equal(parseTheoryMarkingFilters({ status: "draft" }).status, "");
  assert.equal(theoryMarkingQuery(filters), `?subject=${ID}&status=in_progress&page=3`);
  assert.equal(theoryMarkingQuery({ subject: "", paper: "", status: "", page: 1 }), "");
});

test("queue parsing keeps statuses and counts", () => {
  const queue = parseTheoryQueue({
    total: 41, limit: 20, counts: { awaiting: 2, inProgress: 1, marked: 3 },
    items: [{ attemptId: ID, studentName: "Ama", markingStatus: "in_progress", selected: 5, answered: 4, unanswered: 1, attemptStatus: "auto_submitted" }],
  }, 1);
  assert.equal(queue?.pageCount, 3);
  assert.equal(queue?.counts.in_progress, 1);
  assert.equal(queue?.items[0]?.markingStatus, "in_progress");
  assert.equal(queue?.items[0]?.autoSubmitted, true);
  assert.equal(parseTheoryQueue({ items: [{ attemptId: ID, markingStatus: "weird" }] }, 1)?.items[0]?.markingStatus, "awaiting");
});

test("mark input is never negative, never above the maximum and allows two decimals", () => {
  assert.deepEqual(parseMarkInput("", 10), { ok: true, value: null });
  assert.deepEqual(parseMarkInput("7.5", 10), { ok: true, value: 7.5 });
  assert.deepEqual(parseMarkInput("7,25", 10), { ok: true, value: 7.25 });
  assert.deepEqual(parseMarkInput("10", 10), { ok: true, value: 10 });
  assert.deepEqual(parseMarkInput("10.5", 10), { ok: false, error: "above" });
  assert.deepEqual(parseMarkInput("-1", 10), { ok: false, error: "negative" });
  assert.deepEqual(parseMarkInput("1.234", 10), { ok: false, error: "invalid" });
  assert.deepEqual(parseMarkInput("abc", 10), { ok: false, error: "invalid" });
});

test("review state and totals follow the frozen scheme", () => {
  const parts: MarkScheme = { mode: "parts", maximum: 10, questionMaximum: 10, targets: [{ key: "a", label: "a", maximum: 4 }, { key: "b", label: "b", maximum: 6 }] };
  const whole: MarkScheme = { mode: "whole", maximum: 10, questionMaximum: 10, targets: [{ key: "", label: null, maximum: 10 }] };
  const missing: MarkScheme = { mode: "unconfigured", maximum: null, questionMaximum: null, targets: [] };
  assert.equal(questionReviewed(parts, { a: 3 }), false);
  assert.equal(questionReviewed(parts, { a: 3, b: 0 }), true);
  assert.equal(questionReviewed(missing, {}), false);
  assert.equal(questionAwarded(parts, { a: 3, b: 2.5 }), 5.5);
  const totals = assessmentTotals(
    [{ attemptQuestionId: "q1", scheme: whole }, { attemptQuestionId: "q2", scheme: parts }, { attemptQuestionId: "q3", scheme: missing }],
    { q1: { "": 7 }, q2: { a: 3, b: 0 } },
  );
  assert.deepEqual(totals, { awarded: 10, maximum: 20, reviewed: 2, total: 3, blocked: 1, percentage: 50 });
});

test("required_plus_any paper totals prefer the structure maximum over selected schemes", () => {
  // 1 required + any 3 at 10 marks → structure maximum 40 even when only one answer is present.
  const selected = [{
    attemptQuestionId: "sel-0",
    scheme: { mode: "whole" as const, maximum: 10, questionMaximum: 10, targets: [{ key: "", label: null, maximum: 10 }] },
  }];
  const incomplete = assessmentTotals(selected, { "sel-0": { "": 8 } }, 40);
  assert.equal(incomplete.maximum, 40);
  assert.equal(incomplete.awarded, 8);
  assert.equal(incomplete.percentage, 20);

  const four = Array.from({ length: 4 }, (_, index) => ({
    attemptQuestionId: `sel-${index}`,
    scheme: { mode: "whole" as const, maximum: 10, questionMaximum: 10, targets: [{ key: "", label: null, maximum: 10 }] },
  }));
  const complete = assessmentTotals(four, {
    "sel-0": { "": 8 },
    "sel-1": { "": 0 },
    "sel-2": { "": 0 },
    "sel-3": { "": 0 },
  }, 40);
  assert.equal(complete.maximum, 40);
  assert.equal(complete.awarded, 8);
  assert.equal(complete.percentage, 20);
});

test("marking errors map to stable codes and never to retry", () => {
  assert.equal(mapTheoryMarkingError("ASSESSMENT_CONFLICT"), "conflict");
  assert.equal(mapTheoryMarkingError("ASSESSMENT_MARK_ABOVE_MAXIMUM"), "above");
  assert.equal(mapTheoryMarkingError("ASSESSMENT_MARKS_NOT_CONFIGURED"), "not_configured");
  assert.equal(mapTheoryMarkingError("ASSESSMENT_FORBIDDEN"), "forbidden");
  assert.equal(mapTheoryMarkingError("boom"), "unknown");
  assert.deepEqual(parseIssues('[{"code":"not_reviewed","attemptQuestionId":"q2"}]'), [{ code: "not_reviewed", attemptQuestionId: "q2" }]);
  assert.deepEqual(parseIssues("not json"), []);
});

test("assessment detail parses the frozen snapshot and guide", () => {
  const detail = parseTheoryAssessment({
    attemptId: ID,
    attemptStatus: "submitted",
    student: { name: "Ama Mensah" },
    paper: { title: "Paper 2", year: 2019, questionSelectionRule: "answer_any", questionSelectionConfig: { count: 4 } },
    assessment: { status: "in_progress", revision: 3 },
    issues: [{ code: "marks_not_configured", attemptQuestionId: "q3" }],
    questions: [{
      attemptQuestionId: "q1",
      question: { questionText: "Explain.", sourceNumber: 1, nodes: [{ key: "", answerable: true, prompt: "Explain." }] },
      responses: { "": { text: "Answer", revision: 2 } },
      scheme: { mode: "whole", maximum: 10, targets: [{ key: "", maximum: 10 }] },
      marks: { "": 7 },
      comment: "Good",
      guide: [{ pointText: "Equality", marks: 4 }],
    }],
  });
  assert.equal(detail?.studentName, "Ama Mensah");
  assert.equal(detail?.paper.count, 4);
  assert.equal(detail?.assessment.revision, 3);
  assert.equal(detail?.questions[0]?.responses[""], "Answer");
  assert.equal(detail?.questions[0]?.marks[""], 7);
  assert.equal(detail?.questions[0]?.guide[0]?.pointText, "Equality");
  assert.equal(detail?.issues[0]?.code, "marks_not_configured");
});

test("students only receive a result once it is marked", () => {
  assert.deepEqual(parseTheoryAssessmentResult({ status: "awaiting", percentage: 50 }), { status: "awaiting" });
  assert.equal(parseTheoryAssessmentResult({ status: "in_progress", awarded: 5 }), null);
  assert.deepEqual(
    parseTheoryAssessmentResult({ status: "marked", awarded: 42, maximum: 60, percentage: 70, assessedAt: "2026-10-13T10:00:00Z" }),
    {
      status: "marked",
      awarded: 42,
      maximum: 60,
      percentage: 70,
      assessedAt: "2026-10-13T10:00:00Z",
      resultLabel: "practicePaperPercentage",
      weightingMode: "unweighted",
      components: [],
      rawEarned: null,
      rawAttainable: null,
      rawPercentage: null,
    },
  );
  const session = parsePastPaperSession({
    attemptId: ID, subjectId: "s", learningMode: "past_paper", status: "submitted", startedAt: "2026-10-13T09:00:00Z",
    paper: { paperId: "p", paperType: "theory", year: 2019, durationMinutes: 90, questionCount: 1 },
    questions: [{ attemptQuestionId: "q1", question: { nodes: [] }, responses: {}, assessment: { awarded: 7, maximum: 10, marks: { "": 7 }, comment: "Good" } }],
    assessment: { status: "marked", awarded: 7, maximum: 10, percentage: 70 },
  });
  assert.equal(session.delivery, "theory");
  if (session.delivery === "theory") {
    assert.equal(session.assessment?.status, "marked");
    assert.equal(session.questions[0]?.result?.comment, "Good");
  }
});
