import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createSubjectFlow,
  createTopicFlow,
  setSubjectStatusFlow,
  setTopicStatusFlow,
  updateSubjectFlow,
  updateTopicFlow,
} from "./manage-flows.ts";
import { memoryManageStore, memorySubjectRows, memoryTopicRows, type MemoryContent } from "./manage-memory-store.ts";
import {
  availableCatalogueEntries,
  filterSubjects,
  nextDisplayOrder,
  parseManageNotice,
  parseSubjectFilters,
  uniqueSlug,
} from "./manage-rules.ts";

const ENGLISH = "11111111-1111-4111-8111-111111111111";
const MATHS = "22222222-2222-4222-8222-222222222222";
const ALGEBRA = "a0000000-0000-4000-8000-000000000001";
const COMPREHENSION = "a0000000-0000-4000-8000-000000000002";

function content(): MemoryContent {
  const at = "2026-09-01T00:00:00.000Z";
  return {
    subjects: [
      { id: ENGLISH, name: "English Language", slug: "english-language", description: null, is_core: true, is_active: true, display_order: 1, updated_at: at },
      { id: MATHS, name: "Mathematics", slug: "mathematics", description: "Core", is_core: true, is_active: false, display_order: 2, updated_at: at },
    ],
    topics: [
      { id: ALGEBRA, subject_id: MATHS, name: "Algebra", slug: "algebra", description: null, syllabus_reference: "M1", is_active: true, display_order: 1, updated_at: at },
      { id: COMPREHENSION, subject_id: ENGLISH, name: "Comprehension", slug: "comprehension", description: null, syllabus_reference: null, is_active: false, display_order: 3, updated_at: at },
    ],
    questions: [
      { id: "q1", subject_id: MATHS, topic_id: ALGEBRA, status: "published" },
      { id: "q2", subject_id: MATHS, topic_id: ALGEBRA, status: "draft" },
      { id: "q3", subject_id: MATHS, topic_id: ALGEBRA, status: "archived" },
    ],
    audit: [],
  };
}

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

test("new subjects can only use approved catalogue entries that are not in the bank yet", async () => {
  const data = content();
  const store = memoryManageStore(data, { canWrite: true, newId: () => "b0000000-0000-4000-8000-000000000001" });

  const available = availableCatalogueEntries(data.subjects.map((s) => s.slug));
  assert.ok(!available.some((entry) => entry.slug === "english-language"));
  assert.ok(available.some((entry) => entry.slug === "biology"));

  const taken = await createSubjectFlow(store, form({ catalogueSlug: "english-language", name: "", description: "", displayOrder: "", isActive: "on" }));
  assert.equal(taken.ok, false);
  assert.equal(!taken.ok && taken.state.fieldErrors?.catalogueSlug, "catalogueTaken");

  const invented = await createSubjectFlow(store, form({ catalogueSlug: "astrology", name: "Astrology", description: "", displayOrder: "", isActive: "on" }));
  assert.equal(!invented.ok && invented.state.fieldErrors?.catalogueSlug, "catalogueRequired");

  const created = await createSubjectFlow(store, form({ catalogueSlug: "biology", name: "", description: " Living things ", displayOrder: "", isActive: "" }));
  assert.equal(created.ok, true);
  const biology = data.subjects.find((s) => s.slug === "biology");
  assert.deepEqual(
    biology && { name: biology.name, description: biology.description, core: biology.is_core, active: biology.is_active, order: biology.display_order },
    { name: "Biology", description: "Living things", core: false, active: false, order: 3 },
  );
  assert.equal(data.audit.at(-1)?.action, "create_subject");
});

test("editing a subject keeps its id, slug and core flag", async () => {
  const data = content();
  const store = memoryManageStore(data, { canWrite: true });

  const result = await updateSubjectFlow(
    store,
    form({ id: MATHS, name: "Core Mathematics", description: "", displayOrder: "", isActive: "on", slug: "hacked", isCore: "false" }),
  );
  assert.equal(result.ok, true);
  const maths = data.subjects.find((s) => s.id === MATHS);
  assert.deepEqual(
    maths && { name: maths.name, slug: maths.slug, core: maths.is_core, active: maths.is_active, order: maths.display_order, description: maths.description },
    { name: "Core Mathematics", slug: "mathematics", core: true, active: true, order: 2, description: null },
  );
  assert.deepEqual(data.audit.at(-1)?.metadata.changed, ["name"]);
});

test("subject names are unique regardless of case and spacing", async () => {
  const store = memoryManageStore(content(), { canWrite: true });
  const result = await updateSubjectFlow(store, form({ id: MATHS, name: "  english   LANGUAGE ", description: "", displayOrder: "2", isActive: "on" }));
  assert.equal(!result.ok && result.state.fieldErrors?.name, "nameTaken");
  assert.equal(!result.ok && result.state.values?.name, "  english   LANGUAGE ");
});

test("validation returns field codes and keeps what the admin typed", async () => {
  const store = memoryManageStore(content(), { canWrite: true });
  const result = await createTopicFlow(store, form({ subjectId: "", name: "x", syllabusReference: "", description: "", displayOrder: "-1", isActive: "on" }));
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.state.error, "invalid");
    assert.deepEqual(result.state.fieldErrors, { subjectId: "subjectRequired", name: "nameRequired", displayOrder: "orderInvalid" });
    assert.equal(result.state.values?.name, "x");
  }
});

