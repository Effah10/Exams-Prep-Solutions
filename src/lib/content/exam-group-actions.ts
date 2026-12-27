"use server";

import { revalidatePath } from "next/cache";

import { requireAdminPermission } from "@/lib/admin/access";
import { adminRoutes } from "@/lib/constants/routes";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function confirmExamGroupAction(input: {
  profileKey: string;
  expectedComponents: string[];
  members: Array<{ paperId: string; componentKey: string; componentLabel: string; componentOrder: number }>;
}) {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { error: "permission" as const };
  if (!input.members.length || input.members.some((member) => !member.componentKey || !member.componentLabel)) {
    return { error: "invalid" as const };
  }
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_confirm_exam_group", {
    p_profile_key: input.profileKey,
    p_expected_components: input.expectedComponents,
    p_members: input.members.map((member) => ({
      paperId: member.paperId,
      componentKey: member.componentKey,
      componentLabel: member.componentLabel,
      componentOrder: member.componentOrder,
    })),
  });
  if (error) {
    console.error("[exam-group]", error.code ?? "unknown");
    return { error: error.message?.includes("DUPLICATE") ? "duplicate" as const : "saveFailed" as const };
  }
  revalidatePath(adminRoutes.examPapers);
  return { ok: true as const, groupId: (data as { groupId?: string } | null)?.groupId ?? null };
}

export async function loadImportGroupChecklistAction(paperId: string) {
  const gate = await requireAdminPermission("content.view");
  if (!gate.ok) return { error: "permission" as const };
  const { loadCompatibleGroupCandidates } = await import("@/lib/content/exam-group-supabase");
  const result = await loadCompatibleGroupCandidates(paperId);
  const confirmed = result.confirmed;
  return {
    paperId,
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
    return { error: error.message?.includes("DUPLICATE") ? "duplicate" as const : "saveFailed" as const };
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
    return { error: error.message?.includes("IN_USE") ? "inUse" as const : "saveFailed" as const };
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
    return {
      error: error.message?.includes("IN_USE") ? "inUse" as const
        : error.message?.includes("DUPLICATE") || error.message?.includes("ALREADY_LINKED") ? "duplicate" as const
          : "saveFailed" as const,
    };
  }
  revalidatePath(adminRoutes.examPapers);
  return { ok: true as const };
}
