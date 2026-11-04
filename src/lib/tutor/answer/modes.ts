/**
 * Stage A answer-mode helpers. verified_external is reserved and never selected
 * unless a configured search actually returned evidence (not implemented here).
 *
 * Retrieval / expansion overlap establishes relevance only. source_supported is
 * assigned only after a local check that the answer's substantive wording is
 * present in the cited passages. That check does not prove factual accuracy.
 */

import { tutorQueryTokens, tutorTokens } from "../knowledge/retrieve.ts";
import type { TutorPassage } from "../knowledge/types.ts";

export const TUTOR_ANSWER_MODES = [
  "source_supported",
  "supplementary_explanation",
  "verified_external",
  "insufficient_evidence",
] as const;

export type TutorAnswerMode = (typeof TUTOR_ANSWER_MODES)[number];

export type TutorQuestionKind = "learning" | "exam_policy" | "off_subject" | "unclear";

/** Minimum shared query tokens before a retrieved teaching passage counts as relevant. */
export const TUTOR_SOURCE_RELEVANCE_MIN_OVERLAP = 2;

/** @deprecated Use TUTOR_SOURCE_RELEVANCE_MIN_OVERLAP. Overlap alone never proves support. */
export const TUTOR_SOURCE_SUPPORT_MIN_OVERLAP = TUTOR_SOURCE_RELEVANCE_MIN_OVERLAP;

/** Minimum share of answer content tokens that must appear in cited passages for full support. */
export const TUTOR_CLAIM_SUPPORT_MIN_RATIO = 0.75;

/** Local grounding limitation. Never claim this check proves correctness. */
export const TUTOR_CLAIM_SUPPORT_LIMITATION =
  "Automated wording checks look for overlap with cited passages only. They do not guarantee factual accuracy.";

const EXAM_POLICY_PATTERNS = [
  /\bmarking\s+(scheme|policy|guide|point)/i,
  /\bofficial\s+(marking|waec|wassce|bece|examination|exam|rules?|regulations?)\b/i,
  /\bprescribed\s+texts?\b/i,
  /\bexamination\s+(rule|rules|regulation|regulations|policy|policies|hall)\b/i,
  /\bexam(ination)?\s+hall\b/i,
  /\b(waec|wassce|bece)\s+(says|require|requires|regulation|regulations|rule|rules)\b/i,
  /\b(official|current)\s+(exam(ination)?\s+)?(rule|rules|regulation|regulations)\b/i,
  /\bcurrent\s+exam(ination)?\s+rule/i,
  /\bsyllabus\s+says\s+students\s+must\b/i,
  /\b(mobile\s+phones?|cell\s+phones?|calculators?)\b.*\b(examination|exam)\b/i,
  /\b(examination|exam)\b.*\b(mobile\s+phones?|cell\s+phones?|calculators?)\b/i,
];

const SUBJECT_MARKERS: Record<string, { id: string; markers: string[] }> = {
  english: {
    id: "11111111-1111-4111-8111-111111111111",
    markers: ["english", "comprehension", "concord", "essay", "grammar", "letter", "literature", "summary", "lexis"],
  },
  mathematics: {
    id: "22222222-2222-4222-8222-222222222222",
    markers: ["mathematics", "algebra", "geometry", "calculus", "trigonometry", "equation", "quadratic", "fraction"],
  },
  science: {
    id: "33333333-3333-4333-8333-333333333333",
    markers: ["biology", "photosynthesis", "respiration", "chemistry", "physics", "molecule", "force", "electricity", "krebs"],
  },
  social: {
    id: "44444444-4444-4444-8444-444444444444",
    markers: ["citizenship", "democracy", "constitution", "governance", "culture", "environment", "population"],
  },
};

/** Generic framing words that may appear in answers without being passage-backed claims. */
const ANSWER_FRAME_WORDS = new Set([
  "approved",
  "note",
  "notes",
  "passage",
  "passages",
  "explain",
  "explained",
  "explanation",
  "means",
  "called",
  "using",
  "used",
  "make",
  "makes",
  "made",
  "general",
  "briefly",
  "short",
  "students",
  "learner",
  "learners",
  // Directive modality restatements of official "should" / "shall" / "must not" wording.
  "must",
  "shall",
  "should",
]);

export type TutorExternalSearchState = {
  enabled: boolean;
  retrievedEvidence: boolean;
};

