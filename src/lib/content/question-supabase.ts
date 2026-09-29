import "server-only";

import type { ManageRead } from "@/lib/content/manage-supabase";
import type { QuestionStore } from "@/lib/content/question-flows";
import { plainPreview } from "@/lib/content/rich-text";
import {
  QUESTION_PAGE_SIZE,
  likePattern,
  totalMarks,
  type QuestionBankItem,
  type QuestionBankPage,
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
      const { data, error } = await supabase
        .from("questions")
        .select("id, status")
        .eq("topic_id", payload.topic_id)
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
  "id, question_text, question_type, status, difficulty, year, updated_at, subject_id, topic_id, subjects(name), topics(name), question_options(count), theory_marking_points(marks)";

type BankRow = {
  id: string;
  question_text: string;
  question_type: QuestionBankItem["questionType"];
  status: QuestionBankItem["status"];
  difficulty: QuestionBankItem["difficulty"];
  year: number | null;
  updated_at: string;
  subject_id: string;
  topic_id: string;
  subjects: Named;
  topics: Named;
  question_options: { count: number | string }[] | null;
  theory_marking_points: { marks: number | string }[] | null;
};

function filterPairs(filters: QuestionFilters): [string, string][] {
  const pairs: [string, string][] = [];
  if (filters.subjectId) pairs.push(["subject_id", filters.subjectId]);
  if (filters.topicId) pairs.push(["topic_id", filters.topicId]);
  if (filters.type) pairs.push(["question_type", filters.type]);
  if (filters.status) pairs.push(["status", filters.status]);
  return pairs;
}

async function fetchPage(supabase: Client, filters: QuestionFilters, page: number) {
  const from = (page - 1) * QUESTION_PAGE_SIZE;
  let query = supabase.from("questions").select(BANK_SELECT, { count: "exact" });
  if (filters.q) query = query.ilike("question_text", likePattern(filters.q));
  for (const [column, value] of filterPairs(filters)) query = query.eq(column, value);
  return query
    .order("updated_at", { ascending: false })
    .order("id")
    .range(from, from + QUESTION_PAGE_SIZE - 1);
}

async function countMatches(supabase: Client, filters: QuestionFilters) {
  let query = supabase.from("questions").select("id", { count: "exact", head: true });
  if (filters.q) query = query.ilike("question_text", likePattern(filters.q));
  for (const [column, value] of filterPairs(filters)) query = query.eq(column, value);
  return query;
}

function mapBankRow(row: BankRow): QuestionBankItem {
  return {
    id: row.id,
    questionType: row.question_type,
    status: row.status,
    difficulty: row.difficulty,
    preview: plainPreview(row.question_text),
    subjectId: row.subject_id,
    subjectName: relationName(row.subjects),
    topicId: row.topic_id,
    topicName: relationName(row.topics),
    year: row.year,
    optionCount: Number(row.question_options?.[0]?.count ?? 0) || 0,
    totalMarks: totalMarks(row.theory_marking_points ?? []),
    updatedAt: row.updated_at,
  };
}

/** One page of the bank, filtered and paginated in the database. A page past the end falls back to the last page. */
export async function listQuestionBank(filters: QuestionFilters): Promise<ManageRead<QuestionBankPage>> {
  const supabase = await createSupabaseServerClient();
  let page = filters.page;
  let result = await fetchPage(supabase, filters, page);

  if (result.error?.code === "PGRST103") {
    const head = await countMatches(supabase, filters);
    if (head.error) return { ok: false };
    page = Math.max(1, Math.ceil((head.count ?? 0) / QUESTION_PAGE_SIZE));
    result = await fetchPage(supabase, filters, page);
  }
  if (result.error) return { ok: false };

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
  "id, subject_id, topic_id, question_type, status, difficulty, year, source, question_text, explanation, model_answer, version, updated_at, subjects(name), topics(name), question_options(option_label, option_text, is_correct, display_order), theory_marking_points(point_text, marks, display_order)";

type RecordRow = {
  id: string;
  subject_id: string;
  topic_id: string;
  question_type: QuestionEditorRecord["questionType"];
  status: QuestionEditorRecord["status"];
  difficulty: QuestionEditorRecord["difficulty"];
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
  if (error) return error.code === "22P02" ? { ok: true, data: null } : { ok: false };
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
      topicName: relationName(row.topics),
      difficulty: row.difficulty,
      year: row.year,
      source: row.source,
      questionText: row.question_text,
      explanation: row.explanation,
      modelAnswer: row.model_answer,
      version: row.version,
      updatedAt: row.updated_at,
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
  if (subjects.error || topics.error) return { ok: false };
  return {
    ok: true,
    data: {
      subjects: (subjects.data ?? []).map((row) => ({ id: row.id, name: row.name, isActive: row.is_active })),
      topics: (topics.data ?? []).map((row) => ({ id: row.id, subjectId: row.subject_id, name: row.name, isActive: row.is_active })),
    },
  };
}
