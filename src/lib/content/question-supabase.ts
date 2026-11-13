import "server-only";

import type { ManageRead } from "@/lib/content/manage-supabase";
import type { QuestionStore } from "@/lib/content/question-flows";
import { plainPreview } from "@/lib/content/rich-text";
import {
  NO_TOPIC_FILTER,
  QUESTION_PAGE_SIZE,
  isThinQuestionPreview,
  likePattern,
  totalMarks,
  type QuestionBankItem,
  type QuestionBankPage,
  type QuestionBankSummary,
  type QuestionEditorRecord,
  type QuestionFilters,
  type QuestionSubjectOption,
  type QuestionTopicOption,
} from "@/lib/content/question-rules";
import { writeAuditLog } from "@/lib/security/audit";
import { createSupabaseServerClient } from "@/lib/supabase/server";

type Client = Awaited<ReturnType<typeof createSupabaseServerClient>>;

const RETRY_WINDOW_MS = 30 * 60 * 1000;

/**
 * Runs as the signed-in admin. Saves go through `admin_save_question` (one transaction that also
 * replaces options or marking points and checks content.edit / content.publish); status changes
 * are plain updates limited by the questions row-level security policies.
 */
export function supabaseQuestionStore(supabase: Client, adminId: string): QuestionStore {
  return {
    async questionRef(id) {
      const { data, error } = await supabase.from("questions").select("id, status, question_type").eq("id", id).maybeSingle();
      if (error) {
        if (error.code === "22P02") return null;
        throw new Error("question_unavailable");
      }
      return data ? { id: data.id, status: data.status, questionType: data.question_type } : null;
    },
    async topicSubject(topicId) {
      const { data, error } = await supabase.from("topics").select("subject_id").eq("id", topicId).maybeSingle();
      if (error) {
        if (error.code === "22P02") return null;
        throw new Error("topic_unavailable");
      }
      return data?.subject_id ?? null;
    },
    async save(payload) {
      const { data, error } = await supabase.rpc("admin_save_question", { payload });
      if (error) return { ok: false, reason: error.code === "42501" ? "permission" : "failed" };
      return typeof data === "string" ? { ok: true, id: data } : { ok: false, reason: "failed" };
    },
    async recentDuplicate(payload) {
      const since = new Date(Date.now() - RETRY_WINDOW_MS).toISOString();
      let query = supabase.from("questions").select("id, status").eq("subject_id", payload.subject_id);
      query = payload.topic_id ? query.eq("topic_id", payload.topic_id) : query.is("topic_id", null);
      const { data, error } = await query
        .eq("question_type", payload.question_type)
        .eq("question_text", payload.question_text.trim())
        .gte("created_at", since)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error("question_unavailable");
      return data ? { id: data.id, status: data.status } : null;
    },
    async setStatus(id, from, to) {
      const { data, error } = await supabase.from("questions").update({ status: to }).eq("id", id).eq("status", from).select("id").maybeSingle();
      if (error) return { ok: false, reason: error.code === "42501" ? "permission" : "failed" };
      return data ? { ok: true, id: data.id } : { ok: false, reason: "notFound" };
    },
    async audit(entry) {
      await writeAuditLog({ adminId, ...entry });
    },
  };
}

type Named = { name: string } | { name: string }[] | null;

function relationName(value: Named) {
  return (Array.isArray(value) ? value[0]?.name : value?.name) ?? "";
}

const BANK_SELECT =
  "id, question_text, question_type, status, difficulty, difficulty_reviewed_at, year, updated_at, subject_id, topic_id, subjects(name), topics(name), question_options(count), theory_marking_points(point_text, marks)";

type BankRow = {
  id: string;
  question_text: string;
  question_type: QuestionBankItem["questionType"];
  status: QuestionBankItem["status"];
  difficulty: QuestionBankItem["difficulty"];
  difficulty_reviewed_at: string | null;
  year: number | null;
  updated_at: string;
  subject_id: string;
  topic_id: string | null;
  subjects: Named;
  topics: Named;
  question_options: { count: number | string }[] | null;
  theory_marking_points: { point_text?: string | null; marks: number | string }[] | null;
};

function filterPairs(filters: QuestionFilters): [string, string][] {
  const pairs: [string, string][] = [];
  if (filters.subjectId) pairs.push(["subject_id", filters.subjectId]);
  if (filters.topicId && filters.topicId !== NO_TOPIC_FILTER) pairs.push(["topic_id", filters.topicId]);
  if (filters.year) pairs.push(["year", filters.year]);
  if (filters.type) pairs.push(["question_type", filters.type]);
  if (filters.status) pairs.push(["status", filters.status]);
  return pairs;
}

async function paperMemberIds(supabase: Client, examPaperId: string) {
  const { data, error } = await supabase.from("exam_paper_questions").select("question_id").eq("paper_id", examPaperId);
  if (error) {
    console.error("question bank paper filter", error.code, error.message);
    return { ok: false as const };
  }
  return { ok: true as const, ids: (data ?? []).map((row) => String(row.question_id)) };
}

