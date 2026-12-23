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
  parseDurationParts,
  parseExamPaperFilters,
  parseExamPaperMemberFilter,
  parseExamPaperSession,
  readExamPaperForm,
  sanitizePaperQueue,
  sanitizePaperReturnPath,
  splitDurationMinutes,
  theoryActionableReasons,
  validateExamPaper,
  withSessionRequirement,
} from "./exam-paper-rules.ts";

const SUBJECT = "21000000-0000-4000-8000-000000000010";
const PAPER = "21000000-0000-4000-8000-000000000020";
const Q1 = "21000000-0000-4000-8000-000000000031";
const Q2 = "21000000-0000-4000-8000-000000000032";
const Q3 = "21000000-0000-4000-8000-000000000033";

test("new exam paper drafts require a subject and an explicit session", () => {
  const draft = emptyExamPaperDraft(SUBJECT);
  assert.equal(draft.examBody, "WAEC");
  assert.equal(draft.examination, "WASSCE");
  assert.equal(draft.durationMinutes, "");
  assert.equal(draft.paperNumber, "");
  assert.equal(draft.session, "");
  const noSession = validateExamPaper(draft);
  assert.equal(noSession.ok, false);
  if (!noSession.ok) assert.equal(noSession.errors.session, "sessionRequired");
  for (const session of ["may_june", "nov_dec", "custom"] as const) {
    assert.deepEqual(validateExamPaper({ ...draft, session }), { ok: true });
  }
  const missing = validateExamPaper(emptyExamPaperDraft());
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.errors.subjectId, "subjectRequired");
});

test("existing legacy papers without a session can still be edited", () => {
  const legacy = { ...emptyExamPaperDraft(SUBJECT), id: PAPER, session: "" as const };
  assert.deepEqual(validateExamPaper(legacy), { ok: true });
  assert.equal(examPaperPayload(legacy).session, null);
});

test("drafts save without year, type, time allowed or expected count", () => {
  const draft = { ...emptyExamPaperDraft(SUBJECT), session: "may_june" as const };
  assert.deepEqual(validateExamPaper(draft), { ok: true });
  assert.deepEqual(validateExamPaper({ ...draft, paperType: "objective", expectedQuestionCount: "" }), { ok: true });
});

test("mixed section timing is required only when separate timing is chosen", () => {
  const base = { ...emptyExamPaperDraft(SUBJECT), session: "nov_dec" as const, paperType: "mixed" as const, durationMinutes: "180" };
  assert.deepEqual(validateExamPaper({ ...base, separateSections: false }), { ok: true });
  const missing = validateExamPaper({ ...base, separateSections: true });
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.errors.sectionADurationMinutes, "sectionDurationInvalid");
  const mismatch = validateExamPaper({ ...base, separateSections: true, sectionADurationMinutes: "60", sectionBDurationMinutes: "60" });
  assert.equal(mismatch.ok, false);
  assert.deepEqual(validateExamPaper({ ...base, separateSections: true, sectionADurationMinutes: "60", sectionBDurationMinutes: "120" }), { ok: true });

  const form = new FormData();
  form.set("subjectId", SUBJECT);
  form.set("paperType", "mixed");
  form.set("sectionTiming", "whole");
  form.set("sectionADurationMinutes", "60");
  const whole = readExamPaperForm(form);
  assert.equal(whole.separateSections, false);
  assert.equal(whole.sectionADurationMinutes, "");
  form.set("sectionTiming", "separate");
  assert.equal(readExamPaperForm(form).separateSections, true);
  assert.equal(readExamPaperForm(form).sectionADurationMinutes, "60");
});

test("unclassified drafts list the session as a publication requirement", () => {
  const state = { ready: true, missingDetails: ["year"] };
  assert.deepEqual(withSessionRequirement(state, null), { ready: false, missingDetails: ["session", "year"] });
  assert.equal(withSessionRequirement(state, "may_june"), state);
  assert.equal(withSessionRequirement({ publishable: true, missingDetails: [] }, null).publishable, false);
});

