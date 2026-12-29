"use server";

import { revalidatePath } from "next/cache";

import { requireAdminPermission } from "@/lib/admin/access";
import { adminRoutes, studentRoutes } from "@/lib/constants/routes";
import {
  canonicalComponentOrder,
  expectedComponentsFromConfirmed,
  mapExamGroupError,
  profileForSubject,
  validateExamAssociation,
  type AssociationPaper,
  type OrganisationProfileKey,
} from "@/lib/content/exam-organisation";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/content/question-rules";

export async function deleteExamGroupPapersAction(input: { groupId: string; paperIds: string[] }) {
  const gate = await requireAdminPermission("content.delete");
  if (!gate.ok) return { error: "permission" as const };
  if (!isUuid(input.groupId) || !Array.isArray(input.paperIds) || !input.paperIds.length
      || input.paperIds.length > 20 || !input.paperIds.every(isUuid)) {
    return { error: "saveFailed" as const };
  }
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("admin_delete_exam_group_papers", {
    p_group_id: input.groupId,
    p_expected_paper_ids: input.paperIds,
  });
  if (error) return { error: mapExamGroupError(error.message) };
  revalidatePath(adminRoutes.examPapers);
  revalidatePath(studentRoutes.exams);
  return { ok: true as const };
}

export async function confirmExamGroupAction(input: {
  profileKey: string;
  expectedComponents: string[];
  members: Array<{ paperId: string; componentKey: string; componentLabel: string; componentOrder: number }>;
}) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { error: "permission" as const };
  if (!input.members.length || input.members.some((member) => !member.componentKey || !member.componentLabel)) {
    return { error: "need_component" as const };
  }
  const supabase = await createSupabaseServerClient();
  const paperIds = input.members.map((member) => member.paperId);
  const { data: papers } = await supabase
    .from("exam_papers")
    .select("id, year, session, country_code, exam_body, examination, source_classification, candidate_category, exam_version, standalone_component, paper_type, duration_minutes, title, subjects(name)")
    .in("id", paperIds);
  const associationPapers: AssociationPaper[] = (papers ?? []).map((paper) => {
    const subject = Array.isArray(paper.subjects) ? paper.subjects[0]?.name : (paper.subjects as { name?: string } | null)?.name;
    return {
      id: String(paper.id),
      subjectName: subject ? String(subject) : "",
      year: paper.year == null ? null : Number(paper.year),
      session: paper.session ? String(paper.session) : null,
      countryCode: paper.country_code ? String(paper.country_code) : null,
      examBody: paper.exam_body ? String(paper.exam_body) : null,
      examination: paper.examination ? String(paper.examination) : null,
      sourceClassification: paper.source_classification ? String(paper.source_classification) : null,
      candidateCategory: paper.candidate_category ? String(paper.candidate_category) : null,
      examVersion: paper.exam_version ? String(paper.exam_version) : null,
      standaloneComponent: paper.standalone_component ?? null,
      paperType: paper.paper_type ? String(paper.paper_type) : null,
      title: paper.title ? String(paper.title) : null,
      durationMinutes: paper.duration_minutes == null ? null : Number(paper.duration_minutes),
    };
  });
  const components = Object.fromEntries(input.members.map((member) => [member.paperId, member.componentKey]));
  const profile = (input.profileKey || profileForSubject(associationPapers[0]?.subjectName)) as OrganisationProfileKey;
  const { data: linked, error: linkedError } = await supabase.from("exam_group_members").select("paper_id, group_id, component_key").in("paper_id", paperIds);
  if (linkedError) return { error: mapExamGroupError(linkedError.message) };
  const linkedIds = (linked ?? []).map((row) => String(row.paper_id));
  if (linkedIds.length === paperIds.length && new Set((linked ?? []).map((row) => String(row.group_id))).size === 1) {
    if (linked!.some((row) => components[String(row.paper_id)] !== row.component_key)) {
      return { error: "already_linked" as const };
    }
    return { ok: true as const, groupId: String(linked![0]!.group_id), duplicate: true as const };
  }
  const preview = validateExamAssociation({
    profileKey: profile,
    papers: associationPapers,
    components,
    linkedPaperIds: linkedIds,
  });
  if (!preview.ready) return { error: preview.issues[0]?.code ?? "english_shape" };
  const expected = expectedComponentsFromConfirmed(profile, Object.values(components));
  const members = preview.members.map((member) => ({
    paperId: member.paperId,
    componentKey: member.componentKey,
    componentLabel: member.componentLabel,
    componentOrder: canonicalComponentOrder(profile, member.componentKey, expected),
  }));
  const { data, error } = await supabase.rpc("admin_confirm_exam_group", {
    p_profile_key: profile,
    p_expected_components: expected,
    p_members: members,
  });
  if (error) {
    console.error("[exam-group]", error.code ?? "unknown");
    return { error: mapExamGroupError(error.message) };
  }
  revalidatePath(adminRoutes.examPapers);
  revalidatePath(studentRoutes.exams);
  return { ok: true as const, groupId: (data as { groupId?: string } | null)?.groupId ?? null };
}

