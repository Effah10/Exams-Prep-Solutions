"use server";

import { z } from "zod";

import { requireStudent } from "@/lib/auth/require-student";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Consumes the one-shot result reveal for a released past-paper attempt. Does not mark viewed. */
export async function consumeResultCelebrationAction(
  attemptId: string,
): Promise<{ ok: true; celebrate: boolean } | { ok: false }> {
  await requireStudent();
  if (!z.string().uuid().safeParse(attemptId).success) return { ok: false };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_consume_result_celebration", {
      p_attempt_id: attemptId,
    });
    if (error) return { ok: false };
    const row = (data ?? {}) as Record<string, unknown>;
    return { ok: true, celebrate: row.celebrate === true };
  } catch {
    return { ok: false };
  }
}