test("session parsing accepts only the stored values", () => {
  assert.equal(parseExamPaperSession("may_june"), "may_june");
  assert.equal(parseExamPaperSession("nov_dec"), "nov_dec");
  assert.equal(parseExamPaperSession("custom"), "custom");
  assert.equal(parseExamPaperSession("May/June"), null);
  assert.equal(parseExamPaperSession(""), null);
  assert.equal(parseExamPaperSession(null), null);
  const form = new FormData();
  form.set("subjectId", SUBJECT);
  form.set("session", "custom");
  assert.equal(readExamPaperForm(form).session, "custom");
  form.set("session", "summer");
  assert.equal(readExamPaperForm(form).session, "");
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
    year: "2022",
    status: "published",
    type: "objective",
    session: "nov_dec",
    page: "2",
    size: "20",
  });
  assert.deepEqual(filters, {
    q: "WASSCE social",
    subjectId: SUBJECT,
    year: 2022,
    status: "published",
    type: "objective",
    session: "nov_dec",
    view: "active",
    page: 2,
    pageSize: 20,
  });
  const query = examPaperFilterQuery(filters, { includePage: true }).toString();
  assert.match(query, /session=nov_dec/);
  assert.match(query, /size=20/);
  assert.equal(parseExamPaperFilters({ size: "100" }).pageSize, 10);
  assert.equal(parseExamPaperFilters({ size: "all" }).pageSize, 10);
  assert.equal(parseExamPaperFilters({ size: "50" }).pageSize, 50);
  assert.doesNotMatch(examPaperFilterQuery(parseExamPaperFilters({})), /size=/);
  assert.deepEqual(parseExamPaperFilters(Object.fromEntries(new URLSearchParams(query))), filters);
  assert.equal(parseExamPaperFilters({ session: "missing" }).session, "missing");
  assert.deepEqual(parseExamPaperFilters({ subject: "bad", status: "withdrawn", type: "essay", session: "summer" }), {
    q: "",
    subjectId: "",
    year: "",
    status: "",
    type: "",
    session: "",
    view: "active",
    page: 1,
    pageSize: 10,
  });
  assert.deepEqual(parseExamPaperFilters({ view: "archived" }), {
    q: "",
    subjectId: "",
    year: "",
    status: "archived",
    type: "",
    session: "",
    view: "archived",
    page: 1,
    pageSize: 10,
  });
  assert.equal(examPaperFilterQuery(parseExamPaperFilters({ view: "archived" })), "view=archived");
});

test("theory publication setup is separate from a question that still needs review", () => {
  assert.deepEqual(theoryActionableReasons(["missing_model_answer", "missing_marking_points", "answer_unconfirmed"]), []);
  assert.deepEqual(theoryActionableReasons(["missing_model_answer", "unresolved_warnings"]), ["unresolved_warnings"]);
  assert.deepEqual(theoryActionableReasons(["ambiguous_prompt_structure", "missing_model_answer"]), [
    "ambiguous_prompt_structure",
  ]);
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

test("paper display names use subject, year, optional session and paper type", () => {
  assert.equal(
    paperDisplayName({ subjectName: "Social Studies", year: 2022, typeLabel: "Objective" }),
    "Social Studies · 2022 · Objective",
  );
  assert.equal(
    paperDisplayName({
      subjectName: "Integrated Science",
      year: 2020,
      sessionLabel: "Nov/Dec",
      typeLabel: "Objective",
    }),
    "Integrated Science · 2020 · Nov/Dec · Objective",
  );
  assert.equal(
    paperDisplayName({
      subjectName: "Integrated Science",
      year: 2020,
      sessionLabel: "",
      typeLabel: "Objective",
    }),
    "Integrated Science · 2020 · Objective",
  );
  assert.equal(paperDisplayName({ subjectName: "Social Studies" }), "Social Studies");
  assert.equal(paperDisplayName({}), "Untitled paper");
});

test("split duration converts stored minutes to hours and minutes and validates 0-59 minutes", () => {
  assert.deepEqual(splitDurationMinutes(240), { hours: "4", minutes: "0" });
  assert.deepEqual(splitDurationMinutes(90), { hours: "1", minutes: "30" });
  assert.deepEqual(splitDurationMinutes(null), { hours: "", minutes: "" });

  assert.deepEqual(parseDurationParts("1", "30"), { ok: true, durationMinutes: "90" });
  assert.deepEqual(parseDurationParts("4", "0"), { ok: true, durationMinutes: "240" });
  assert.deepEqual(parseDurationParts("24", "0"), { ok: true, durationMinutes: "1440" });
  assert.deepEqual(parseDurationParts("", ""), { ok: true, durationMinutes: "" });
  assert.deepEqual(parseDurationParts("0", "0"), { ok: false });
  assert.deepEqual(parseDurationParts("1", "60"), { ok: false });
  assert.deepEqual(parseDurationParts("24", "1"), { ok: false });

  const form = new FormData();
  form.set("subjectId", SUBJECT);
  form.set("durationHours", "1");
  form.set("durationMinutesPart", "30");
  form.set("session", "may_june");
  const draft = readExamPaperForm(form);
  assert.equal(draft.durationMinutes, "90");
  assert.deepEqual(validateExamPaper(draft), { ok: true });
  assert.equal(examPaperPayload(draft).duration_minutes, "90");

  const blankForm = new FormData();
  blankForm.set("subjectId", SUBJECT);
  blankForm.set("durationHours", "");
  blankForm.set("durationMinutesPart", "");
  blankForm.set("session", "nov_dec");
  const blankDraft = readExamPaperForm(blankForm);
  assert.equal(blankDraft.durationMinutes, "");
  assert.deepEqual(validateExamPaper(blankDraft), { ok: true });
  assert.equal(examPaperPayload(blankDraft).duration_minutes, null);

  const badMinForm = new FormData();
  badMinForm.set("subjectId", SUBJECT);
  badMinForm.set("durationHours", "1");
  badMinForm.set("durationMinutesPart", "75");
  const badDraft = readExamPaperForm(badMinForm);
  const badCheck = validateExamPaper(badDraft);
  assert.equal(badCheck.ok, false);
  if (!badCheck.ok) assert.equal(badCheck.errors.durationMinutes, "durationInvalid");
});
