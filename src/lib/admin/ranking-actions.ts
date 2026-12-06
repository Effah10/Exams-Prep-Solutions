"use server";

import { revalidatePath } from "next/cache";

import { requireAdminPermission } from "@/lib/admin/access";
import { rankingReasonProblem } from "@/lib/admin/ranking-moderation";
import { adminRoutes, studentRoutes } from "@/lib/constants/routes";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type RankingModerationResult = { status: "ok" } | { status: "error"; code: string };

function code(message: string) {
  if (message.includes("RANKING_REASON_REQUIRED")) return "reason";
  if (message.includes("RANKING_UNCHANGED")) return "unchanged";
  if (message.includes("RANKING_NOT_FOUND")) return "not_found";
  if (message.includes("RANKING_BUSY")) return "busy";
  if (message.includes("RANKING_FORBIDDEN")) return "forbidden";
  if (/does not exist|PGRST202/i.test(message)) return "unavailable";
  return "generic";
}

async function moderate(
  name: "admin_ranking_exclude" | "admin_ranking_reinstate" | "admin_ranking_redact" | "admin_ranking_restore_nickname",
  entryId: string,
  reason: string,
): Promise<RankingModerationResult> {
  const gate = await requireAdminPermission("rankings.moderate");
  if (!gate.ok) return { status: "error", code: "forbidden" };
  if (rankingReasonProblem(reason)) return { status: "error", code: "reason" };
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc(name, { p_entry_id: entryId, p_reason: reason.trim() });
    if (error) return { status: "error", code: code(error.message) };
    revalidatePath(adminRoutes.rankings);
    return { status: "ok" };
  } catch {
    return { status: "error", code: "generic" };
  }
}

export async function excludeRankingEntryAction(entryId: string, reason: string) {
  return moderate("admin_ranking_exclude", entryId, reason);
}

export async function reinstateRankingEntryAction(entryId: string, reason: string) {
  return moderate("admin_ranking_reinstate", entryId, reason);
}

export async function redactRankingNicknameAction(entryId: string, reason: string) {
  return moderate("admin_ranking_redact", entryId, reason);
}

export async function restoreRankingNicknameAction(entryId: string, reason: string) {
  return moderate("admin_ranking_restore_nickname", entryId, reason);
}

export type RankingDemoToggleResult =
  | { status: "ok"; enabled: boolean }
  | { status: "error"; code: string };

export async function setRankingDemoAction(enabled: boolean): Promise<RankingDemoToggleResult> {
  const gate = await requireAdminPermission("rankings.moderate");
  if (!gate.ok) return { status: "error", code: "forbidden" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_set_ranking_demo", { p_enabled: enabled });
    if (error) {
      if (/does not exist|PGRST202/i.test(error.message)) return { status: "error", code: "unavailable" };
      if (error.message.includes("FORBIDDEN") || error.message.includes("42501")) {
        return { status: "error", code: "forbidden" };
      }
      return { status: "error", code: "generic" };
    }
    const row = data && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : null;
    revalidatePath(adminRoutes.rankings);
    revalidatePath(studentRoutes.rankings);
    return { status: "ok", enabled: row?.enabled === true };
  } catch {
    return { status: "error", code: "generic" };
  }
}
