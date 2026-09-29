import assert from "node:assert/strict";
import test from "node:test";

import type { MemoryQuestion } from "./manage-memory-store.ts";
import { questionStatusFlow, saveQuestionDraftFlow, saveQuestionFlow, type QuestionPermissions } from "./question-flows.ts";
import { memoryQuestionBank, memoryQuestionRecord, memoryQuestionStore, type MemoryQuestionContent } from "./question-memory-store.ts";
import {
  draftFromRecord,
  draftToFormData,
  likePattern,
  nextDraftFrom,
  readQuestionForm,
  parseQuestionFilters,
  questionCapabilities,
  questionFilterQuery,
  sanitizeReturnQuery,
  validateQuestion,
  emptyQuestionDraft,
} from "./question-rules.ts";

const MATHS = "22222222-2222-4222-8222-222222222222";
const ENGLISH = "11111111-1111-4111-8111-111111111111";
const ALGEBRA = "a0000000-0000-4000-8000-000000000001";
const COMPREHENSION = "a0000000-0000-4000-8000-000000000002";
const PUBLISHED = "b0000000-0000-4000-8000-000000000001";
const DRAFT = "b0000000-0000-4000-8000-000000000002";
const ARCHIVED = "b0000000-0000-4000-8000-000000000003";

const EDITOR: QuestionPermissions = { edit: true, publish: false };
const PUBLISHER: QuestionPermissions = { edit: true, publish: true };
const VIEWER: QuestionPermissions = { edit: false, publish: false };

function question(id: string, status: MemoryQuestion["status"], text: string): MemoryQuestion {
  return {
    id,
    subject_id: MATHS,
    topic_id: ALGEBRA,
    status,
    question_type: "objective",
    question_text: text,
    difficulty: "medium",
    year: null,
    source: null,
    explanation: "Because.",
    model_answer: null,
    version: 1,
    updated_at: "2026-09-20T10:00:00.000Z",
    options: [
      { label: "A", text: "2", isCorrect: true },
      { label: "B", text: "3", isCorrect: false },
    ],
    points: [],
  };
}

function content(): MemoryQuestionContent {
  const at = "2026-09-01T00:00:00.000Z";
  return {
    subjects: [
      { id: ENGLISH, name: "English Language", slug: "english-language", description: null, is_core: true, is_active: true, display_order: 1, updated_at: at },
      { id: MATHS, name: "Mathematics", slug: "mathematics", description: null, is_core: true, is_active: true, display_order: 2, updated_at: at },
    ],
    topics: [
      { id: ALGEBRA, subject_id: MATHS, name: "Algebra", slug: "algebra", description: null, syllabus_reference: null, is_active: true, display_order: 1, updated_at: at },
      { id: COMPREHENSION, subject_id: ENGLISH, name: "Comprehension", slug: "comprehension", description: null, syllabus_reference: null, is_active: true, display_order: 1, updated_at: at },
    ],
    questions: [question(PUBLISHED, "published", "Solve 2x = 4."), question(DRAFT, "draft", "Draft item"), question(ARCHIVED, "archived", "Old item")],
    audit: [],
  };
}

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

const objective = (extra: Record<string, string> = {}) =>
  form({
    questionType: "objective",
    subjectId: MATHS,
    topicId: ALGEBRA,
    difficulty: "easy",
    questionText: "What is \\(3^2\\)?",
    optionCount: "4",
    "option-0": "6",
    "option-1": "9",
    "option-2": "",
    "option-3": "12",
    correctOption: "1",
    explanation: "3 × 3 = 9.",
    intent: "publish",
    ...extra,
  });

test("drafts save with only what the database requires; empty options are left out", async () => {
  const data = content();
  const store = memoryQuestionStore(data, { permissions: EDITOR, newId: () => "c0000000-0000-4000-8000-000000000001" });
  const result = await saveQuestionFlow(store, objective({ intent: "draft", explanation: "" }), EDITOR);
  assert.equal(result.ok, true);
  const saved = memoryQuestionRecord(data, "c0000000-0000-4000-8000-000000000001")!;
  assert.equal(saved.status, "draft");
  assert.deepEqual(saved.options.map((o) => `${o.label}:${o.text}:${o.isCorrect}`), ["A:6:false", "B:9:true", "C:12:false"]);
  assert.equal(result.ok && result.notice, "questionCreated");
  assert.deepEqual(data.questionAudit?.map((entry) => entry.action), ["create_question"]);
});

