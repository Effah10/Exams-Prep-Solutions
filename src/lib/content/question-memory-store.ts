import type { MemoryContent, MemoryQuestion } from "./manage-memory-store.ts";
import type { QuestionAuditEntry, QuestionPermissions, QuestionStore } from "./question-flows.ts";
import { plainPreview } from "./rich-text.ts";
import {
  NO_TOPIC_FILTER,
  QUESTION_PAGE_SIZE,
  isThinQuestionPreview,
  optionLetter,
  totalMarks,
  type QuestionBankItem,
  type QuestionBankPage,
  type QuestionEditorRecord,
  type QuestionFilters,
  type QuestionSubjectOption,
  type QuestionTopicOption,
} from "./question-rules.ts";

export type MemoryQuestionContent = MemoryContent & { questionAudit?: QuestionAuditEntry[] };

type Options = { permissions: QuestionPermissions; now?: () => string; newId?: () => string };

function detail(question: MemoryQuestion) {
  return {
    question_type: question.question_type ?? "objective",
    question_text: question.question_text ?? "",
    difficulty: question.difficulty ?? null,
    difficulty_reviewed_at: question.difficulty ? (question.difficulty_reviewed_at ?? null) : null,
    first_published_at: question.first_published_at ?? null,
    last_published_at: question.last_published_at ?? null,
    publication_history_known: question.publication_history_known ?? false,
    year: question.year ?? null,
    source: question.source ?? null,
    explanation: question.explanation ?? null,
    model_answer: question.model_answer ?? null,
    version: question.version ?? 1,
    updated_at: question.updated_at ?? "2026-09-20T10:00:00.000Z",
    options: question.options ?? [],
    points: question.points ?? [],
  };
}

/**
 * In-memory stand-in for the questions tables with the database's rules: `content.edit` to write,
 * `content.publish` to publish or to change a published question, an optional topic must belong to
 * the subject and the type cannot change. Difficulty review and publication dates follow the
 * database trigger. Used by unit tests and the development fixture only.
 */
export function memoryQuestionStore(content: MemoryQuestionContent, options: Options): QuestionStore {
  const now = options.now ?? (() => new Date().toISOString());
  const newId = options.newId ?? (() => crypto.randomUUID());
  const { edit, publish } = options.permissions;

  return {
    async questionRef(id) {
      const row = content.questions.find((item) => item.id === id);
      return row ? { id: row.id, status: row.status, questionType: detail(row).question_type } : null;
    },
    async topicSubject(topicId) {
      return content.topics.find((topic) => topic.id === topicId)?.subject_id ?? null;
    },
    async save(payload) {
      if (!edit) return { ok: false, reason: "permission" };
      const existing = payload.id ? content.questions.find((item) => item.id === payload.id) : undefined;
      if (payload.id && !existing) return { ok: false, reason: "notFound" };
      if ((payload.status === "published" || existing?.status === "published") && !publish) return { ok: false, reason: "permission" };
      if (!content.subjects.some((subject) => subject.id === payload.subject_id)) return { ok: false, reason: "failed" };
      if (payload.topic_id && content.topics.find((topic) => topic.id === payload.topic_id)?.subject_id !== payload.subject_id) return { ok: false, reason: "failed" };
      if (existing && detail(existing).question_type !== payload.question_type) return { ok: false, reason: "failed" };
      if (payload.question_type === "objective") {
        const opts = payload.options ?? [];
        if (opts.length < 2 || opts.length > 8 || opts.filter((option) => option.is_correct).length !== 1) return { ok: false, reason: "failed" };
      } else if (!(payload.marking_points ?? []).length) {
        return { ok: false, reason: "failed" };
      }

      const fields = {
        subject_id: payload.subject_id,
        topic_id: payload.topic_id,
        status: payload.status,
        question_type: payload.question_type,
        question_text: payload.question_text,
        difficulty: payload.difficulty,
        year: payload.year,
        source: payload.source,
        explanation: payload.explanation,
        model_answer: payload.model_answer,
        updated_at: now(),
        options: (payload.options ?? []).map((option, index) => ({ label: optionLetter(index), text: option.option_text, isCorrect: option.is_correct })),
        points: (payload.marking_points ?? []).map((point) => ({ text: point.point_text, marks: point.marks })),
      };

      const at = now();
      if (existing) {
        const before = detail(existing);
        const bump = existing.status === "published" || payload.status === "published";
        const reviewedAt =
          payload.difficulty === null ? null
          : payload.difficulty !== before.difficulty || (payload.difficulty_reviewed && !before.difficulty_reviewed_at) ? at
          : before.difficulty_reviewed_at;
        Object.assign(existing, fields, {
          version: before.version + (bump ? 1 : 0),
          difficulty_reviewed_at: reviewedAt,
          ...publicationAfter(existing, payload.status, at),
        });
        return { ok: true, id: existing.id };
      }
      const id = newId();
      content.questions.push({
        id,
        ...fields,
        version: 1,
        created_at: at,
        difficulty_reviewed_at: payload.difficulty ? at : null,
        publication_history_known: true,
        first_published_at: payload.status === "published" ? at : null,
        last_published_at: payload.status === "published" ? at : null,
      });
      return { ok: true, id };
    },
    async recentDuplicate(payload) {
      const since = Date.parse(now()) - 30 * 60 * 1000;
      const row = [...content.questions]
        .reverse()
        .find(
          (item) =>
            item.subject_id === payload.subject_id &&
            (item.topic_id ?? null) === payload.topic_id &&
            detail(item).question_type === payload.question_type &&
            detail(item).question_text.trim() === payload.question_text.trim() &&
            item.created_at !== undefined &&
            Date.parse(item.created_at) >= since,
        );
      return row ? { id: row.id, status: row.status } : null;
    },
    async setStatus(id, from, to) {
      const row = content.questions.find((item) => item.id === id && item.status === from);
      if (!edit || !row || ((from === "published" || to === "published") && !publish)) return { ok: false, reason: "notFound" };
      const at = now();
      Object.assign(row, { status: to, updated_at: at, ...publicationAfter(row, to, at) });
      return { ok: true, id };
    },
    async audit(entry) {
      (content.questionAudit ??= []).push(entry);
    },
  };
}

