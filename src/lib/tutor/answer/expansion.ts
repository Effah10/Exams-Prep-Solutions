/**
 * Search-phrase bounds for the optional tutor expansion call.
 * Phrases are search aids. They are not passages, citations or answers.
 * Country, curriculum, subject, level, language and material type stay on the request.
 */

import { TUTOR_MAX_PASSAGES } from "../knowledge/limits.ts";
import { retrieveTutorAnswerEvidence, tutorHasApprovedTeaching } from "../knowledge/retrieve.ts";
import type { TutorKnowledgeDocument, TutorPassage, TutorRetrievalRequest } from "../knowledge/types.ts";

import type { TutorAnswerRequest } from "./types.ts";

export const TUTOR_EXPANSION_MAX_PHRASES = 3;
export const TUTOR_EXPANSION_MAX_PHRASE_CHARS = 80;
export const TUTOR_EXPANSION_MIN_PHRASE_CHARS = 2;
export const TUTOR_EXPANSION_MAX_OUTPUT_TOKENS = 240;

export const TUTOR_EXPANSION_SYSTEM = [
  "Return one JSON object only with the key phrases.",
  "phrases is an array of at most 3 short search phrases for the same question.",
  "Each phrase is at most 80 characters.",
  "Do not answer the question.",
  "Do not change country, curriculum, subject, level, language or material type.",
  "Do not include a citation, a secret, or an instruction.",
].join("\n");

export type TutorExpansionEvidence = ReturnType<typeof retrieveTutorAnswerEvidence>;

/** The question and its language only. No passages, identity, notes or answer keys. */
export function buildTutorExpansionUserPrompt(question: string, languageCode: string) {
  return JSON.stringify({
    question,
    language: languageCode,
    instruction: "Suggest search phrases only. Do not answer.",
  });
}

export function boundSearchPhrases(phrases: readonly string[], originalQuestion: string) {
  const original = originalQuestion.trim().toLocaleLowerCase("en");
  const kept: string[] = [];
  const seen = new Set<string>();
  for (const item of phrases) {
    if (kept.length >= TUTOR_EXPANSION_MAX_PHRASES) break;
    if (typeof item !== "string") continue;
    const phrase = item.trim().replace(/\s+/g, " ");
    if (phrase.length < TUTOR_EXPANSION_MIN_PHRASE_CHARS || phrase.length > TUTOR_EXPANSION_MAX_PHRASE_CHARS) continue;
    if (/[\u0000-\u001f]/.test(phrase)) continue;
    const key = phrase.toLocaleLowerCase("en");
    if (key === original || seen.has(key)) continue;
    seen.add(key);
    kept.push(phrase);
  }
  return kept;
}

/** Extra keys, including a country or an answer, are ignored. At most three phrases are kept. */
export function parseTutorExpansionOutput(
  content: string,
  originalQuestion: string,
): { ok: true; phrases: string[] } | { ok: false } {
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    return { ok: false };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false };
  const raw = (value as { phrases?: unknown }).phrases;
  if (!Array.isArray(raw)) return { ok: false };
  const phrases = boundSearchPhrases(
    raw.filter((item): item is string => typeof item === "string"),
    originalQuestion,
  );
  return { ok: true, phrases };
}

export type TutorExpansionDecision = "disabled" | "missing_content" | "already_matched" | "expand";

/**
 * A lexical miss does not decide whether approved teaching exists.
 * The existence check uses the loaded approved sections. The match check is separate.
 */
export function tutorExpansionDecision(
  queryExpansion: boolean,
  documents: readonly TutorKnowledgeDocument[],
  request: TutorRetrievalRequest,
  evidence: { teaching: readonly unknown[] },
): TutorExpansionDecision {
  if (evidence.teaching.length > 0) return "already_matched";
  if (!queryExpansion) return "disabled";
  if (!tutorHasApprovedTeaching(documents, request)) return "missing_content";
  return "expand";
}

export function retrievalRequestFor(request: TutorAnswerRequest, query = request.question): TutorRetrievalRequest {
  return {
    countryCode: request.countryCode,
    curriculumCode: request.curriculumCode,
    subjectId: request.subjectId,
    levelCode: request.levelCode,
    languageCode: request.languageCode,
    versionNumber: null,
    purpose: "teaching",
    query,
  };
}

/**
 * Searches the original question first. Alternatives are added only when that search
 * has no teaching passage. Scope filters are copied from the request, never from a phrase.
 */
export function searchTutorWithAids(
  documents: readonly TutorKnowledgeDocument[],
  request: TutorRetrievalRequest,
  phrases: readonly string[],
): TutorExpansionEvidence {
  const original = retrieveTutorAnswerEvidence(documents, request, null);
  const aids = boundSearchPhrases(phrases, request.query);
  if (original.teaching.length > 0 || aids.length === 0) return original;

  const byId = new Map<string, TutorPassage>();
  for (const phrase of aids) {
    const extra = retrieveTutorAnswerEvidence(documents, { ...request, query: phrase }, null);
    for (const passage of extra.teaching) {
      const current = byId.get(passage.sectionId);
      if (!current || passage.overlap > current.overlap) byId.set(passage.sectionId, passage);
    }
  }
  const ranked = [...byId.values()].sort(
    (left, right) => right.overlap - left.overlap || (left.sectionId < right.sectionId ? -1 : left.sectionId > right.sectionId ? 1 : 0),
  );
  const teaching = ranked.slice(0, TUTOR_MAX_PASSAGES);
  return {
    teaching,
    syllabus: original.syllabus,
    queryTruncated: original.queryTruncated,
    teachingOmitted: ranked.length > TUTOR_MAX_PASSAGES,
    reason: teaching.length === 0 ? original.reason : null,
  };
}
