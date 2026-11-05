"use server";

import { requireStudent } from "@/lib/auth/require-student";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { TutorAnswerErrorCode, TutorAnswerResult } from "@/lib/tutor/answer/types";
import {
  filterTutorRoutableSubjects,
  isTutorAutoSubjectSelection,
  type TutorRoutableSubject,
} from "@/lib/tutor/answer/subject-route";
import { decideStudentTutorAccess, type StudentTutorBlock } from "@/lib/tutor/student/access";
import { runStudentTutorAsk } from "@/lib/tutor/student/server";

export type StudentTutorActionResult =
  | { status: "ok"; result: TutorAnswerResult; operationId: string | null }
  | { status: "error"; code: TutorAnswerErrorCode | StudentTutorBlock; operationId: string | null };

const SUBJECT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function loadPermittedSubjects(
  client: Awaited<ReturnType<typeof createSupabaseServerClient>>,
): Promise<TutorRoutableSubject[]> {
  const listed = await client.from("subjects").select("id, name, slug").eq("is_active", true).order("display_order");
  if (listed.error || !Array.isArray(listed.data)) return [];
  const rows: TutorRoutableSubject[] = [];
  for (const row of listed.data) {
    const item = row as { id?: unknown; name?: unknown; slug?: unknown };
    if (typeof item.id !== "string" || typeof item.name !== "string" || typeof item.slug !== "string") continue;
    rows.push({ id: item.id, name: item.name, slug: item.slug });
  }
  return filterTutorRoutableSubjects(rows);
}

export async function askStudentTutorAction(input: unknown): Promise<StudentTutorActionResult> {
  const { profile } = await requireStudent();
  const body = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const operationId = typeof body.operationId === "string" ? body.operationId.trim() : "";
  const rawSubjectId = typeof body.subjectId === "string" ? body.subjectId.trim() : "";
  const question = typeof body.question === "string" ? body.question : "";
  const auto = isTutorAutoSubjectSelection(rawSubjectId);
  const client = await createSupabaseServerClient();
  const entitlement = await client.rpc("student_has_active_entitlement");
  const access = decideStudentTutorAccess({
    env: process.env,
    studentId: profile.id,
    isActive: profile.isActive,
    entitled: entitlement.error == null && entitlement.data === true,
    countryCode: profile.countryCode,
  });
  if (!access.ok) return { status: "error", code: access.reason, operationId: operationId || null };
  if (!SUBJECT_ID.test(operationId)) {
    return { status: "error", code: "invalid_scope", operationId: operationId || null };
  }
  if (!auto && !SUBJECT_ID.test(rawSubjectId)) {
    return { status: "error", code: "invalid_scope", operationId };
  }

  const permitted = await loadPermittedSubjects(client);
  if (permitted.length === 0) {
    return { status: "error", code: "invalid_scope", operationId };
  }
  if (!auto && !permitted.some((subject) => subject.id === rawSubjectId)) {
    return { status: "error", code: "invalid_scope", operationId };
  }

  const asked = await runStudentTutorAsk({
    studentId: profile.id,
    mode: access.mode,
    request: {
      ...access.scope,
      // Auto mode starts without a subject; askStudentTutor resolves before retrieval.
      subjectId: auto ? "" : rawSubjectId,
      question,
      operationId,
    },
    subjects: permitted,
    subjectMode: auto ? "auto" : "manual",
  });
  if (!asked.ok) return { status: "error", code: asked.error, operationId: asked.operationId };
  return { status: "ok", result: asked.result, operationId: asked.operationId };
}
