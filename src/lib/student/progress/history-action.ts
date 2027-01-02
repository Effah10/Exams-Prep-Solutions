"use server";

import { requireStudent } from "@/lib/auth/require-student";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { parseProgressMode, parseProgressPage, parseProgressView } from "@/lib/student/progress/links";
import { loadProgressHistory } from "@/lib/student/progress/queries";

/** One page of the signed-in student's history. The summary is not reloaded. */
export async function fetchProgressHistoryAction(input: {
  mode: string;
  subjectId: string | null;
  page: number;
  view?: string;
}) {
  await requireStudent();
  return loadProgressHistory({
    mode: parseProgressMode(input.mode),
    subjectId: input.subjectId,
    page: parseProgressPage(String(input.page)),
    view: parseProgressView(input.view),
  });
}

/** Display preference only. Does not delete the attempt or change scores. */
export async function setProgressHistoryHiddenAction(input: { attemptId: string; hidden: boolean }) {
  await requireStudent();
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("student_set_progress_history_hidden", {
      p_attempt_id: input.attemptId,
      p_hidden: input.hidden,
    });
    if (error) {
      if (error.code === "PGRST202" || error.code === "42883") return { status: "unavailable" as const };
      if (error.code === "42501" || error.message.includes("PROGRESS_FORBIDDEN")) return { status: "forbidden" as const };
      return { status: "error" as const };
    }
    return { status: "ok" as const };
  } catch {
    return { status: "error" as const };
  }
}