export async function searchAssociationPapersAction(input: {
  subjectId?: string;
  year?: number | null;
  session?: string | null;
  countryCode?: string | null;
  q?: string;
  page?: number;
}) {
  const gate = await requireAdminPermission("content.view");
  if (!gate.ok) return { error: "permission" as const };
  const { searchAssociationPapers, listGroupingSuggestions, listAssociationCountries } = await import("@/lib/content/exam-group-supabase");
  const [papers, suggestions, countries] = await Promise.all([
    searchAssociationPapers(input),
    listGroupingSuggestions(input),
    listAssociationCountries(),
  ]);
  if (!papers.ok) return { error: "saveFailed" as const };
  return { ok: true as const, papers: papers.papers, total: papers.total, page: papers.page, suggestions: suggestions.ok ? suggestions.suggestions : [], countries };
}

export async function loadImportGroupChecklistAction(paperId: string) {
  const gate = await requireAdminPermission("content.view");
  if (!gate.ok) return { error: "permission" as const };
  const { loadCompatibleGroupCandidates } = await import("@/lib/content/exam-group-supabase");
  const result = await loadCompatibleGroupCandidates(paperId);
  const confirmed = result.confirmed;
  return {
    paperId,
    persisted: result.paper?.persisted ?? null,
    suggestion: result.suggestion?.componentLabel ?? null,
    suggestionKey: result.suggestion?.componentKey ?? null,
    compatibleCount: result.candidates.length,
    profile: result.paper?.profile ?? "custom",
    expectedKeys: confirmed?.expectedComponents?.length ? confirmed.expectedComponents : (result.paper?.expected ?? []),
    confirmedGroupId: confirmed?.id ?? null,
    linkedPaperIds: confirmed?.paperIds ?? [],
    candidates: result.candidates.map((candidate) => ({
      id: candidate.id,
      title: candidate.title,
      paperType: candidate.paperType,
      status: candidate.status,
      suggestionKey: candidate.suggestion.componentKey,
      suggestionLabel: candidate.suggestion.componentLabel,
    })),
    expected: (confirmed?.expectedComponents?.length ? confirmed.expectedComponents : (result.paper?.expected ?? [])).map((key) => {
      const member = confirmed?.members.find((item) => item.componentKey === key);
      const candidate = result.candidates.find((item) => item.suggestion.componentKey === key);
      const status = member?.status ?? candidate?.status ?? null;
      return {
        key,
        linked: Boolean(member),
        state: !member && !candidate ? "missing" as const
          : status === "published" ? "published" as const
            : status === "draft" ? "draft" as const
              : member || candidate ? "incomplete" as const
                : "missing" as const,
      };
    }),
  };
}

export async function addExamGroupMemberAction(input: {
  groupId: string;
  paperId: string;
  componentKey: string;
  componentLabel: string;
  componentOrder: number;
}) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { error: "permission" as const };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("admin_add_exam_group_member", {
    p_group_id: input.groupId,
    p_paper_id: input.paperId,
    p_component_key: input.componentKey,
    p_component_label: input.componentLabel,
    p_component_order: input.componentOrder,
  });
  if (error) {
    console.error("[exam-group-member]", error.code ?? "unknown");
    return { error: mapExamGroupError(error.message) };
  }
  revalidatePath(adminRoutes.examPapers);
  return { ok: true as const };
}

export async function detachExamGroupMemberAction(input: { groupId: string; paperId: string }) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { error: "permission" as const };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("admin_detach_exam_group_member", {
    p_group_id: input.groupId,
    p_paper_id: input.paperId,
  });
  if (error) {
    console.error("[exam-group-detach]", error.code ?? "unknown");
    return { error: mapExamGroupError(error.message) };
  }
  revalidatePath(adminRoutes.examPapers);
  return { ok: true as const };
}

export async function replaceExamGroupMemberAction(input: {
  groupId: string;
  componentKey: string;
  paperId: string;
  componentLabel: string;
}) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { error: "permission" as const };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("admin_replace_exam_group_member", {
    p_group_id: input.groupId,
    p_component_key: input.componentKey,
    p_paper_id: input.paperId,
    p_component_label: input.componentLabel,
  });
  if (error) {
    console.error("[exam-group-replace]", error.code ?? "unknown");
    return { error: mapExamGroupError(error.message) };
  }
  revalidatePath(adminRoutes.examPapers);
  return { ok: true as const };
}
