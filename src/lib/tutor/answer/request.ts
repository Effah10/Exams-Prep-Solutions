import { TUTOR_LANGUAGE_CODES } from "../knowledge/limits.ts";

import { TUTOR_AI_MAX_QUESTION_CHARS } from "./config.ts";
import type { TutorAnswerRequest } from "./types.ts";

export function parseTutorAnswerRequest(input: unknown):
  | { ok: true; value: TutorAnswerRequest }
  | { ok: false; code: "invalid_scope" | "empty_question" | "question_too_long" } {
  if (!input || typeof input !== "object") return { ok: false, code: "invalid_scope" };
  const body = input as Record<string, unknown>;
  const countryCode = typeof body.countryCode === "string" ? body.countryCode.trim().toUpperCase() : "";
  const curriculumCode = typeof body.curriculumCode === "string" ? body.curriculumCode.trim().toLowerCase() : "";
  const subjectId = typeof body.subjectId === "string" ? body.subjectId.trim() : "";
  const levelCode = typeof body.levelCode === "string" ? body.levelCode.trim().toLowerCase() : "";
  const languageCode = typeof body.languageCode === "string" ? body.languageCode.trim().toLowerCase() : "";
  const question = typeof body.question === "string" ? body.question.trim() : "";
  const operationId = typeof body.operationId === "string" ? body.operationId.trim() : "";

  if (!/^[A-Z]{2}$/.test(countryCode)) return { ok: false, code: "invalid_scope" };
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(curriculumCode)) return { ok: false, code: "invalid_scope" };
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(subjectId)) {
    return { ok: false, code: "invalid_scope" };
  }
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(levelCode)) return { ok: false, code: "invalid_scope" };
  if (!(TUTOR_LANGUAGE_CODES as readonly string[]).includes(languageCode)) return { ok: false, code: "invalid_scope" };
  if (!question) return { ok: false, code: "empty_question" };
  if (question.length > TUTOR_AI_MAX_QUESTION_CHARS) return { ok: false, code: "question_too_long" };
  if (operationId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(operationId)) {
    return { ok: false, code: "invalid_scope" };
  }

  return {
    ok: true,
    value: { countryCode, curriculumCode, subjectId, levelCode, languageCode, question, operationId: operationId || null },
  };
}
