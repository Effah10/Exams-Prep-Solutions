import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  expectedComponentsForProfile,
  groupAdminPapers,
  profileForSubject,
  suggestComponentFromSource,
  type AdminGroupPaper,
} from "@/lib/content/exam-organisation";
import { parseExamStructure } from "@/lib/content/exam-structure";

export type ConfirmedGroupRow = {
  id: string;
  expectedComponents: string[];
  structureConfirmed: boolean;
  paperIds: string[];
  subjectId: string;
  year: number | null;
  session: string | null;
  countryCode: string | null;
  examBody: string | null;
  examination: string | null;
  sourceClassification: string | null;
  candidateCategory: string | null;
  examVersion: string | null;
  members: Array<{ paperId: string; componentKey: string; componentLabel: string; componentOrder: number; status: string }>;
};

export async function listConfirmedExamGroups(): Promise<ConfirmedGroupRow[]> {
  const supabase = await createSupabaseServerClient();
  const { data: groups, error } = await supabase
    .from("exam_groups")
    .select("id, expected_components, structure_confirmed, subject_id, year, session, country_code, exam_body, examination, source_classification, candidate_category, exam_version")
    .eq("structure_confirmed", true)
    .limit(2000);
  if (error || !groups) return [];
  const ids = groups.map((group) => String(group.id));
  if (!ids.length) return [];
  const { data: members } = await supabase
    .from("exam_group_members")
    .select("group_id, paper_id, component_key, component_label, component_order")
    .in("group_id", ids)
    .limit(5000);
  const paperIds = [...new Set((members ?? []).map((member) => String(member.paper_id)))];
  const { data: papers } = paperIds.length
    ? await supabase.from("exam_papers").select("id, status").in("id", paperIds).limit(5000)
    : { data: [] as Array<{ id: string; status: string }> };
  const statusById = new Map((papers ?? []).map((paper) => [String(paper.id), String(paper.status)]));
  return groups.map((group) => {
    const rows = (members ?? []).filter((member) => String(member.group_id) === String(group.id));
    return {
      id: String(group.id),
      expectedComponents: Array.isArray(group.expected_components) ? group.expected_components.map(String) : [],
      structureConfirmed: group.structure_confirmed === true,
      paperIds: rows.map((member) => String(member.paper_id)),
      subjectId: String(group.subject_id),
      year: group.year == null ? null : Number(group.year),
      session: group.session ? String(group.session) : null,
      countryCode: group.country_code ? String(group.country_code) : null,
      examBody: group.exam_body ? String(group.exam_body) : null,
      examination: group.examination ? String(group.examination) : null,
      sourceClassification: group.source_classification ? String(group.source_classification) : null,
      candidateCategory: group.candidate_category ? String(group.candidate_category) : null,
      examVersion: group.exam_version ? String(group.exam_version) : null,
      members: rows.map((member) => ({
        paperId: String(member.paper_id),
        componentKey: String(member.component_key),
        componentLabel: String(member.component_label),
        componentOrder: Number(member.component_order) || 0,
        status: statusById.get(String(member.paper_id)) ?? "draft",
      })),
    };
  });
}

