"use server";

import { requireStudent } from "@/lib/auth/require-student";
import { parseProgressMode, parseProgressPage } from "@/lib/student/progress/links";
import { loadProgressHistory } from "@/lib/student/progress/queries";

/** One page of the signed-in student's history. The summary is not reloaded. */
export async function fetchProgressHistoryAction(input: {
  mode: string;
  subjectId: string | null;
  page: number;
}) {
  await requireStudent();
  return loadProgressHistory({
    mode: parseProgressMode(input.mode),
    subjectId: input.subjectId,
    page: parseProgressPage(String(input.page)),
  });
}
