import "server-only";

import { plainPreview } from "@/lib/content/rich-text";
import {
  EXAM_PAPER_QUESTION_REASONS,
  type ExamPaperFilters,
  type ExamPaperListItem,
  type ExamPaperMember,
  type ExamPaperPublication,
  type ExamPaperQuestionReason,
  type ExamPaperReadiness,
  type ExamPaperRecord,
  type ExamPaperType,
  withSessionRequirement,
} from "@/lib/content/exam-paper-rules";
import { filterExamPapersBySearch, paginateItems } from "@/lib/content/exam-paper-search";
import { isUsableStaffRubric } from "@/lib/content/paper-answers-review";
import type { QuestionKind, QuestionState } from "@/lib/content/question-rules";
import { createSupabaseServerClient } from "@/lib/supabase/server";

type Client = Awaited<ReturnType<typeof createSupabaseServerClient>>;
type Named = { name: string } | { name: string }[] | null;
const nameOf = (value: Named) => (Array.isArray(value) ? value[0]?.name : value?.name) ?? "";

const PAPER_SELECT =
  "id, subject_id, title, exam_body, examination, year, paper_number, paper_type, session, country_code, duration_minutes, section_a_duration_minutes, section_b_duration_minutes, instructions, expected_question_count, question_selection_rule, question_selection_config, status, first_published_at, last_published_at, updated_at, ai_theory_marking, subjects(name)";

type PaperRow = {
  id: string;
  subject_id: string;
  title: string | null;
  exam_body: string | null;
  examination: string | null;
  year: number | null;
  paper_number: string | null;
  paper_type: ExamPaperType | null;
  session: ExamPaperListItem["session"];
  country_code: string | null;
  duration_minutes: number | null;
  section_a_duration_minutes: number | null;
  section_b_duration_minutes: number | null;
  instructions: string | null;
  expected_question_count: number | null;
  question_selection_rule: string | null;
  question_selection_config: { count?: number | null; requiredQuestionIds?: string[]; additionalCount?: number | null } | null;
  status: QuestionState;
  first_published_at: string | null;
  last_published_at: string | null;
  updated_at: string;
  ai_theory_marking?: boolean | null;
  subjects: Named;
};

function parseReadiness(value: unknown): ExamPaperReadiness {
  const row = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const blocker = row.deleteBlocker;
  return {
    ready: row.ready === true,
    missingDetails: Array.isArray(row.missingDetails) ? row.missingDetails.map(String) : [],
    issues: Array.isArray(row.issues) ? row.issues.map(String) : [],
    memberCount: Number(row.memberCount) || 0,
    ineligibleCount: Number(row.ineligibleCount) || 0,
    expectedQuestionCount: row.expectedQuestionCount === null || row.expectedQuestionCount === undefined ? null : Number(row.expectedQuestionCount),
    questionsConfirmed: row.questionsConfirmed === true,
    referenced: row.referenced === true,
    attentionQuestionIds: Array.isArray(row.attentionQuestionIds) ? row.attentionQuestionIds.map(String) : [],
    deleteBlocker: blocker === "published" || blocker === "archived" || blocker === "referenced" ? blocker : null,
  };
}

async function readiness(supabase: Client, id: string) {
  const { data, error } = await supabase.rpc("admin_exam_paper_readiness", { p_paper_id: id });
  return error ? null : parseReadiness(data);
}

const isReason = (value: string): value is ExamPaperQuestionReason =>
  (EXAM_PAPER_QUESTION_REASONS as readonly string[]).includes(value);

export function parsePublication(value: unknown): ExamPaperPublication {
  const row = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const list = (key: string) => (Array.isArray(row[key]) ? (row[key] as unknown[]).map(String) : []);
  return {
    memberCount: Number(row.memberCount) || 0,
    expectedQuestionCount: row.expectedQuestionCount == null ? null : Number(row.expectedQuestionCount),
    questionsConfirmed: row.questionsConfirmed === true,
    aiTheoryMarking: row.aiTheoryMarking === true,
    missingDetails: list("missingDetails"),
    paperIssues: list("paperIssues"),
    draftQuestionIds: list("draftQuestionIds"),
    importBlockers: Array.isArray(row.importBlockers) ? row.importBlockers : [],
    problems: (Array.isArray(row.problems) ? row.problems : []).map((entry) => {
      const problem = (entry ?? {}) as Record<string, unknown>;
      return {
        questionId: String(problem.questionId ?? ""),
        displayOrder: Number(problem.displayOrder) || 0,
        sourceNumber: problem.sourceNumber == null ? null : Number(problem.sourceNumber),
        reasons: (Array.isArray(problem.reasons) ? problem.reasons : []).map(String).filter(isReason),
      };
    }),
    publishable: row.publishable === true,
  };
}

