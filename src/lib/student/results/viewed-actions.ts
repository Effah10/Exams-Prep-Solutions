"use server";

import { z } from "zod";

import { requireStudent } from "@/lib/auth/require-student";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Marks every released result as read for the signed-in student, in one request. Returns what is still unread. */
export async function markAllResultsViewedAction(): Promise<{ ok: true; remaining: number } | { ok: false }> {
  await requireStudent();
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_mark_all_results_viewed");
    if (error) return { ok: false };
    const remaining = Number((data as { remaining?: unknown } | null)?.remaining);
    return { ok: true, remaining: Number.isFinite(remaining) ? Math.max(0, Math.floor(remaining)) : 0 };
  } catch {
    return { ok: false };
  }
}

/** Marks a released past-paper or mock result as viewed for the signed-in student only. */
export async function markResultViewedAction(attemptId: string): Promise<{ ok: true } | { ok: false }> {
  await requireStudent();
  if (!z.string().uuid().safeParse(attemptId).success) return { ok: false };
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("student_mark_result_viewed", { p_attempt_id: attemptId });
    if (error) return { ok: false };
    return { ok: true };
  } catch {
    return { ok: false };
  }
}
