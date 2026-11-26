"use server";

import { revalidatePath } from "next/cache";

import { requireAdminPermission } from "@/lib/admin/access";
import { adminRoutes } from "@/lib/constants/routes";
import { isUuid } from "@/lib/content/question-rules";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type OrderRepairChange = {
  questionId: string;
  sourceNumber: number | null;
  kind: string;
  from: number;
  to: number;
};

export async function previewExamPaperOrderRepairAction(
  paperId: string,
): Promise<
  | { ok: true; needed: boolean; changes: OrderRepairChange[] }
  | { error: "permission" | "invalid" | "loadFailed" }
> {
  const gate = await requireAdminPermission("content.draftWrite");
  if (!gate.ok) return { error: "permission" };
  if (!isUuid(paperId)) return { error: "invalid" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_exam_paper_order_repair_preview", { p_paper_id: paperId });
  if (error || !data || typeof data !== "object") return { error: "loadFailed" };
  const payload = data as { needed?: unknown; changes?: unknown };
  const changes = Array.isArray(payload.changes)
    ? payload.changes.map((row) => {
        const item = row as Record<string, unknown>;
        return {
          questionId: String(item.questionId ?? ""),
          sourceNumber: item.sourceNumber == null ? null : Number(item.sourceNumber),
          kind: String(item.kind ?? ""),
          from: Number(item.from) || 0,
          to: Number(item.to) || 0,
        };
      })
    : [];
  return { ok: true, needed: Boolean(payload.needed), changes };
}

export async function applyExamPaperOrderRepairAction(
  paperId: string,
): Promise<{ ok: true; applied: number } | { error: "permission" | "invalid" | "saveFailed" | "protected" }> {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { error: "permission" };
  if (!isUuid(paperId)) return { error: "invalid" };
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_apply_exam_paper_order_repair", { p_paper_id: paperId });
  if (error) {
    if (error.message?.includes("PAPER_ARCHIVED") || error.message?.includes("ADMIN_PUBLISH")) return { error: "protected" };
    return { error: "saveFailed" };
  }
  const applied = data && typeof data === "object" && "applied" in data ? Number((data as { applied: unknown }).applied) || 0 : 0;
  revalidatePath(`${adminRoutes.examPapers}/${paperId}`);
  return { ok: true, applied };
}