test("publishing validates everything: explanation, no empty rows, one correct answer", async () => {
  const store = memoryQuestionStore(content(), { permissions: PUBLISHER });
  const result = await saveQuestionFlow(store, objective({ explanation: " ", correctOption: "2" }), PUBLISHER);
  assert.equal(result.ok, false);
  assert.deepEqual(!result.ok && result.state.fieldErrors, { explanation: "explanationRequired", "option-2": "optionRequired", correctOption: "correctRequired" });
  assert.equal(!result.ok && result.state.intent, "publish");
});

test("objective drafts still need two options and a correct answer (database rule)", () => {
  const draft = { ...emptyQuestionDraft("objective", MATHS, ALGEBRA), questionText: "Q", options: ["only", "", "", ""], correctIndex: -1 };
  const result = validateQuestion(draft, "draft");
  assert.deepEqual(!result.ok && result.fieldErrors, { options: "optionsMin", correctOption: "correctRequired" });
});

test("theory questions: model answer and marking points with valid marks to publish", async () => {
  const data = content();
  const store = memoryQuestionStore(data, { permissions: PUBLISHER, newId: () => "c0000000-0000-4000-8000-000000000002" });
  const base = { questionType: "theory", subjectId: MATHS, topicId: ALGEBRA, questionText: "Explain factorisation.", pointCount: "2", intent: "publish" };
  const bad = await saveQuestionFlow(store, form({ ...base, "pointText-0": "Identifies common factor", "pointMarks-0": "0", "pointText-1": "", "pointMarks-1": "1" }), PUBLISHER);
  assert.deepEqual(!bad.ok && bad.state.fieldErrors, { modelAnswer: "modelAnswerRequired", "pointMarks-0": "marksInvalid", "pointText-1": "pointRequired" });

  const good = await saveQuestionFlow(
    store,
    form({ ...base, modelAnswer: "x^2 + 3x = x(x + 3)", "pointText-0": "Common factor", "pointMarks-0": "2", "pointText-1": "Correct result", "pointMarks-1": "1.5" }),
    PUBLISHER,
  );
  assert.equal(good.ok && good.notice, "questionPublished");
  const saved = memoryQuestionRecord(data, "c0000000-0000-4000-8000-000000000002")!;
  assert.deepEqual(saved.points, [{ text: "Common factor", marks: 2 }, { text: "Correct result", marks: 1.5 }]);
  assert.deepEqual(data.questionAudit?.map((entry) => entry.action), ["create_question", "publish_question"]);
});

test("the topic must belong to the selected subject", async () => {
  const store = memoryQuestionStore(content(), { permissions: PUBLISHER });
  const result = await saveQuestionFlow(store, objective({ topicId: COMPREHENSION }), PUBLISHER);
  assert.equal(!result.ok && result.state.fieldErrors?.topicId, "topicMismatch");
});

test("editors without publishing cannot publish or edit a published question", async () => {
  const data = content();
  const store = memoryQuestionStore(data, { permissions: EDITOR });
  const publish = await saveQuestionFlow(store, objective(), EDITOR);
  assert.equal(!publish.ok && publish.state.error, "publishPermission");

  const editLive = await saveQuestionFlow(store, objective({ id: PUBLISHED, intent: "draft" }), EDITOR);
  assert.equal(!editLive.ok && editLive.state.error, "publishPermission");
  assert.equal(memoryQuestionRecord(data, PUBLISHED)?.questionText, "Solve 2x = 4.");

  // Even if the server check were skipped, the store (like the database) refuses.
  const bypass = await store.save({ ...draftPayload(), id: PUBLISHED });
  assert.deepEqual(bypass, { ok: false, reason: "permission" });
  assert.equal(data.questionAudit, undefined);
});

