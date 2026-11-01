import { TUTOR_AI_MAX_ANSWER_CHARS } from "./config.ts";
import type { TutorAnswerModelPayload } from "./types.ts";

function asObject(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function optionalSupplementary(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > TUTOR_AI_MAX_ANSWER_CHARS) return undefined;
  return trimmed;
}

/** Accepts only structured JSON that cites supplied passage IDs (or none for supplementary). */
export function parseTutorAnswerModelOutput(
  raw: string,
  allowedIds: readonly string[],
  options?: { allowEmptyCitations?: boolean },
): { ok: true; value: TutorAnswerModelPayload } | { ok: false; error: "invalid_output" } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: "invalid_output" };
  }
  const body = asObject(parsed);
  if (!body) return { ok: false, error: "invalid_output" };

  const status = body.status;
  if (status !== "answered" && status !== "insufficient_evidence") return { ok: false, error: "invalid_output" };

  const allowed = new Set(allowedIds);
  const rawIds = body.citationIds;
  if (!Array.isArray(rawIds) || rawIds.length > Math.max(allowedIds.length, 0)) return { ok: false, error: "invalid_output" };
  const citationIds: string[] = [];
  for (const id of rawIds) {
    if (typeof id !== "string" || !allowed.has(id) || citationIds.includes(id)) return { ok: false, error: "invalid_output" };
    citationIds.push(id);
  }

  const supplementaryAnswer = optionalSupplementary(body.supplementaryAnswer);
  if (body.supplementaryAnswer !== undefined && supplementaryAnswer === undefined) {
    return { ok: false, error: "invalid_output" };
  }

  if (status === "insufficient_evidence") {
    if (body.answer !== null && body.answer !== undefined) return { ok: false, error: "invalid_output" };
    if (citationIds.length > 0) return { ok: false, error: "invalid_output" };
    if (supplementaryAnswer) return { ok: false, error: "invalid_output" };
    return { ok: true, value: { status, answer: null, citationIds: [], supplementaryAnswer: null } };
  }

  if (typeof body.answer !== "string") return { ok: false, error: "invalid_output" };
  const answer = body.answer.trim();
  if (!answer || answer.length > TUTOR_AI_MAX_ANSWER_CHARS) return { ok: false, error: "invalid_output" };
  if (citationIds.length === 0 && !options?.allowEmptyCitations) return { ok: false, error: "invalid_output" };
  if (citationIds.length > 0 && options?.allowEmptyCitations) {
    // Supplementary calls must not invent citations.
    return { ok: false, error: "invalid_output" };
  }
  return {
    ok: true,
    value: {
      status,
      answer,
      citationIds,
      supplementaryAnswer: supplementaryAnswer ?? null,
    },
  };
}
