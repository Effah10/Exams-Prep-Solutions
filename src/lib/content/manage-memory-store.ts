import type { AuditEntry, ManageStore, StoreWrite } from "./manage-flows.ts";
import type { AdminSubjectRow, AdminTopicRow } from "./manage-rules.ts";

export type MemorySubject = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  is_core: boolean;
  is_active: boolean;
  display_order: number;
  updated_at: string;
};

export type MemoryTopic = {
  id: string;
  subject_id: string;
  name: string;
  slug: string;
  description: string | null;
  syllabus_reference: string | null;
  is_active: boolean;
  display_order: number;
  updated_at: string;
};

export type MemoryQuestionDetail = {
  question_type: "objective" | "theory";
  question_text: string;
  difficulty: "easy" | "medium" | "hard" | null;
  difficulty_reviewed_at: string | null;
  first_published_at: string | null;
  last_published_at: string | null;
  publication_history_known: boolean;
  year: number | null;
  source: string | null;
  explanation: string | null;
  model_answer: string | null;
  version: number;
  updated_at: string;
  options: { label: string; text: string; isCorrect: boolean }[];
  points: { text: string; marks: number }[];
};

/** Subject and topic counts need only the first four fields; the question bank fixture fills in the rest. */
export type MemoryQuestion = { id: string; subject_id: string; topic_id: string | null; status: "draft" | "published" | "archived"; created_at?: string } & Partial<MemoryQuestionDetail>;

export type MemoryContent = {
  subjects: MemorySubject[];
  topics: MemoryTopic[];
  questions: MemoryQuestion[];
  audit: AuditEntry[];
};

type Options = { canWrite: boolean; now?: () => string; newId?: () => string };

/**
 * In-memory stand-in for the subjects/topics tables, with the same unique constraints and
 * a write permission switch. Used by unit tests and the development fixture only.
 */
export function memoryManageStore(content: MemoryContent, options: Options): ManageStore {
  const now = options.now ?? (() => new Date().toISOString());
  const newId = options.newId ?? (() => crypto.randomUUID());
  const denied: StoreWrite = { ok: false, reason: "permission" };

  const subjectClash = (row: { name: string; slug: string }, id?: string) =>
    content.subjects.some((item) => item.id !== id && (item.name === row.name || item.slug === row.slug));
  const topicClash = (subjectId: string, row: { name: string; slug: string }, id?: string) =>
    content.topics.some((item) => item.id !== id && item.subject_id === subjectId && (item.name === row.name || item.slug === row.slug));

  return {
    async subjectRefs() {
      return content.subjects.map((row) => ({ id: row.id, name: row.name, slug: row.slug, displayOrder: row.display_order }));
    },
    async topicRefs(subjectId) {
      return content.topics
        .filter((row) => row.subject_id === subjectId)
        .map((row) => ({ id: row.id, subjectId: row.subject_id, name: row.name, slug: row.slug, displayOrder: row.display_order }));
    },
    async topicRef(id) {
      const row = content.topics.find((item) => item.id === id);
      return row ? { id: row.id, subjectId: row.subject_id, name: row.name, slug: row.slug, displayOrder: row.display_order } : null;
    },
    async insertSubject(row) {
      if (!options.canWrite) return denied;
      if (subjectClash(row)) return { ok: false, reason: "duplicate" };
      const id = newId();
      content.subjects.push({ id, ...row, updated_at: now() });
      return { ok: true, id };
    },
    async updateSubject(id, row) {
      if (!options.canWrite) return { ok: false, reason: "notFound" };
      const target = content.subjects.find((item) => item.id === id);
      if (!target) return { ok: false, reason: "notFound" };
      if (subjectClash({ name: row.name, slug: target.slug }, id)) return { ok: false, reason: "duplicate" };
      Object.assign(target, row, { updated_at: now() });
      return { ok: true, id };
    },
    async setSubjectActive(id, active) {
      const target = options.canWrite ? content.subjects.find((item) => item.id === id) : undefined;
      if (!target) return { ok: false, reason: "notFound" };
      Object.assign(target, { is_active: active, updated_at: now() });
      return { ok: true, id };
    },
    async insertTopic(row) {
      if (!options.canWrite) return denied;
      if (topicClash(row.subject_id, row)) return { ok: false, reason: "duplicate" };
      const id = newId();
      content.topics.push({ id, ...row, updated_at: now() });
      return { ok: true, id };
    },
    async updateTopic(id, row) {
      const target = options.canWrite ? content.topics.find((item) => item.id === id) : undefined;
      if (!target) return { ok: false, reason: "notFound" };
      if (topicClash(target.subject_id, { name: row.name, slug: target.slug }, id)) return { ok: false, reason: "duplicate" };
      Object.assign(target, row, { updated_at: now() });
      return { ok: true, id };
    },
    async setTopicActive(id, active) {
      const target = options.canWrite ? content.topics.find((item) => item.id === id) : undefined;
      if (!target) return { ok: false, reason: "notFound" };
      Object.assign(target, { is_active: active, updated_at: now() });
      return { ok: true, id };
    },
    async audit(entry) {
      content.audit.push(entry);
    },
  };
}

function questionCounts(questions: MemoryQuestion[]) {
  return {
    questionCount: questions.length,
    publishedCount: questions.filter((q) => q.status === "published").length,
    draftCount: questions.filter((q) => q.status === "draft").length,
  };
}

const byOrder = (a: { display_order: number; name: string }, b: { display_order: number; name: string }) =>
  a.display_order - b.display_order || a.name.localeCompare(b.name);

export function memorySubjectRows(content: MemoryContent): AdminSubjectRow[] {
  return [...content.subjects].sort(byOrder).map((row) => {
    const topics = content.topics.filter((topic) => topic.subject_id === row.id);
    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      description: row.description,
      isCore: row.is_core,
      isActive: row.is_active,
      displayOrder: row.display_order,
      updatedAt: row.updated_at,
      topicCount: topics.length,
      activeTopicCount: topics.filter((topic) => topic.is_active).length,
      ...questionCounts(content.questions.filter((q) => q.subject_id === row.id)),
    };
  });
}

export function memoryTopicRows(content: MemoryContent, subjectId?: string): AdminTopicRow[] {
  return [...content.topics]
    .filter((row) => !subjectId || row.subject_id === subjectId)
    .sort(byOrder)
    .map((row) => {
      const subject = content.subjects.find((item) => item.id === row.subject_id);
      return {
        id: row.id,
        subjectId: row.subject_id,
        subjectName: subject?.name ?? "",
        subjectActive: subject?.is_active ?? false,
        name: row.name,
        slug: row.slug,
        description: row.description,
        syllabusReference: row.syllabus_reference,
        isActive: row.is_active,
        displayOrder: row.display_order,
        updatedAt: row.updated_at,
        ...questionCounts(content.questions.filter((q) => q.topic_id === row.id)),
      };
    });
}