function draftPayload() {
  return {
    id: null,
    subject_id: MATHS,
    topic_id: ALGEBRA,
    question_type: "objective" as const,
    question_text: "Changed",
    year: null,
    source: null,
    difficulty: "medium" as const,
    explanation: null,
    model_answer: null,
    status: "draft" as const,
    options: [
      { option_text: "a", is_correct: true, display_order: 1 },
      { option_text: "b", is_correct: false, display_order: 2 },
    ],
  };
}

test("viewers cannot save or change status", async () => {
  const store = memoryQuestionStore(content(), { permissions: VIEWER });
  assert.equal((await saveQuestionFlow(store, objective({ intent: "draft" }), VIEWER)).ok, false);
  assert.deepEqual(await questionStatusFlow(store, form({ id: DRAFT, status: "archived" }), VIEWER), { ok: false, error: "permission" });
});

test("editing keeps the question type and id, and bumps the version when live", async () => {
  const data = content();
  const store = memoryQuestionStore(data, { permissions: PUBLISHER });
  const typeChange = await saveQuestionFlow(store, form({ id: PUBLISHED, questionType: "theory", subjectId: MATHS, topicId: ALGEBRA }), PUBLISHER);
  assert.equal(!typeChange.ok && typeChange.state.error, "typeLocked");

  const updated = await saveQuestionFlow(store, objective({ id: PUBLISHED, "option-2": "10" }), PUBLISHER);
  assert.equal(updated.ok && updated.id, PUBLISHED);
  assert.equal(updated.ok && updated.notice, "questionUpdatedLive");
  assert.equal(memoryQuestionRecord(data, PUBLISHED)?.version, 2);
});

test("archived questions are locked until restored; status changes are audited", async () => {
  const data = content();
  const store = memoryQuestionStore(data, { permissions: EDITOR });
  const locked = await saveQuestionFlow(store, objective({ id: ARCHIVED, intent: "draft" }), EDITOR);
  assert.equal(!locked.ok && locked.state.error, "archived");

  assert.deepEqual(await questionStatusFlow(store, form({ id: ARCHIVED, status: "draft" }), EDITOR), { ok: true, id: ARCHIVED, notice: "questionRestored" });
  assert.deepEqual(await questionStatusFlow(store, form({ id: DRAFT, status: "archived" }), EDITOR), { ok: true, id: DRAFT, notice: "questionArchived" });
  assert.deepEqual(await questionStatusFlow(store, form({ id: PUBLISHED, status: "draft" }), EDITOR), { ok: false, error: "publishPermission" });
  assert.deepEqual(await questionStatusFlow(store, form({ id: PUBLISHED, status: "published" }), EDITOR), { ok: false, error: "invalid" });
  assert.deepEqual(data.questionAudit?.map((entry) => entry.action), ["draft_question", "archive_question"]);

  const publisher = memoryQuestionStore(data, { permissions: PUBLISHER });
  assert.deepEqual(await questionStatusFlow(publisher, form({ id: PUBLISHED, status: "draft" }), PUBLISHER), { ok: true, id: PUBLISHED, notice: "questionUnpublished" });
});

test("capabilities follow status and permissions", () => {
  assert.deepEqual(questionCapabilities("published", EDITOR), { canEditContent: false, canPublish: false, canArchive: false, canRestore: false, canUnpublish: false });
  assert.equal(questionCapabilities("draft", EDITOR).canEditContent, true);
  assert.equal(questionCapabilities("published", PUBLISHER).canUnpublish, true);
  assert.equal(questionCapabilities("archived", PUBLISHER).canEditContent, false);
  assert.equal(questionCapabilities("archived", EDITOR).canRestore, true);
  assert.equal(questionCapabilities("draft", VIEWER).canEditContent, false);
});

test("bank filters: parsing, pagination, return query and search escaping", () => {
  const filters = parseQuestionFilters({ q: "  2x  ", subject: MATHS, topic: ALGEBRA, type: "essay", status: "draft", page: "3" });
  assert.deepEqual(filters, { q: "2x", subjectId: MATHS, topicId: ALGEBRA, type: "", status: "draft", page: 3 });
  assert.equal(parseQuestionFilters({ topic: ALGEBRA }).topicId, "", "a topic needs its subject");
  assert.equal(questionFilterQuery(filters), `q=2x&subject=${MATHS}&topic=${ALGEBRA}&status=draft&page=3`);
  assert.equal(sanitizeReturnQuery("status=draft&next=https://evil.example&page=2"), "status=draft&page=2");
  assert.equal(likePattern("50%_off"), "%50\\%\\_off%");

  const data = content();
  const page = memoryQuestionBank(data, parseQuestionFilters({ status: "published" }));
  assert.equal(page.total, 1);
  assert.equal(page.items[0].preview, "Solve 2x = 4.");
  assert.equal(memoryQuestionBank(data, parseQuestionFilters({ page: "99" })).page, 1);
});

