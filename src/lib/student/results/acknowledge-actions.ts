"use server";

import { z } from "zod";

import { requireStudent } from "@/lib/auth/require-student";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Acknowledges only the Progress notification IDs loaded for this visit. Does not celebrate. */
export async function acknowledgeProgressResultsAction(
  attemptIds: string[],
): Promise<{ ok: true; remaining: number } | { ok: false }> {
  await requireStudent();
  const ids = attemptIds.filter((id) => z.string().uuid().safeParse(id).success);
  if (ids.length === 0) return { ok: false };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_acknowledge_progress_results", {
      p_attempt_ids: ids,
    });
    if (error) return { ok: false };
    const row = (data ?? {}) as Record<string, unknown>;
    const remaining = typeof row.remaining === "number" ? Math.max(0, Math.floor(row.remaining)) : 0;
    return { ok: true, remaining };
  } catch {
    return { ok: false };
  }
}