async function publicationCheck(supabase: Client, id: string) {
  const { data, error } = await supabase.rpc("admin_exam_paper_publication_check", { p_paper_id: id });
  return error ? null : parsePublication(data);
}

function listItem(row: PaperRow, state: ExamPaperReadiness): ExamPaperListItem {
  return {
    id: row.id,
    subjectId: row.subject_id,
    subjectName: nameOf(row.subjects),
    title: row.title,
    examBody: row.exam_body,
    examination: row.examination,
    year: row.year,
    paperNumber: row.paper_number,
    paperType: row.paper_type,
    session: row.session,
    countryCode: row.country_code,
    expectedQuestionCount: row.expected_question_count,
    status: row.status,
    updatedAt: row.updated_at,
    readiness: state,
  };
}

export async function listExamPapers(
  filters: ExamPaperFilters,
): Promise<
  | {
      ok: true;
      data: ExamPaperListItem[];
      total: number;
      page: number;
      totalPages: number;
      yearOptions: number[];
    }
  | { ok: false }
> {
  const supabase = await createSupabaseServerClient();
  const pageSize = filters.pageSize;
  // Same authorised structural filters for every query below.
  type Filterable = {
    eq(column: string, value: unknown): Filterable;
    in(column: string, values: readonly unknown[]): Filterable;
    is(column: string, value: null): Filterable;
  };
  function scoped<Q>(query: Q, withYear: boolean): Q {
    let next = query as unknown as Filterable;
    if (filters.subjectId) next = next.eq("subject_id", filters.subjectId);
    if (filters.view === "archived" || filters.status === "archived") next = next.eq("status", "archived");
    else if (filters.status) next = next.eq("status", filters.status);
    else next = next.in("status", ["draft", "published"]);
    if (filters.type) next = next.eq("paper_type", filters.type);
    if (filters.session === "missing") next = next.is("session", null);
    else if (filters.session) next = next.eq("session", filters.session);
    if (withYear && filters.year) next = next.eq("year", filters.year);
    return next as unknown as Q;
  }
  const pending = { ready: false, missingDetails: [], issues: [], memberCount: 0, ineligibleCount: 0, expectedQuestionCount: null, questionsConfirmed: false, referenced: false, attentionQuestionIds: [], deleteBlocker: null } satisfies ExamPaperReadiness;

  const years = await scoped(supabase.from("exam_papers").select("year"), false).not("year", "is", null).limit(5000);
  if (years.error) return { ok: false };
  const yearOptions = [...new Set(((years.data ?? []) as { year: number }[]).map((row) => row.year))].sort((a, b) => b - a);

  let items: ExamPaperListItem[];
  let total: number;
  let page: number;
  if (filters.q) {
    // Multi-token search also matches subject names, so it runs over a bounded filtered set.
    const { data, error } = await scoped(supabase.from("exam_papers").select(PAPER_SELECT), true)
      .order("updated_at", { ascending: false })
      .order("id", { ascending: true })
      .limit(2000);
    if (error) return { ok: false };
    const matched = filterExamPapersBySearch(((data ?? []) as PaperRow[]).map((row) => listItem(row, pending)), filters.q);
    const sliced = paginateItems(matched, filters.page, pageSize);
    items = sliced.items;
    total = sliced.total;
    page = sliced.page;
  } else {
    const fetchPage = (target: number) =>
      scoped(supabase.from("exam_papers").select(PAPER_SELECT, { count: "exact" }), true)
        .order("updated_at", { ascending: false })
        .order("id", { ascending: true })
        .range((target - 1) * pageSize, target * pageSize - 1);
    let result = await fetchPage(filters.page);
    if (result.error && filters.page > 1) result = await fetchPage(1);
    if (result.error) return { ok: false };
    total = result.count ?? 0;
    const lastPage = Math.max(1, Math.ceil(total / pageSize));
    page = Math.min(filters.page, lastPage);
    if (page !== filters.page) {
      result = await fetchPage(page);
      if (result.error) return { ok: false };
      total = result.count ?? total;
    }
    items = ((result.data ?? []) as PaperRow[]).map((row) => listItem(row, pending));
  }
  // Readiness is only needed for the rows on screen.
  const states = await Promise.all(items.map((paper) => readiness(supabase, paper.id)));
  if (states.some((state) => state === null)) return { ok: false };
  return {
    ok: true,
    data: items.map((paper, index) => ({
      ...paper,
      readiness: withSessionRequirement(states[index]!, paper.status === "published" ? paper.session ?? "" : paper.session),
    })),
    total,
    page,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    yearOptions,
  };
}

type MemberRow = {
  question_id: string;
  source_number: number | null;
  source_label: string | null;
  display_order: number;
  section: string | null;
  marks: number | string | null;
  questions:
    | {
        question_type: QuestionKind;
        question_text: string;
        model_answer: string | null;
        status: QuestionState;
        topic_id: string | null;
        topics: Named;
        theory_marking_points: { id: string; point_text?: string | null; marks?: number | string | null }[] | null;
      }
    | {
        question_type: QuestionKind;
        question_text: string;
        model_answer: string | null;
        status: QuestionState;
        topic_id: string | null;
        topics: Named;
        theory_marking_points: { id: string; point_text?: string | null; marks?: number | string | null }[] | null;
      }[]
    | null;
};

