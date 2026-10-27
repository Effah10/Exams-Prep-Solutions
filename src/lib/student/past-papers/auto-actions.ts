"use server";

import { requireStudent } from "@/lib/auth/require-student";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { parseTheoryAutoState, type TheoryAutoStudentState } from "./auto-state";

export async function loadTheoryAutoState(attemptId: string): Promise<TheoryAutoStudentState | null> {
  if (!/^[0-9a-f-]{36}$/i.test(attemptId)) return null;
  await requireStudent();
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_theory_auto_state", { p_attempt_id: attemptId });
    if (error) return null;
    return parseTheoryAutoState(data);
  } catch {
    return null;
  }
}