function applyBankFilters<T extends { ilike: (col: string, pat: string) => T; eq: (col: string, val: string) => T; is: (col: string, val: null) => T; in: (col: string, vals: string[]) => T }>(
  query: T,
  filters: QuestionFilters,
  paperIds: string[] | null,
): T | null {
  if (paperIds && paperIds.length === 0) return null;
  let next = query;
  if (filters.q) next = next.ilike("question_text", likePattern(filters.q));
  for (const [column, value] of filterPairs(filters)) next = next.eq(column, value);
  if (filters.topicId === NO_TOPIC_FILTER) next = next.is("topic_id", null);
  if (paperIds) next = next.in("id", paperIds);
  return next;
}

async function fetchPage(supabase: Client, filters: QuestionFilters, page: number) {
  const from = (page - 1) * QUESTION_PAGE_SIZE;
  let paperIds: string[] | null = null;
  if (filters.examPaperId) {
    const paper = await paperMemberIds(supabase, filters.examPaperId);
    if (!paper.ok) return { error: { code: "paper_filter" } };
    paperIds = paper.ids;
  }
  const query = supabase.from("questions").select(BANK_SELECT, { count: "exact" });
  const filtered = applyBankFilters(query, filters, paperIds);
  if (!filtered) {
    return { data: [], error: null, count: 0 };
  }
  return filtered
    .order("updated_at", { ascending: false })
    .order("id")
    .range(from, from + QUESTION_PAGE_SIZE - 1);
}

async function countMatches(supabase: Client, filters: QuestionFilters) {
  let paperIds: string[] | null = null;
  if (filters.examPaperId) {
    const paper = await paperMemberIds(supabase, filters.examPaperId);
    if (!paper.ok) return { error: { code: "paper_filter" }, count: null };
    paperIds = paper.ids;
  }
  const query = supabase.from("questions").select("id", { count: "exact", head: true });
  const filtered = applyBankFilters(query, filters, paperIds);
  if (!filtered) return { error: null, count: 0 };
  return filtered;
}

export type QuestionBankPaperTab = {
  id: string;
  /** Stored title. New papers leave it empty and are named from their details instead. */
  title: string | null;
  year: number | null;
  paperType: string | null;
  subjectName: string | null;
};

export async function listQuestionBankPaperTabs(subjectId: string): Promise<ManageRead<QuestionBankPaperTab[]>> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("exam_papers")
    .select("id, title, year, paper_type, subjects(name)")
    .eq("subject_id", subjectId)
    .order("year", { ascending: false, nullsFirst: false })
    .order("title");
  if (error) return { ok: false };
  return {
    ok: true,
    data: (data ?? []).map((row) => {
      const subject = Array.isArray(row.subjects) ? row.subjects[0] : row.subjects;
      const title = typeof row.title === "string" ? row.title.trim() : "";
      return {
        id: String(row.id),
        title: title || null,
        year: row.year == null ? null : Number(row.year),
        paperType: row.paper_type ? String(row.paper_type) : null,
        subjectName: subject && typeof subject === "object" && "name" in subject ? String(subject.name ?? "") || null : null,
      };
    }),
  };
}

function mapBankRow(row: BankRow): QuestionBankItem {
  const storedPreview = plainPreview(row.question_text || "");
  const thin = isThinQuestionPreview(storedPreview);
  const points = Array.isArray(row.theory_marking_points) ? row.theory_marking_points : [];
  const partPreview =
    thin && row.question_type === "theory"
      ? points.map((point) => plainPreview(String(point.point_text ?? ""), 120)).find((text) => text && !isThinQuestionPreview(text))
      : null;
  return {
    id: row.id,
    questionType: row.question_type,
    status: row.status,
    difficulty: row.difficulty,
    difficultyReviewed: Boolean(row.difficulty && row.difficulty_reviewed_at),
    preview: partPreview || storedPreview,
    previewIncomplete: thin,
    subjectId: row.subject_id,
    subjectName: relationName(row.subjects),
    topicId: row.topic_id,
    topicName: row.topic_id ? relationName(row.topics) : null,
    year: row.year,
    optionCount: Number((Array.isArray(row.question_options) ? row.question_options[0]?.count : null) ?? 0) || 0,
    totalMarks: totalMarks(points),
    updatedAt: row.updated_at,
  };
}

/** Unfiltered status totals for the bank header (not affected by the current filter form). */
export async function listQuestionBankSummary(): Promise<ManageRead<QuestionBankSummary>> {
  const supabase = await createSupabaseServerClient();
  const [total, draft, published, archived] = await Promise.all([
    supabase.from("questions").select("id", { count: "exact", head: true }),
    supabase.from("questions").select("id", { count: "exact", head: true }).eq("status", "draft"),
    supabase.from("questions").select("id", { count: "exact", head: true }).eq("status", "published"),
    supabase.from("questions").select("id", { count: "exact", head: true }).eq("status", "archived"),
  ]);
  if (total.error || draft.error || published.error || archived.error) return { ok: false };
  return {
    ok: true,
    data: {
      total: total.count ?? 0,
      draft: draft.count ?? 0,
      published: published.count ?? 0,
      archived: archived.count ?? 0,
    },
  };
}