const readyDraft = (text: string) => ({
  ...emptyQuestionDraft("objective", MATHS, ALGEBRA),
  questionText: text,
  options: ["1", "2", "3", "4"],
  correctIndex: 1,
  explanation: "Because.",
});

test("a retried new question returns the copy saved moments ago instead of duplicating it", async () => {
  const data = content();
  let n = 0;
  const store = memoryQuestionStore(data, { permissions: EDITOR, newId: () => `d0000000-0000-4000-8000-00000000000${++n}` });
  const first = await saveQuestionDraftFlow(store, readyDraft("What is 1 + 1?"), "draft", EDITOR, { retrySafe: true });
  const retry = await saveQuestionDraftFlow(store, readyDraft("  What is 1 + 1?  "), "draft", EDITOR, { retrySafe: true });
  assert.equal(first.ok && first.alreadySaved, undefined);
  assert.equal(retry.ok && retry.alreadySaved, true);
  assert.equal(retry.ok && first.ok && retry.id === first.id, true);
  assert.equal(data.questions.filter((row) => row.question_text === "What is 1 + 1?").length, 1);
  assert.deepEqual(data.questionAudit?.map((entry) => entry.action), ["create_question"]);

  const plain = await saveQuestionDraftFlow(store, readyDraft("What is 1 + 1?"), "draft", EDITOR);
  assert.equal(plain.ok && plain.alreadySaved, undefined);
  assert.equal(data.questions.filter((row) => row.question_text === "What is 1 + 1?").length, 2);
});

test("retry safety never bypasses permission or validation", async () => {
  const store = memoryQuestionStore(content(), { permissions: EDITOR });
  const publish = await saveQuestionDraftFlow(store, readyDraft("Publish me"), "publish", EDITOR, { retrySafe: true });
  assert.equal(!publish.ok && publish.state.error, "publishPermission");
  const viewer = await saveQuestionDraftFlow(store, readyDraft("Nope"), "draft", VIEWER, { retrySafe: true });
  assert.equal(!viewer.ok && viewer.state.error, "permission");
  const empty = await saveQuestionDraftFlow(store, readyDraft(" "), "draft", EDITOR, { retrySafe: true });
  assert.equal(!empty.ok && empty.state.fieldErrors?.questionText, "questionRequired");
});

test("draft data from the browser is coerced through the editor's form rules", () => {
  const { draft, intent } = readQuestionForm(draftToFormData({ ...readyDraft("Q"), options: ["a", "b", 7, null], correctIndex: 1, extra: "x" }, "publish"));
  assert.equal(intent, "publish");
  assert.deepEqual(draft.options, ["a", "b", "7", ""]);
  assert.equal(draft.correctIndex, 1);
  assert.equal(readQuestionForm(draftToFormData(null, "sneaky")).intent, "draft");
  assert.equal(readQuestionForm(draftToFormData({ questionType: "essay" }, "draft")).draft.questionType, "objective");
});

test("save and add another keeps the setup and clears the question", () => {
  const next = nextDraftFrom({ ...readyDraft("Q"), id: DRAFT, difficulty: "hard", year: "2019", source: "WAEC" });
  assert.deepEqual(next, { ...emptyQuestionDraft("objective", MATHS, ALGEBRA), difficulty: "hard", year: "2019", source: "WAEC" });
});

test("the editor draft round-trips a stored question", () => {
  const record = memoryQuestionRecord(content(), PUBLISHED)!;
  const draft = draftFromRecord(record);
  assert.equal(draft.correctIndex, 0);
  assert.deepEqual(draft.options, ["2", "3"]);
  assert.equal(validateQuestion(draft, "publish").ok, true);
});
