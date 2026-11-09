import "server-only";

import { cache } from "react";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { PublishedFaqRecord } from "@/lib/content/faq-content";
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

/**
 * Full subjects table for admin classification and filters.
 * `includeInactive=true` returns every row; `false` keeps only active rows.
 * Does not apply student tutor pilot allowlists, topic counts, or question counts.
 */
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
 * Tutor sources admin classification catalogue.
 * Always the full subjects table (including inactive labels), independent of student
 * tutor pilot eligibility. Callers must not substitute a four-subject pilot list.
 */
export async function listTutorAdminSubjects() {
  return listSubjects(true);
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
