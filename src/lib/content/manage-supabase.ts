import "server-only";

import type { ManageStore, StoreWrite, SubjectRef, TopicRef } from "@/lib/content/manage-flows";
import type { AdminSubjectRow, AdminTopicRow } from "@/lib/content/manage-rules";
import { writeAuditLog } from "@/lib/security/audit";
import { createSupabaseServerClient } from "@/lib/supabase/server";

type Client = Awaited<ReturnType<typeof createSupabaseServerClient>>;

type PostgrestError = { code?: string } | null;

function writeFailure(error: PostgrestError): StoreWrite {
  if (error?.code === "23505") return { ok: false, reason: "duplicate" };
  if (error?.code === "42501") return { ok: false, reason: "permission" };
  return { ok: false, reason: "failed" };
}

function written(data: { id: string } | null, error: PostgrestError): StoreWrite {
  if (error) return writeFailure(error);
  return data ? { ok: true, id: data.id } : { ok: false, reason: "notFound" };
}

/** Runs as the signed-in admin: row-level security limits every read and write to their content permissions. */
export function supabaseManageStore(supabase: Client, adminId: string): ManageStore {
  return {
    async subjectRefs(): Promise<SubjectRef[]> {
      const { data, error } = await supabase.from("subjects").select("id, name, slug, display_order");
      if (error) throw new Error("subjects_unavailable");
      return (data ?? []).map((row) => ({ id: row.id, name: row.name, slug: row.slug, displayOrder: row.display_order }));
    },
    async topicRefs(subjectId: string): Promise<TopicRef[]> {
      const { data, error } = await supabase
        .from("topics")
        .select("id, subject_id, name, slug, display_order")
        .eq("subject_id", subjectId);
      if (error) throw new Error("topics_unavailable");
      return (data ?? []).map(mapTopicRef);
    },
    async topicRef(id: string): Promise<TopicRef | null> {
      const { data, error } = await supabase
        .from("topics")
        .select("id, subject_id, name, slug, display_order")
        .eq("id", id)
        .maybeSingle();
      if (error) throw new Error("topic_unavailable");
      return data ? mapTopicRef(data) : null;
    },
    async insertSubject(row) {
      const { data, error } = await supabase.from("subjects").insert(row).select("id").maybeSingle();
      return written(data, error);
    },
    async updateSubject(id, row) {
      const { data, error } = await supabase.from("subjects").update(row).eq("id", id).select("id").maybeSingle();
      return written(data, error);
    },
    async setSubjectActive(id, active) {
      const { data, error } = await supabase.from("subjects").update({ is_active: active }).eq("id", id).select("id").maybeSingle();
      return written(data, error);
    },
    async insertTopic(row) {
      const { data, error } = await supabase.from("topics").insert(row).select("id").maybeSingle();
      return written(data, error);
    },
    async updateTopic(id, row) {
      const { data, error } = await supabase.from("topics").update(row).eq("id", id).select("id").maybeSingle();
      return written(data, error);
    },
    async setTopicActive(id, active) {
      const { data, error } = await supabase.from("topics").update({ is_active: active }).eq("id", id).select("id").maybeSingle();
      return written(data, error);
    },
    async audit(entry) {
      await writeAuditLog({ adminId, ...entry });
    },
  };
}

function mapTopicRef(row: { id: string; subject_id: string; name: string; slug: string; display_order: number }): TopicRef {
  return { id: row.id, subjectId: row.subject_id, name: row.name, slug: row.slug, displayOrder: row.display_order };
}

type CountRelation = { count: number | string }[] | null | undefined;

function count(value: CountRelation) {
  return Number(value?.[0]?.count ?? 0) || 0;
}

const SUBJECT_SELECT =
  "id, name, slug, description, is_core, is_active, display_order, updated_at, topics(count), active_topics:topics(count), questions(count), published:questions(count), drafts:questions(count)";

type SubjectSelectRow = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  is_core: boolean;
  is_active: boolean;
  display_order: number;
  updated_at: string | null;
  topics: CountRelation;
  active_topics: CountRelation;
  questions: CountRelation;
  published: CountRelation;
  drafts: CountRelation;
};

function mapSubject(row: SubjectSelectRow): AdminSubjectRow {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    isCore: row.is_core,
    isActive: row.is_active,
    displayOrder: row.display_order,
    updatedAt: row.updated_at,
    topicCount: count(row.topics),
    activeTopicCount: count(row.active_topics),
    questionCount: count(row.questions),
    publishedCount: count(row.published),
    draftCount: count(row.drafts),
  };
}

export type ManageRead<T> = { ok: true; data: T } | { ok: false };

function subjectQuery(supabase: Client) {
  return supabase
    .from("subjects")
    .select(SUBJECT_SELECT)
    .eq("active_topics.is_active", true)
    .eq("published.status", "published")
    .eq("drafts.status", "draft");
}

export async function listManageSubjects(): Promise<ManageRead<AdminSubjectRow[]>> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await subjectQuery(supabase).order("display_order").order("name");
  if (error) return { ok: false };
  return { ok: true, data: ((data ?? []) as SubjectSelectRow[]).map(mapSubject) };
}

export async function getManageSubject(id: string): Promise<ManageRead<AdminSubjectRow | null>> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await subjectQuery(supabase).eq("id", id).maybeSingle();
  if (error) return error.code === "22P02" ? { ok: true, data: null } : { ok: false };
  return { ok: true, data: data ? mapSubject(data as SubjectSelectRow) : null };
}

const TOPIC_SELECT =
  "id, subject_id, name, slug, description, syllabus_reference, is_active, display_order, updated_at, subjects(name, is_active), questions(count), published:questions(count), drafts:questions(count)";

type TopicSelectRow = {
  id: string;
  subject_id: string;
  name: string;
  slug: string;
  description: string | null;
  syllabus_reference: string | null;
  is_active: boolean;
  display_order: number;
  updated_at: string | null;
  subjects: { name: string; is_active: boolean } | { name: string; is_active: boolean }[] | null;
  questions: CountRelation;
  published: CountRelation;
  drafts: CountRelation;
};

function mapTopic(row: TopicSelectRow): AdminTopicRow {
  const subject = Array.isArray(row.subjects) ? row.subjects[0] : row.subjects;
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
    questionCount: count(row.questions),
    publishedCount: count(row.published),
    draftCount: count(row.drafts),
  };
}

function topicQuery(supabase: Client) {
  return supabase.from("topics").select(TOPIC_SELECT).eq("published.status", "published").eq("drafts.status", "draft");
}

export async function listManageTopics(subjectId: string): Promise<ManageRead<AdminTopicRow[]>> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await topicQuery(supabase).eq("subject_id", subjectId).order("display_order").order("name");
  if (error) return error.code === "22P02" ? { ok: true, data: [] } : { ok: false };
  return { ok: true, data: ((data ?? []) as TopicSelectRow[]).map(mapTopic) };
}

export async function getManageTopic(id: string): Promise<ManageRead<AdminTopicRow | null>> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await topicQuery(supabase).eq("id", id).maybeSingle();
  if (error) return error.code === "22P02" ? { ok: true, data: null } : { ok: false };
  return { ok: true, data: data ? mapTopic(data as TopicSelectRow) : null };
}