export async function loadCompatibleGroupCandidates(paperId: string) {
  const supabase = await createSupabaseServerClient();
  const { data: paper } = await supabase
    .from("exam_papers")
    .select("id, subject_id, year, session, country_code, exam_body, examination, source_classification, candidate_category, exam_version, paper_type, paper_number, standalone_component, status, title, structure, subjects(name)")
    .eq("id", paperId)
    .maybeSingle();
  if (!paper || paper.year == null || !paper.session) return { paper: null, candidates: [], confirmed: null, suggestion: null };
  const subjectName = Array.isArray(paper.subjects) ? paper.subjects[0]?.name : (paper.subjects as { name?: string } | null)?.name;
  const { data: siblings } = await supabase
    .from("exam_papers")
    .select("id, subject_id, year, session, country_code, exam_body, examination, source_classification, candidate_category, exam_version, paper_type, paper_number, standalone_component, status, title, structure")
    .eq("subject_id", paper.subject_id)
    .eq("year", paper.year)
    .eq("session", paper.session)
    .in("status", ["draft", "published"])
    .limit(40);
  const groups = await listConfirmedExamGroups();
  const confirmed = groups.find((group) => group.paperIds.includes(paperId))
    ?? groups.find((group) =>
      group.subjectId === String(paper.subject_id)
      && group.year === paper.year
      && group.session === paper.session
      && (group.countryCode ?? null) === (paper.country_code ?? null)
      && (group.examBody ?? null) === (paper.exam_body ?? null)
      && (group.examination ?? null) === (paper.examination ?? null)
      && (group.sourceClassification ?? null) === (paper.source_classification ?? null)
      && (group.candidateCategory ?? null) === (paper.candidate_category ?? null)
      && String(group.examVersion ?? "") === String(paper.exam_version ?? ""),
    )
    ?? null;
  const paperStructure = paper.structure && typeof paper.structure === "object" ? paper.structure as { profile?: string; label?: string } : null;
  const detected = suggestComponentFromSource({
    subjectName: subjectName ? String(subjectName) : null,
    paperType: paper.paper_type ? String(paper.paper_type) : null,
    headingText: String(paper.title ?? ""),
    questionNumbers: [],
    structureProfile: paperStructure?.profile ?? null,
    structureLabel: paperStructure?.label ?? null,
  });
  const stored = paper.standalone_component;
  const suggestion = stored
    ? { componentKey: stored.startsWith("custom:") ? null : stored === "p2_complete_combined" ? "p2_complete" : stored,
        componentLabel: stored.startsWith("custom:") ? stored.slice(7) : stored, confident: true, evidence: paper.title }
    : detected;
  const profile = profileForSubject(subjectName ? String(subjectName) : null);
  return {
    paper: {
      id: String(paper.id),
      subjectName: subjectName ? String(subjectName) : "",
      profile,
      persisted: stored ?? null,
      expected: expectedComponentsForProfile(profile),
    },
    candidates: (siblings ?? []).filter((row) =>
      Boolean(paper.country_code) &&
      (row.country_code ?? null) === (paper.country_code ?? null)
      && (row.exam_body ?? null) === (paper.exam_body ?? null)
      && (row.examination ?? null) === (paper.examination ?? null)
      && (row.source_classification ?? null) === (paper.source_classification ?? null)
      && (row.candidate_category ?? null) === (paper.candidate_category ?? null)
      && String(row.exam_version ?? "") === String(paper.exam_version ?? ""),
    ).map((row) => ({
      id: String(row.id),
      title: row.title ? String(row.title) : null,
      paperType: row.paper_type ? String(row.paper_type) : null,
      paperNumber: row.paper_number ? String(row.paper_number) : null,
      status: String(row.status),
      suggestion: suggestComponentFromSource({
        subjectName: subjectName ? String(subjectName) : null,
        paperType: row.paper_type ? String(row.paper_type) : null,
        headingText: String(row.title ?? ""),
        questionNumbers: [],
        structureProfile: row.structure && typeof row.structure === "object" ? String((row.structure as { profile?: string }).profile ?? "") || null : null,
        structureLabel: row.structure && typeof row.structure === "object" ? String((row.structure as { label?: string }).label ?? "") || null : null,
      }),
    })),
    confirmed,
    suggestion,
  };
}

export function groupFilteredAdminPapers(papers: AdminGroupPaper[], confirmed: ConfirmedGroupRow[]) {
  return groupAdminPapers(papers, confirmed.map((group) => ({
    id: group.id,
    paperIds: group.paperIds,
    expectedComponents: group.expectedComponents,
    structureConfirmed: group.structureConfirmed,
  })));
}

export type AssociationSearchFilters = {
  subjectId?: string;
  year?: number | null;
  session?: string | null;
  countryCode?: string | null;
  q?: string;
  page?: number;
  pageSize?: number;
};

function structureComponents(structure: unknown): string[] {
  if (!structure || typeof structure !== "object") return [];
  const parts = (structure as { parts?: Array<{ component?: string; sections?: Array<{ component?: string }> }> }).parts ?? [];
  return [...new Set(parts.flatMap((part) => [part.component, ...(part.sections ?? []).map((section) => section.component)].filter((value): value is string => Boolean(value))))];
}

function requiredAnswersFromStructure(structure: unknown): number | null {
  const parsed = parseExamStructure(structure);
  if (!parsed) return null;
  let total = 0;
  let counted = false;
  for (const part of parsed.parts) {
    for (const section of part.sections) {
      counted = true;
      total += section.rule.mode === "choose" ? section.rule.pick : section.to - section.from + 1;
    }
  }
  return counted ? total : null;
}