test("topics are created inside an existing subject with a unique slug and the next position", async () => {
  const data = content();
  data.topics.push({ ...data.topics[0], id: "a0000000-0000-4000-8000-000000000003", name: "Algebra II", slug: "algebra-2", display_order: 4 });
  const store = memoryManageStore(data, { canWrite: true, newId: () => "b0000000-0000-4000-8000-000000000002" });

  const duplicate = await createTopicFlow(store, form({ subjectId: MATHS, name: "algebra", syllabusReference: "", description: "", displayOrder: "", isActive: "on" }));
  assert.equal(!duplicate.ok && duplicate.state.fieldErrors?.name, "nameTaken");

  const created = await createTopicFlow(store, form({ subjectId: MATHS, name: "Algebra!", syllabusReference: "M2", description: "", displayOrder: "", isActive: "on" }));
  assert.equal(created.ok, true);
  assert.equal(created.ok && created.subjectId, MATHS);
  const topic = data.topics.find((t) => t.name === "Algebra!");
  assert.equal(topic?.slug, "algebra-3");
  assert.equal(topic?.display_order, 5);

  const unknownSubject = await createTopicFlow(store, form({ subjectId: "c0000000-0000-4000-8000-000000000009", name: "Orphan", syllabusReference: "", description: "", displayOrder: "", isActive: "on" }));
  assert.equal(!unknownSubject.ok && unknownSubject.state.fieldErrors?.subjectId, "subjectRequired");
});

test("editing a topic never moves it to another subject or changes its slug", async () => {
  const data = content();
  const store = memoryManageStore(data, { canWrite: true });
  const result = await updateTopicFlow(
    store,
    form({ id: ALGEBRA, subjectId: ENGLISH, name: "Algebra and equations", syllabusReference: "", description: "", displayOrder: "7", isActive: "" }),
  );
  assert.equal(result.ok, true);
  const topic = data.topics.find((t) => t.id === ALGEBRA);
  assert.deepEqual(
    topic && { subject: topic.subject_id, slug: topic.slug, name: topic.name, order: topic.display_order, active: topic.is_active, ref: topic.syllabus_reference },
    { subject: MATHS, slug: "algebra", name: "Algebra and equations", order: 7, active: false, ref: null },
  );
  assert.equal(data.questions.filter((q) => q.topic_id === ALGEBRA && q.subject_id === MATHS).length, 3);
});

test("writes denied by the database surface as permission errors and are not audited", async () => {
  const data = content();
  const store = memoryManageStore(data, { canWrite: false });

  const created = await createSubjectFlow(store, form({ catalogueSlug: "biology", name: "", description: "", displayOrder: "", isActive: "on" }));
  assert.equal(!created.ok && created.state.error, "permission");

  const status = await setSubjectStatusFlow(store, form({ id: ENGLISH, active: "false" }));
  assert.deepEqual(status, { ok: false, error: "statusFailed" });
  assert.equal(data.subjects[0].is_active, true);
  assert.equal(data.audit.length, 0);
});

test("status changes validate input and write an audit entry", async () => {
  const data = content();
  const store = memoryManageStore(data, { canWrite: true });

  assert.deepEqual(await setTopicStatusFlow(store, form({ id: "not-a-uuid", active: "true" })), { ok: false, error: "statusFailed" });
  assert.deepEqual(await setTopicStatusFlow(store, form({ id: COMPREHENSION, active: "true" })), { ok: true });
  assert.equal(data.topics.find((t) => t.id === COMPREHENSION)?.is_active, true);
  assert.equal(data.audit.at(-1)?.action, "activate_topic");
});

test("read models report accurate topic and question counts", () => {
  const data = content();
  const maths = memorySubjectRows(data).find((row) => row.id === MATHS);
  assert.deepEqual(
    maths && [maths.topicCount, maths.activeTopicCount, maths.questionCount, maths.publishedCount, maths.draftCount],
    [1, 1, 3, 1, 1],
  );
  const [algebra] = memoryTopicRows(data, MATHS);
  assert.deepEqual([algebra.subjectActive, algebra.questionCount, algebra.publishedCount, algebra.draftCount], [false, 3, 1, 1]);
});

test("subject search matches name, slug and description, with a status filter", () => {
  const rows = memorySubjectRows(content());
  assert.deepEqual(filterSubjects(rows, parseSubjectFilters({ q: "MATH" })).map((r) => r.id), [MATHS]);
  assert.deepEqual(filterSubjects(rows, parseSubjectFilters({ q: "english-lang" })).map((r) => r.id), [ENGLISH]);
  assert.deepEqual(filterSubjects(rows, parseSubjectFilters({ status: "inactive" })).map((r) => r.id), [MATHS]);
  assert.deepEqual(parseSubjectFilters({ status: "weird" }).status, "all");
});

test("helpers: slugs, ordering and notices", () => {
  assert.equal(uniqueSlug("Algebra", ["algebra", "algebra-2"]), "algebra-3");
  assert.equal(uniqueSlug("Geometry", ["algebra"]), "geometry");
  assert.equal(nextDisplayOrder([]), 1);
  assert.equal(nextDisplayOrder([3, 9]), 10);
  assert.equal(parseManageNotice("topicCreated"), "topicCreated");
  assert.equal(parseManageNotice("<script>"), null);
});