function memberQuestion(row: MemberRow) {
  return Array.isArray(row.questions) ? row.questions[0] : row.questions;
}

export async function getExamPaper(id: string): Promise<{ ok: true; data: ExamPaperRecord | null } | { ok: false }> {
  const supabase = await createSupabaseServerClient();
  const [paper, members, ready, publication] = await Promise.all([
    supabase.from("exam_papers").select(PAPER_SELECT).eq("id", id).maybeSingle(),
    supabase
      .from("exam_paper_questions")
      .select("question_id, source_number, source_label, display_order, section, marks, questions(question_type, question_text, model_answer, status, topic_id, topics(name), theory_marking_points(id, point_text, marks))")
      .eq("paper_id", id)
      .order("display_order"),
    readiness(supabase, id),
    publicationCheck(supabase, id),
  ]);
  if (paper.error?.code === "22P02") return { ok: true, data: null };
  if (paper.error || members.error || ready === null || publication === null) return { ok: false };
  if (!paper.data) return { ok: true, data: null };
  const row = paper.data as PaperRow;
  const mapped: ExamPaperMember[] = ((members.data ?? []) as MemberRow[]).map((member) => {
    const question = memberQuestion(member)!;
    const modelAnswer = String(question.model_answer ?? "").trim();
    const guidePoints = (question.theory_marking_points ?? []).map((point) => ({
      text: String(point.point_text ?? ""),
      marks: Number(point.marks) || 0,
    }));
    const hasModelAnswer = Boolean(modelAnswer);
    const hasMarkingGuide =
      guidePoints.some((point) => point.text.trim() && point.marks > 0) || (question.theory_marking_points?.length ?? 0) > 0;
    const rubricReady =
      question.question_type === "theory"
        ? isUsableStaffRubric(String(question.question_text ?? ""), modelAnswer, guidePoints)
        : true;
    return {
      questionId: member.question_id,
      questionType: question.question_type,
      questionText: plainPreview(question.question_text),
      questionStatus: question.status,
      topicName: question.topic_id ? nameOf(question.topics) : null,
      sourceNumber: member.source_number,
      sourceLabel: member.source_label,
      displayOrder: member.display_order,
      section: member.section,
      marks: member.marks === null ? null : Number(member.marks),
      hasModelAnswer,
      hasMarkingGuide,
      rubricReady,
    };
  });
  const classifiedSession = row.status === "published" ? row.session ?? "" : row.session;
  return {
    ok: true,
    data: {
      ...listItem(row, withSessionRequirement(ready, classifiedSession)),
      durationMinutes: row.duration_minutes,
      sectionADurationMinutes: row.section_a_duration_minutes ?? null,
      sectionBDurationMinutes: row.section_b_duration_minutes ?? null,
      instructions: row.instructions,
      questionSelectionRule: row.question_selection_rule,
      questionSelectionConfig: row.question_selection_config,
      firstPublishedAt: row.first_published_at,
      lastPublishedAt: row.last_published_at,
      aiTheoryMarking: row.ai_theory_marking === true,
      members: mapped,
      publication: withSessionRequirement(publication, classifiedSession),
    },
  };
}

export type ExamPaperQuestionCandidate = {
  id: string;
  questionType: QuestionKind;
  preview: string;
  status: QuestionState;
  topicName: string | null;
  year: number | null;
};

export async function listExamPaperQuestionCandidates(input: {
  subjectId: string;
  paperType: ExamPaperType | null;
  q?: string;
}): Promise<{ ok: true; data: ExamPaperQuestionCandidate[] } | { ok: false }> {
  if (input.paperType === "practical") return { ok: true, data: [] };
  const supabase = await createSupabaseServerClient();
  let query = supabase
    .from("questions")
    .select("id, question_type, question_text, status, topic_id, year, topics(name)")
    .eq("subject_id", input.subjectId)
    .order("updated_at", { ascending: false })
    .limit(100);
  if (input.paperType === "objective" || input.paperType === "theory") query = query.eq("question_type", input.paperType);
  if (input.q) query = query.ilike("question_text", `%${input.q.replace(/[%_]/g, "\\$&")}%`);
  const { data, error } = await query;
  if (error) return { ok: false };
  return {
    ok: true,
    data: (data ?? []).map((row) => ({
      id: row.id,
      questionType: row.question_type,
      preview: plainPreview(row.question_text, 180),
      status: row.status,
      topicName: row.topic_id ? nameOf(row.topics as Named) : null,
      year: row.year,
    })),
  };
}
