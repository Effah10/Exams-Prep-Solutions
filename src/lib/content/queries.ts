import "server-only";

import { cache } from "react";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { PublishedFaqRecord } from "@/lib/content/faq-content";
import type { DifficultyLevel, QuestionStatus, QuestionType } from "@/types";

export type SubjectRecord = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  isCore: boolean;
  isActive: boolean;
  displayOrder: number;
};

export type TopicRecord = {
  id: string;
  subjectId: string;
  subjectName: string;
  name: string;
  slug: string;
  description: string | null;
  syllabusReference: string | null;
  isActive: boolean;
  displayOrder: number;
};

export type QuestionListItem = {
  id: string;
  questionText: string;
  questionType: QuestionType;
  year: number | null;
  source: string | null;
  difficulty: DifficultyLevel;
  status: QuestionStatus;
  subjectName: string;
  topicName: string;
  updatedAt: string;
};

export type QuestionDetail = QuestionListItem & {
  subjectId: string;
  topicId: string;
  explanation: string | null;
  modelAnswer: string | null;
  version: number;
  options: { id: string; optionLabel: string; optionText: string; isCorrect: boolean; displayOrder: number }[];
  markingPoints: { id: string; pointText: string; marks: number; displayOrder: number }[];
};

function relationName(value: unknown, fallback: string) {
  if (Array.isArray(value)) {
    const first = value[0] as { name?: string } | undefined;
    return first?.name ?? fallback;
  }

  if (value && typeof value === "object" && "name" in value) {
    return String((value as { name?: string }).name ?? fallback);
  }

  return fallback;
}

function mapSubject(row: {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  is_core: boolean;
  is_active: boolean;
  display_order: number;
}): SubjectRecord {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    isCore: row.is_core,
    isActive: row.is_active,
    displayOrder: row.display_order,
  };
}

export async function listSubjects(includeInactive = true) {
  const supabase = await createSupabaseServerClient();
  let query = supabase
    .from("subjects")
    .select("id, name, slug, description, is_core, is_active, display_order")
    .order("display_order")
    .order("name");

  if (!includeInactive) {
    query = query.eq("is_active", true);
  }

  const { data, error } = await query;
  if (error) {
    throw new Error("Subjects could not be loaded.");
  }

  return (data ?? []).map(mapSubject);
}

/**
 * Active subjects for public discovery. Always filters `is_active` in the
 * query so an admin session cannot leak drafts onto this page. Does not load
 * questions or other protected learning content.
 */
export const listPublicSubjects = cache(async () => {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("subjects")
    .select("id, name, slug, description, is_core, is_active, display_order")
    .eq("is_active", true)
    .order("display_order")
    .order("name");

  if (error) {
    throw new Error("Subjects could not be loaded.");
  }

  return (data ?? []).map(mapSubject);
});

export async function getSubject(id: string) {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("subjects")
    .select("id, name, slug, description, is_core, is_active, display_order")
    .eq("id", id)
    .maybeSingle();

  if (error) {
    throw new Error("The subject could not be loaded.");
  }

  return data ? mapSubject(data) : null;
}

export async function listTopics(subjectId?: string) {
  const supabase = await createSupabaseServerClient();
  let query = supabase
    .from("topics")
    .select("id, subject_id, name, slug, description, syllabus_reference, is_active, display_order, subjects(name)")
    .order("display_order")
    .order("name");

  if (subjectId) {
    query = query.eq("subject_id", subjectId);
  }

  const { data, error } = await query;
  if (error) {
    throw new Error("Topics could not be loaded.");
  }

  return (data ?? []).map((row) => ({
    id: row.id,
    subjectId: row.subject_id,
    subjectName: relationName(row.subjects, "Subject"),
    name: row.name,
    slug: row.slug,
    description: row.description,
    syllabusReference: row.syllabus_reference,
    isActive: row.is_active,
    displayOrder: row.display_order,
  })) satisfies TopicRecord[];
}

export async function getTopic(id: string) {
  const topics = await listTopics();
  return topics.find((topic) => topic.id === id) ?? null;
}

export type QuestionFilters = {
  q?: string;
  subjectId?: string;
  topicId?: string;
  type?: QuestionType;
  year?: number;
  difficulty?: DifficultyLevel;
  status?: QuestionStatus;
  page?: number;
};

