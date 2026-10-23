"use server";

import { requireAdminPermission } from "@/lib/admin/access";
import { askTutorAnswer, getTutorAiSettings } from "@/lib/tutor/answer/server";
import type { TutorAnswerErrorCode, TutorAnswerResult } from "@/lib/tutor/answer/types";

export type AskTutorActionResult =
  | { status: "ok"; result: TutorAnswerResult; operationId: string | null }
  | { status: "error"; code: TutorAnswerErrorCode; operationId: string | null };

export async function askTutorPilotAction(input: unknown): Promise<AskTutorActionResult> {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error", code: "forbidden", operationId: null };
  const asked = await askTutorAnswer(input);
  if (!asked.ok) return { status: "error", code: asked.error, operationId: asked.operationId };
  return { status: "ok", result: asked.result, operationId: asked.operationId };
}

export async function getTutorPilotSettingsAction() {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { status: "error" as const, code: "forbidden" as const };
  return { status: "ok" as const, settings: getTutorAiSettings() };
}
