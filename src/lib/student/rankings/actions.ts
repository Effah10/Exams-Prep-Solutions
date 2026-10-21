"use server";

import { revalidatePath } from "next/cache";

import { requireStudent } from "@/lib/auth/require-student";
import { studentRoutes } from "@/lib/constants/routes";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { loadRankingPage } from "./queries";
import { parseRankingParticipation } from "./parse";
import type { RankingQuery } from "./types";

export type RankingActionResult =
  | { status: "ok"; participation: ReturnType<typeof parseRankingParticipation> }
  | { status: "error"; code: string };

function code(message: string) {
  if (message.includes("RANKING_NICKNAME_IS_NAME")) return "nickname_name";
  if (message.includes("RANKING_NICKNAME_IS_EMAIL")) return "nickname_email";
  if (message.includes("RANKING_NICKNAME_IS_PHONE")) return "nickname_phone";
  if (message.includes("RANKING_NICKNAME_INVALID")) return "nickname_invalid";
  if (message.includes("RANKING_BUSY")) return "busy";
  if (message.includes("RANKING_FORBIDDEN")) return "forbidden";
  if (/does not exist|PGRST202/i.test(message)) return "unavailable";
  return "generic";
}

async function save(name: "student_set_ranking_participation" | "student_withdraw_rankings", args?: Record<string, unknown>): Promise<RankingActionResult> {
  await requireStudent();
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc(name, args);
    if (error) return { status: "error", code: code(error.message) };
    revalidatePath(studentRoutes.rankings);
    revalidatePath(studentRoutes.progress);
    revalidatePath(studentRoutes.dashboard);
    revalidatePath(studentRoutes.exams);
    revalidatePath(studentRoutes.settings);
    return { status: "ok", participation: parseRankingParticipation(data) };
  } catch {
    return { status: "error", code: "generic" };
  }
}

export async function setRankingParticipationAction(input: { participate: boolean; nickname: string }) {
  return save("student_set_ranking_participation", {
    p_participate: input.participate,
    p_nickname: input.nickname,
  });
}

export async function withdrawRankingsAction() {
  return save("student_withdraw_rankings");
}

export async function loadRankingPageAction(query: RankingQuery) {
  await requireStudent();
  return loadRankingPage(query);
}

export async function reconcileRankingQuietly(attemptId: string) {
  try {
    const supabase = await createSupabaseServerClient();
    await supabase.rpc("student_reconcile_ranking", { p_attempt_id: attemptId });
  } catch {
    // The exam submission is already stored. Rankings can be reconciled on the next rankings view.
  }
}