const PAGE_SIZE = 20;

export async function listQuestions(filters: QuestionFilters) {
  const supabase = await createSupabaseServerClient();
  const page = Math.max(1, filters.page ?? 1);
  const from = (page - 1) * PAGE_SIZE;
  const to = from + PAGE_SIZE - 1;

  let query = supabase
    .from("questions")
    .select(
      "id, question_text, question_type, year, source, difficulty, status, updated_at, subject_id, topic_id, subjects(name), topics(name)",
      { count: "exact" },
    )
    .order("updated_at", { ascending: false })
    .range(from, to);

  if (filters.q) {
    query = query.ilike("question_text", `%${filters.q}%`);
  }
  if (filters.subjectId) {
    query = query.eq("subject_id", filters.subjectId);
  }
  if (filters.topicId) {
    query = query.eq("topic_id", filters.topicId);
  }
  if (filters.type) {
    query = query.eq("question_type", filters.type);
  }
  if (filters.year) {
    query = query.eq("year", filters.year);
  }
  if (filters.difficulty) {
    query = query.eq("difficulty", filters.difficulty);
  }
  if (filters.status) {
    query = query.eq("status", filters.status);
  }

  const { data, error, count } = await query;
  if (error) {
    throw new Error("Questions could not be loaded.");
  }

  const items: QuestionListItem[] = (data ?? []).map((row) => ({
    id: row.id,
    questionText: row.question_text,
    questionType: row.question_type,
    year: row.year,
    source: row.source,
    difficulty: row.difficulty,
    status: row.status,
    subjectName: relationName(row.subjects, "Subject"),
    topicName: relationName(row.topics, "Topic"),
    updatedAt: row.updated_at,
  }));

  return {
    items,
    total: count ?? 0,
    page,
    pageSize: PAGE_SIZE,
    pageCount: Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE)),
  };
}

export async function getQuestion(id: string): Promise<QuestionDetail | null> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("questions")
    .select(
      "id, subject_id, topic_id, question_text, question_type, year, source, difficulty, status, explanation, model_answer, version, updated_at, subjects(name), topics(name), question_options(id, option_label, option_text, is_correct, display_order), theory_marking_points(id, point_text, marks, display_order)",
    )
    .eq("id", id)
    .maybeSingle();

  if (error) {
    throw new Error("The question could not be loaded.");
  }

  if (!data) {
    return null;
  }

  const options = [...(data.question_options ?? [])].sort((a, b) => a.display_order - b.display_order);
  const markingPoints = [...(data.theory_marking_points ?? [])].sort((a, b) => a.display_order - b.display_order);

  return {
    id: data.id,
    subjectId: data.subject_id,
    topicId: data.topic_id,
    questionText: data.question_text,
    questionType: data.question_type,
    year: data.year,
    source: data.source,
    difficulty: data.difficulty,
    status: data.status,
    explanation: data.explanation,
    modelAnswer: data.model_answer,
    version: data.version,
    subjectName: relationName(data.subjects, "Subject"),
    topicName: relationName(data.topics, "Topic"),
    updatedAt: data.updated_at,
    options: options.map((option) => ({
      id: option.id,
      optionLabel: option.option_label,
      optionText: option.option_text,
      isCorrect: option.is_correct,
      displayOrder: option.display_order,
    })),
    markingPoints: markingPoints.map((point) => ({
      id: point.id,
      pointText: point.point_text,
      marks: Number(point.marks),
      displayOrder: point.display_order,
    })),
  };
}

/**
 * Published CMS FAQs for the public help page. The table has no locale column,
 * so rows are shown in the language they were authored. Returns an empty list
 * when the table is unused or the query fails, so the editorial FAQ still
 * renders.
 */
export async function listPublishedFaqs(): Promise<PublishedFaqRecord[]> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("faqs")
      .select("id, question, answer, category, display_order")
      .eq("is_published", true)
      .order("display_order");

    if (error || !data) {
      return [];
    }

    return data.map((row) => ({
      id: row.id,
      question: row.question,
      answer: row.answer,
      category: row.category,
      displayOrder: row.display_order,
    }));
  } catch {
    return [];
  }
}

export { PAGE_SIZE };