/** First publication is set once, only when the history is known; every move into published sets the latest date. */
function publicationAfter(row: MemoryQuestion, status: MemoryQuestion["status"], at: string) {
  const d = detail(row);
  if (status !== "published" || row.status === "published") {
    return { first_published_at: d.first_published_at, last_published_at: d.last_published_at, publication_history_known: d.publication_history_known };
  }
  return {
    first_published_at: d.publication_history_known && !d.first_published_at ? at : d.first_published_at,
    last_published_at: at,
    publication_history_known: d.publication_history_known,
  };
}

function matches(content: MemoryContent, question: MemoryQuestion, filters: QuestionFilters) {
  const d = detail(question);
  if (filters.subjectId && question.subject_id !== filters.subjectId) return false;
  if (filters.topicId === NO_TOPIC_FILTER ? question.topic_id : filters.topicId && question.topic_id !== filters.topicId) return false;
  if (filters.year && String(d.year ?? "") !== filters.year) return false;
  if (filters.type && d.question_type !== filters.type) return false;
  if (filters.status && question.status !== filters.status) return false;
  if (filters.q && !d.question_text.toLowerCase().includes(filters.q.toLowerCase())) return false;
  return content.subjects.some((subject) => subject.id === question.subject_id);
}

export function memoryQuestionBank(content: MemoryContent, filters: QuestionFilters): QuestionBankPage {
  const rows = content.questions
    .filter((question) => matches(content, question, filters))
    .sort((a, b) => detail(b).updated_at.localeCompare(detail(a).updated_at) || a.id.localeCompare(b.id));
  const pageCount = Math.max(1, Math.ceil(rows.length / QUESTION_PAGE_SIZE));
  const page = Math.min(filters.page, pageCount);
  const items = rows.slice((page - 1) * QUESTION_PAGE_SIZE, page * QUESTION_PAGE_SIZE).map((question): QuestionBankItem => {
    const d = detail(question);
    return {
      id: question.id,
      questionType: d.question_type,
      status: question.status,
      difficulty: d.difficulty,
      difficultyReviewed: Boolean(d.difficulty_reviewed_at),
      preview: plainPreview(d.question_text),
      previewIncomplete: isThinQuestionPreview(plainPreview(d.question_text)),
      subjectId: question.subject_id,
      subjectName: content.subjects.find((subject) => subject.id === question.subject_id)?.name ?? "",
      topicId: question.topic_id,
      topicName: topicName(content, question),
      year: d.year,
      optionCount: d.options.length,
      totalMarks: totalMarks(d.points),
      updatedAt: d.updated_at,
    };
  });
  return { items, total: rows.length, page, pageCount };
}

export function memoryQuestionRecord(content: MemoryContent, id: string): QuestionEditorRecord | null {
  const question = content.questions.find((item) => item.id === id);
  if (!question) return null;
  const d = detail(question);
  return {
    id: question.id,
    questionType: d.question_type,
    status: question.status,
    subjectId: question.subject_id,
    subjectName: content.subjects.find((subject) => subject.id === question.subject_id)?.name ?? "",
    topicId: question.topic_id,
    topicName: topicName(content, question),
    difficulty: d.difficulty,
    difficultyReviewed: Boolean(d.difficulty_reviewed_at),
    year: d.year,
    source: d.source,
    questionText: d.question_text,
    explanation: d.explanation,
    modelAnswer: d.model_answer,
    version: d.version,
    updatedAt: d.updated_at,
    publication: { firstPublishedAt: d.first_published_at, lastPublishedAt: d.last_published_at, historyKnown: d.publication_history_known },
    options: d.options,
    points: d.points,
  };
}

function topicName(content: MemoryContent, question: MemoryQuestion) {
  return question.topic_id ? (content.topics.find((topic) => topic.id === question.topic_id)?.name ?? "") : null;
}

const byOrder = (a: { display_order: number; name: string }, b: { display_order: number; name: string }) =>
  a.display_order - b.display_order || a.name.localeCompare(b.name);

export function memoryQuestionChoices(content: MemoryContent): { subjects: QuestionSubjectOption[]; topics: QuestionTopicOption[] } {
  return {
    subjects: [...content.subjects].sort(byOrder).map((subject) => ({ id: subject.id, name: subject.name, isActive: subject.is_active })),
    topics: [...content.topics].sort(byOrder).map((topic) => ({ id: topic.id, subjectId: topic.subject_id, name: topic.name, isActive: topic.is_active })),
  };
}
