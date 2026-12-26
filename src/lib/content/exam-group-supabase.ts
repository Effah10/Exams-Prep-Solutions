import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  expectedComponentsForProfile,
  groupAdminPapers,
  profileForSubject,
  suggestComponentFromSource,
  type AdminGroupPaper,
} from "@/lib/content/exam-organisation";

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
    .select("id, subject_id, year, session, country_code, exam_body, examination, source_classification, candidate_category, exam_version, paper_type, paper_number, status, title, structure, subjects(name)")
    .eq("id", paperId)
    .maybeSingle();
  if (!paper || paper.year == null || !paper.session) return { paper: null, candidates: [], confirmed: null, suggestion: null };
  const subjectName = Array.isArray(paper.subjects) ? paper.subjects[0]?.name : (paper.subjects as { name?: string } | null)?.name;
  const { data: siblings } = await supabase
    .from("exam_papers")
    .select("id, subject_id, year, session, country_code, exam_body, examination, source_classification, candidate_category, exam_version, paper_type, paper_number, status, title, structure")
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
  const suggestion = suggestComponentFromSource({
    subjectName: subjectName ? String(subjectName) : null,
    paperType: paper.paper_type ? String(paper.paper_type) : null,
    headingText: String(paper.title ?? ""),
    questionNumbers: [],
    structureProfile: paperStructure?.profile ?? null,
    structureLabel: paperStructure?.label ?? null,
  });
  const profile = profileForSubject(subjectName ? String(subjectName) : null);
  return {
    paper: {
      id: String(paper.id),
      subjectName: subjectName ? String(subjectName) : "",
      profile,
      expected: expectedComponentsForProfile(profile),
    },
    candidates: (siblings ?? []).filter((row) =>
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
