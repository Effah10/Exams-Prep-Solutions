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

export type TutorAnswerParseFailure = {
  ok: false;
  error: "invalid_output";
  reason: string;
};

export type TutorAnswerParseSuccess = {
  ok: true;
  value: TutorAnswerModelPayload;
};

/**
 * Accepts only structured JSON that cites supplied passage IDs (or none for supplementary).
 * Supplementary mode never invents citations: missing or non-empty citationIds are normalised to [].
 */
export function parseTutorAnswerModelOutput(
  raw: string,
  allowedIds: readonly string[],
  options?: { allowEmptyCitations?: boolean },
): TutorAnswerParseSuccess | TutorAnswerParseFailure {
  const allowEmpty = options?.allowEmptyCitations === true;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: "invalid_output", reason: "json_parse" };
  }
  const body = asObject(parsed);
  if (!body) return { ok: false, error: "invalid_output", reason: "not_object" };

  const status = body.status;
  if (status !== "answered" && status !== "insufficient_evidence") {
    return { ok: false, error: "invalid_output", reason: "bad_status" };
  }

  const allowed = new Set(allowedIds);
  const rawIds = body.citationIds;
  let citationIds: string[] = [];

  if (allowEmpty) {
    // Supplementary answers must not claim passages. Omitted or invented ids are discarded, not kept.
    if (rawIds !== undefined && rawIds !== null && !Array.isArray(rawIds)) {
      return { ok: false, error: "invalid_output", reason: "citations_not_array" };
    }
    citationIds = [];
  } else {
    if (!Array.isArray(rawIds) || rawIds.length > Math.max(allowedIds.length, 0)) {
      return { ok: false, error: "invalid_output", reason: "citations_out_of_range" };
    }
    for (const id of rawIds) {
      if (typeof id !== "string" || !allowed.has(id) || citationIds.includes(id)) {
        return { ok: false, error: "invalid_output", reason: "citation_not_allowed" };
      }
      citationIds.push(id);
    }
  }

  const supplementaryAnswer = optionalSupplementary(body.supplementaryAnswer);
  if (body.supplementaryAnswer !== undefined && supplementaryAnswer === undefined) {
    return { ok: false, error: "invalid_output", reason: "bad_supplementary" };
  }

  if (status === "insufficient_evidence") {
    if (body.answer !== null && body.answer !== undefined) {
      return { ok: false, error: "invalid_output", reason: "insufficient_with_answer" };
    }
    if (citationIds.length > 0) return { ok: false, error: "invalid_output", reason: "insufficient_with_citations" };
    if (supplementaryAnswer) return { ok: false, error: "invalid_output", reason: "insufficient_with_supplementary" };
    return { ok: true, value: { status, answer: null, citationIds: [], supplementaryAnswer: null } };
  }

  if (typeof body.answer !== "string") return { ok: false, error: "invalid_output", reason: "answer_not_string" };
  const answer = body.answer.trim();
  if (!answer || answer.length > TUTOR_AI_MAX_ANSWER_CHARS) {
    return { ok: false, error: "invalid_output", reason: "answer_empty_or_too_long" };
  }
  if (citationIds.length === 0 && !allowEmpty) {
    return { ok: false, error: "invalid_output", reason: "citations_required" };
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
