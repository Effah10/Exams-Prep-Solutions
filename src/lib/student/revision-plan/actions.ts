"use server";

import { revalidatePath } from "next/cache";

import { requireStudent } from "@/lib/auth/require-student";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { studentRoutes } from "@/lib/constants/routes";
import { parseRevisionPlan, parseRevisionStartResult } from "./parse.ts";
import { revisionPlanAttemptHref } from "./links.ts";
import type { RevisionPlan, RevisionStartResult } from "./types.ts";

function mapRevisionError(message: string) {
  if (message.includes("REVISION_FORBIDDEN") || message.includes("42501")) return "forbidden";
  if (message.includes("REVISION_NOT_ENTITLED")) return "not_entitled";
  if (message.includes("REVISION_CONTENT_UNAVAILABLE") || message.includes("content_unavailable")) {
    return "content_unavailable";
  }
  if (message.includes("REVISION_ALREADY_COMPLETED")) return "already_completed";
  if (message.includes("REVISION_BUSY")) return "busy";
  if (message.includes("REVISION_REQUEST_MISMATCH")) return "request_mismatch";
  if (message.includes("REVISION_CONFLICT") || message.includes("REVISION_BAD_REQUEST")) return "conflict";
  if (message.includes("PRACTICE_NOT_ENTITLED")) return "not_entitled";
  if (message.includes("EXAM_START_LIMIT")) return "start_limit";
  return "start_failed";
}

function revalidateRevisionPaths() {
  revalidatePath(studentRoutes.revisionPlan);
  revalidatePath(studentRoutes.progress);
  revalidatePath("/student/dashboard");
}

export type RevisionPlanActionResult =
  | { status: "ok"; data: RevisionPlan }
  | { status: "error"; code: string };

export async function refreshRevisionPlanAction(): Promise<RevisionPlanActionResult> {
  await requireStudent();
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_revision_plan_refresh");
    if (error) return { status: "error", code: mapRevisionError(error.message) };
    const parsed = parseRevisionPlan(data);
    if (!parsed) return { status: "error", code: "refresh_failed" };
    revalidateRevisionPaths();
    return { status: "ok", data: parsed };
  } catch {
    return { status: "error", code: "refresh_failed" };
  }
}

export async function startRevisionActivityAction(input: {
  activityId: string;
  clientRequestId: string;
}): Promise<RevisionStartResult & { href?: string }> {
  await requireStudent();
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_revision_plan_start", {
      p_activity_id: input.activityId,
      p_client_request_id: input.clientRequestId,
    });
    if (error) return { status: "error", code: mapRevisionError(error.message) };
    const parsed = parseRevisionStartResult(data);
    if (!parsed) return { status: "error", code: "start_failed" };
    revalidateRevisionPaths();
    if (parsed.status === "unavailable") {
      return { status: "unavailable", code: parsed.code, plan: parsed.plan };
    }
    return {
      status: "ok",
      action: parsed.action,
      attemptId: parsed.attemptId,
      plan: parsed.plan,
      href: revisionPlanAttemptHref(parsed.attemptId),
    };
  } catch {
    return { status: "error", code: "start_failed" };
  }
}
