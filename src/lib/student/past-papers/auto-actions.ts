"use server";

import { requireStudent } from "@/lib/auth/require-student";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { parseTheoryAutoState, theoryAutoInFlight, type TheoryAutoStudentState } from "./auto-state";
import { startTheoryMarking } from "./schedule-theory-auto";

/** Reads the student's own marking progress and restarts marking when answers are still waiting. */
export async function loadTheoryAutoState(attemptId: string): Promise<TheoryAutoStudentState | null> {
  if (!/^[0-9a-f-]{36}$/i.test(attemptId)) return null;
  await requireStudent();
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_theory_auto_state", { p_attempt_id: attemptId });
    if (error) return null;
    const state = parseTheoryAutoState(data);
    if (theoryAutoInFlight(state)) startTheoryMarking(attemptId);
    return state;
  } catch {
    return null;
  }
}