/** Stage A keeps server search off. A future stage must pass real retrieval before this mode is legal. */
export const TUTOR_EXTERNAL_SEARCH_DISABLED: TutorExternalSearchState = {
  enabled: false,
  retrievedEvidence: false,
};

export function canReturnVerifiedExternal(search: TutorExternalSearchState): boolean {
  return search.enabled === true && search.retrievedEvidence === true;
}

export function classifyTutorQuestion(question: string, subjectId: string): TutorQuestionKind {
  const text = question.trim();
  if (!text) return "unclear";
  if (EXAM_POLICY_PATTERNS.some((pattern) => pattern.test(text))) return "exam_policy";

  const tokens = new Set(tutorTokens(text));
  let bestOther = 0;
  let own = 0;
  for (const subject of Object.values(SUBJECT_MARKERS)) {
    const hits = subject.markers.filter((marker) => tokens.has(marker) || text.toLocaleLowerCase("en").includes(marker)).length;
    if (subject.id === subjectId.toLocaleLowerCase("en")) own = hits;
    else if (hits > bestOther) bestOther = hits;
  }
  if (bestOther >= 2 && bestOther > own) return "off_subject";
  return "learning";
}

/**
 * Relevance only: enough shared wording (or retrieval overlap) to attempt a source path.
 * Never treat this as proof that an answer is source_supported.
 */
export function passagesRelevantToQuestion(question: string, teaching: readonly TutorPassage[]): boolean {
  if (teaching.length === 0) return false;
  if (teaching.some((passage) => passage.overlap >= TUTOR_SOURCE_RELEVANCE_MIN_OVERLAP)) return true;
  const query = tutorQueryTokens(question);
  if (query.length === 0) return false;
  let best = 0;
  for (const passage of teaching) {
    const hay = new Set([...tutorTokens(passage.text), ...tutorTokens(passage.sectionLabel)]);
    const overlap = query.filter((token) => hay.has(token)).length;
    if (overlap > best) best = overlap;
  }
  return best >= TUTOR_SOURCE_RELEVANCE_MIN_OVERLAP;
}

/** @deprecated Name kept for call sites; this is relevance only, not claim support. */
export function passagesSupportQuestion(question: string, teaching: readonly TutorPassage[]): boolean {
  return passagesRelevantToQuestion(question, teaching);
}

function contentTokens(text: string): string[] {
  return tutorTokens(text).filter((token) => token.length >= 4 && !ANSWER_FRAME_WORDS.has(token));
}

function passageTokenSet(passages: readonly Pick<TutorPassage, "text" | "sectionLabel">[]): Set<string> {
  const tokens = new Set<string>();
  for (const passage of passages) {
    for (const token of tutorTokens(passage.text)) tokens.add(token);
    for (const token of tutorTokens(passage.sectionLabel)) tokens.add(token);
  }
  return tokens;
}

/** Split a question into coarse parts so a one-sided note cannot cover a multipart ask. */
export function splitTutorQuestionParts(question: string): string[] {
  const cleaned = question.trim();
  if (!cleaned) return [];
  const raw = cleaned
    .split(/\?(?=\s|$)|;+|\/|\band\b|\balso\b|\bthen\b|(?:^|\n)\s*(?:\d+[.)]|[-*])\s+/i)
    .map((part) => part.trim())
    .filter((part) => contentTokens(part).length > 0);
  return raw.length > 1 ? raw : [cleaned];
}

export type TutorClaimSupportLevel = "full" | "partial" | "none";

export type TutorClaimSupportAssessment = {
  level: TutorClaimSupportLevel;
  /** Answer content tokens missing from cited passages. */
  unsupportedAnswerTokens: string[];
  /** Question parts with little or no coverage in cited passages. */
  uncoveredQuestionParts: string[];
};

/**
 * Local, conservative check: do the cited passages contain the answer's substantive wording,
 * and do they cover each asked part? This is not a factual-accuracy guarantee.
 */