function safeSearchTerm(value: string | undefined): string {
  return (value ?? "").trim().replace(/[%_,.()"'\\]/g, " ").replace(/\s+/g, " ").slice(0, 80);
}

export async function searchAssociationPapers(filters: AssociationSearchFilters) {
  const supabase = await createSupabaseServerClient();
  const pageSize = Math.min(40, Math.max(1, filters.pageSize ?? 20));
  const page = Math.max(1, filters.page ?? 1);
  let query = supabase
    .from("exam_papers")
    .select("id, subject_id, title, exam_body, examination, year, paper_number, standalone_component, paper_type, session, country_code, duration_minutes, expected_question_count, status, source_classification, candidate_category, exam_version, structure, subjects(name), exam_paper_questions(count)", { count: "exact" })
    .in("status", ["draft", "published"])
    .order("year", { ascending: false })
    .order("id", { ascending: true });
  if (filters.subjectId) query = query.eq("subject_id", filters.subjectId);
  if (filters.year) query = query.eq("year", filters.year);
  if (filters.session) query = query.eq("session", filters.session);
  if (filters.countryCode) query = query.eq("country_code", filters.countryCode);
  const search = safeSearchTerm(filters.q);
  if (search) {
    const yearMatch = /^\d{4}$/.test(search) ? Number(search) : null;
    const { data: matchedSubjects } = await supabase.from("subjects").select("id").ilike("name", `%${search}%`).limit(20);
    const subjectIds = (matchedSubjects ?? []).map((row) => String(row.id));
    const clauses = [`title.ilike.%${search}%`, `paper_number.ilike.%${search}%`];
    if (yearMatch) clauses.push(`year.eq.${yearMatch}`);
    if (subjectIds.length) clauses.push(`subject_id.in.(${subjectIds.join(",")})`);
    query = query.or(clauses.join(","));
  }
  const from = (page - 1) * pageSize;
  const { data, error, count } = await query.range(from, from + pageSize - 1);
  if (error) return { ok: false as const, papers: [], total: 0, page, pageSize };
  const paperIds = (data ?? []).map((row) => String(row.id));
  const linked = paperIds.length
    ? await supabase.from("exam_group_members").select("paper_id, group_id, component_key").in("paper_id", paperIds)
    : { data: [] as Array<{ paper_id: string; group_id: string; component_key: string }> };
  const linkedByPaper = new Map((linked.data ?? []).map((row) => [String(row.paper_id), { groupId: String(row.group_id), componentKey: String(row.component_key) }]));
  const papers = (data ?? []).map((row) => {
    const subjectName = Array.isArray(row.subjects) ? row.subjects[0]?.name : (row.subjects as { name?: string } | null)?.name;
    const structure = row.structure && typeof row.structure === "object" ? row.structure as { profile?: string; label?: string } : null;
    return {
      id: String(row.id),
      subjectId: String(row.subject_id),
      subjectName: subjectName ? String(subjectName) : "",
      title: row.title ? String(row.title) : null,
      year: row.year == null ? null : Number(row.year),
      session: row.session ? String(row.session) : null,
      countryCode: row.country_code ? String(row.country_code) : null,
      examBody: row.exam_body ? String(row.exam_body) : null,
      examination: row.examination ? String(row.examination) : null,
      sourceClassification: row.source_classification ? String(row.source_classification) : null,
      candidateCategory: row.candidate_category ? String(row.candidate_category) : null,
      examVersion: row.exam_version ? String(row.exam_version) : null,
      standaloneComponent: row.standalone_component ?? null,
      paperType: row.paper_type ? String(row.paper_type) : null,
      paperNumber: row.paper_number ? String(row.paper_number) : null,
      status: String(row.status),
      questionCount: row.exam_paper_questions?.[0]?.count ?? null,
      expectedQuestionCount: row.expected_question_count,
      answerCount: requiredAnswersFromStructure(row.structure),
      durationMinutes: row.duration_minutes == null ? null : Number(row.duration_minutes),
      structureProfile: structure?.profile ?? null,
      structureLabel: structure?.label ?? null,
      structureComponents: structureComponents(row.structure),
      linkedGroupId: linkedByPaper.get(String(row.id))?.groupId ?? null,
      linkedComponentKey: linkedByPaper.get(String(row.id))?.componentKey ?? null,
    };
  });
  return { ok: true as const, papers, total: count ?? papers.length, page, pageSize };
}

export async function listAssociationCountries() {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("exam_papers")
    .select("country_code")
    .in("status", ["draft", "published"])
    .not("country_code", "is", null)
    .limit(1000);
  return [...new Set((data ?? []).map((row) => String(row.country_code)).filter(Boolean))].sort();
}

export async function listGroupingSuggestions(filters: AssociationSearchFilters) {
  const result = await searchAssociationPapers({ ...filters, page: 1, pageSize: 40 });
  if (!result.ok) return { ok: false as const, suggestions: [] };
  const unlinked = result.papers.filter((paper) => !paper.linkedGroupId);
  const { suggestCompatibleSittings } = await import("@/lib/content/exam-organisation");
  return { ok: true as const, suggestions: suggestCompatibleSittings(unlinked) };
}