/** One page of the bank, filtered and paginated in the database. A page past the end falls back to the last page. */
export async function listQuestionBank(filters: QuestionFilters): Promise<ManageRead<QuestionBankPage>> {
  const supabase = await createSupabaseServerClient();
  let page = filters.page;
  let result = await fetchPage(supabase, filters, page);

  if (result.error?.code === "PGRST103") {
    const head = await countMatches(supabase, filters);
    if (head.error) {
      if ("message" in head.error) console.error("question bank count", head.error.code, head.error.message);
      return { ok: false };
    }
    page = Math.max(1, Math.ceil((head.count ?? 0) / QUESTION_PAGE_SIZE));
    result = await fetchPage(supabase, filters, page);
  }
  if (result.error) {
    if ("message" in result.error) console.error("question bank", result.error.code, result.error.message);
    return { ok: false };
  }

  const total = result.count ?? 0;
  return {
    ok: true,
    data: {
      items: ((result.data ?? []) as BankRow[]).map(mapBankRow),
      total,
      page,
      pageCount: Math.max(1, Math.ceil(total / QUESTION_PAGE_SIZE)),
    },
  };
}

const RECORD_SELECT =
  "id, subject_id, topic_id, question_type, status, difficulty, difficulty_reviewed_at, first_published_at, last_published_at, publication_history_known, year, source, question_text, explanation, model_answer, version, updated_at, subjects(name), topics(name), question_options(option_label, option_text, is_correct, display_order), theory_marking_points(point_text, marks, display_order)";

type RecordRow = {
  id: string;
  subject_id: string;
  topic_id: string | null;
  question_type: QuestionEditorRecord["questionType"];
  status: QuestionEditorRecord["status"];
  difficulty: QuestionEditorRecord["difficulty"];
  difficulty_reviewed_at: string | null;
  first_published_at: string | null;
  last_published_at: string | null;
  publication_history_known: boolean;
  year: number | null;
  source: string | null;
  question_text: string;
  explanation: string | null;
  model_answer: string | null;
  version: number;
  updated_at: string;
  subjects: Named;
  topics: Named;
  question_options: { option_label: string; option_text: string; is_correct: boolean; display_order: number }[] | null;
  theory_marking_points: { point_text: string; marks: number | string; display_order: number }[] | null;
};

export async function getQuestionRecord(id: string): Promise<ManageRead<QuestionEditorRecord | null>> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.from("questions").select(RECORD_SELECT).eq("id", id).maybeSingle();
  if (error) {
    if (error.code !== "22P02") console.error("question record", error.code, error.message);
    return error.code === "22P02" ? { ok: true, data: null } : { ok: false };
  }
  if (!data) return { ok: true, data: null };

  const row = data as RecordRow;
  const options = [...(row.question_options ?? [])].sort((a, b) => a.display_order - b.display_order || a.option_label.localeCompare(b.option_label));
  const points = [...(row.theory_marking_points ?? [])].sort((a, b) => a.display_order - b.display_order);
  return {
    ok: true,
    data: {
      id: row.id,
      questionType: row.question_type,
      status: row.status,
      subjectId: row.subject_id,
      subjectName: relationName(row.subjects),
      topicId: row.topic_id,
      topicName: row.topic_id ? relationName(row.topics) : null,
      difficulty: row.difficulty,
      difficultyReviewed: Boolean(row.difficulty && row.difficulty_reviewed_at),
      year: row.year,
      source: row.source,
      questionText: row.question_text,
      explanation: row.explanation,
      modelAnswer: row.model_answer,
      version: row.version,
      updatedAt: row.updated_at,
      publication: {
        firstPublishedAt: row.first_published_at,
        lastPublishedAt: row.last_published_at,
        historyKnown: row.publication_history_known,
      },
      options: options.map((option) => ({ label: option.option_label, text: option.option_text, isCorrect: option.is_correct })),
      points: points.map((point) => ({ text: point.point_text, marks: Number(point.marks) })),
    },
  };
}

/** Subjects and topics for the bank filters and the editor, including inactive ones admins can still file questions under. */
export async function listQuestionChoices(): Promise<ManageRead<{ subjects: QuestionSubjectOption[]; topics: QuestionTopicOption[] }>> {
  const supabase = await createSupabaseServerClient();
  const [subjects, topics] = await Promise.all([
    supabase.from("subjects").select("id, name, is_active").order("display_order").order("name"),
    supabase.from("topics").select("id, subject_id, name, is_active").order("display_order").order("name"),
  ]);
  if (subjects.error || topics.error) {
    console.error("question bank choices", subjects.error?.code, subjects.error?.message, topics.error?.code, topics.error?.message);
    return { ok: false };
  }
  return {
    ok: true,
    data: {
      subjects: (subjects.data ?? []).map((row) => ({ id: row.id, name: row.name, isActive: row.is_active })),
      topics: (topics.data ?? []).map((row) => ({ id: row.id, subjectId: row.subject_id, name: row.name, isActive: row.is_active })),
    },
  };
}