export function assessAnswerClaimSupport(
  question: string,
  answer: string,
  citedPassages: readonly Pick<TutorPassage, "text" | "sectionLabel">[],
): TutorClaimSupportAssessment {
  if (!answer.trim() || citedPassages.length === 0) {
    return { level: "none", unsupportedAnswerTokens: [], uncoveredQuestionParts: splitTutorQuestionParts(question) };
  }

  const passageTokens = passageTokenSet(citedPassages);
  const answerTokens = contentTokens(answer);
  const answerTokenSet = new Set(answerTokens);
  const unsupportedAnswerTokens = answerTokens.filter((token) => !passageTokens.has(token));
  const grounded = answerTokens.length - unsupportedAnswerTokens.length;
  const groundedRatio = answerTokens.length === 0 ? 0 : grounded / answerTokens.length;

  const parts = splitTutorQuestionParts(question);
  // Multipart only: a single paraphrase may share no surface tokens with the passage.
  // Source support still requires the answer wording itself to be grounded above.
  const uncoveredQuestionParts =
    parts.length <= 1
      ? []
      : parts.filter((part) => {
          const partTokens = contentTokens(part);
          if (partTokens.length === 0) return false;
          const passageHits = partTokens.filter((token) => passageTokens.has(token)).length;
          if (passageHits >= Math.min(2, partTokens.length)) return false;
          const answerHits = partTokens.filter((token) => answerTokenSet.has(token)).length;
          // Asked part is missing from the notes and not answered with grounded wording.
          return answerHits === 0 || passageHits === 0;
        });

  if (answerTokens.length === 0 || groundedRatio < TUTOR_CLAIM_SUPPORT_MIN_RATIO || unsupportedAnswerTokens.length >= 3) {
    return { level: "none", unsupportedAnswerTokens, uncoveredQuestionParts };
  }
  if (uncoveredQuestionParts.length > 0 || unsupportedAnswerTokens.length > 0) {
    return { level: "partial", unsupportedAnswerTokens, uncoveredQuestionParts };
  }
  return { level: "full", unsupportedAnswerTokens, uncoveredQuestionParts };
}

/**
 * Two relevant approved excerpts that share almost no content wording may disagree.
 * Flag for review; never auto-edit sources or claim a conclusive error.
 */
export function suspectTeachingConflict(teaching: readonly TutorPassage[]): boolean {
  if (teaching.length < 2) return false;
  for (let i = 0; i < teaching.length; i += 1) {
    for (let j = i + 1; j < teaching.length; j += 1) {
      const first = teaching[i];
      const second = teaching[j];
      if (first.overlap <= 0 || second.overlap <= 0) continue;
      const left = new Set(contentTokens(first.text));
      const right = new Set(contentTokens(second.text));
      if (left.size === 0 || right.size === 0) continue;
      let shared = 0;
      for (const token of left) if (right.has(token)) shared += 1;
      const union = left.size + right.size - shared;
      const jaccard = union === 0 ? 1 : shared / union;
      // Low content overlap between two query-relevant hits is treated as a suspected conflict.
      if (jaccard < 0.18) return true;
    }
  }
  return false;
}

export function resolveTutorAnswerMode(input: {
  status: "answered" | "insufficient_evidence";
  citationCount: number;
  usedSupplementary: boolean;
  /** True only when assessAnswerClaimSupport returned full support. */
  claimsSupported?: boolean;
  externalCitationCount?: number;
  externalSearch?: TutorExternalSearchState;
}): TutorAnswerMode {
  if (input.status === "insufficient_evidence") return "insufficient_evidence";
  const externalOk =
    (input.externalCitationCount ?? 0) > 0 && canReturnVerifiedExternal(input.externalSearch ?? TUTOR_EXTERNAL_SEARCH_DISABLED);
  if (externalOk && input.claimsSupported === true && !input.usedSupplementary) return "verified_external";
  if (input.usedSupplementary && input.citationCount === 0 && (input.externalCitationCount ?? 0) === 0) {
    return "supplementary_explanation";
  }
  if (input.citationCount > 0 && input.claimsSupported === true && !input.usedSupplementary) return "source_supported";
  if (input.citationCount > 0 && input.claimsSupported === true && input.usedSupplementary) return "source_supported";
  if (input.citationCount > 0 && input.claimsSupported !== true) {
    return input.usedSupplementary ? "supplementary_explanation" : "insufficient_evidence";
  }
  return "insufficient_evidence";
}

export function answerModeFromStored(input: {
  answerStatus: "answered" | "insufficient_evidence" | null;
  citationCount: number;
  externalCitationCount?: number;
}): TutorAnswerMode {
  if (input.answerStatus === "insufficient_evidence") return "insufficient_evidence";
  if (input.answerStatus === "answered" && (input.externalCitationCount ?? 0) > 0) return "verified_external";
  if (input.answerStatus === "answered" && input.citationCount > 0) return "source_supported";
  if (input.answerStatus === "answered" && input.citationCount === 0) return "supplementary_explanation";
  return "insufficient_evidence";
}
