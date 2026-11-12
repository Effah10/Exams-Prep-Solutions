"use server";

import { z } from "zod";

import { requireStudent } from "@/lib/auth/require-student";
import { createSupabaseServerClient } from "@/lib/supabase/server";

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
