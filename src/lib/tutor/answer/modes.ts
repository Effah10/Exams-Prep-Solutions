/**
 * Stage A answer-mode helpers. verified_external is reserved and never selected
 * unless a configured search actually returned evidence (not implemented here).
 *
 * Retrieval / expansion overlap establishes relevance only. source_supported is
 * assigned only after a local check that the answer's substantive wording is
 * present in the cited passages. That check does not prove factual accuracy.
 */

import { TUTOR_MIN_PASSAGE_OVERLAP } from "../knowledge/limits.ts";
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
export const TUTOR_SOURCE_RELEVANCE_MIN_OVERLAP = TUTOR_MIN_PASSAGE_OVERLAP;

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

/**
 * Off-subject checks for a manually selected subject. Marker lists stay topic-based;
 * IDs are optional fallbacks for fixture tests when no live catalog is passed.
 */
const SUBJECT_MARKERS: Record<string, { id?: string; slug: string; markers: string[] }> = {
  english: {
    id: "11111111-1111-4111-8111-111111111111",
    slug: "english-language",
    markers: ["english", "comprehension", "concord", "essay", "grammar", "letter", "literature", "summary", "lexis"],
  },
  mathematics: {
    id: "22222222-2222-4222-8222-222222222222",
    slug: "mathematics",
    markers: ["mathematics", "algebra", "geometry", "calculus", "trigonometry", "equation", "quadratic", "fraction"],
  },
  science: {
    id: "33333333-3333-4333-8333-333333333333",
    slug: "integrated-science",
    markers: ["biology", "photosynthesis", "respiration", "chemistry", "physics", "molecule", "force", "electricity", "krebs"],
  },
  social: {
    id: "44444444-4444-4444-8444-444444444444",
    slug: "social-studies",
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
  "use",
  "uses",
  "make",
  "makes",
  "made",
  "general",
  "briefly",
  "short",
  "students",
  "learner",
  "learners",
  // Light discourse connectives used when restating a supported rule.
  "because",
  "since",
  "therefore",
  "thus",
  "example",
  "examples",
  // Directive modality restatements of official "should" / "shall" / "must not" wording.
  "must",
  "shall",
  "should",
]);

/**
 * Claim grounding uses only the prompt/citation excerpt (`text`).
 * Full-section `supportText` is reserved for conflict checks and must not
 * silently ground claims the model was never shown.
 */
function claimCorpus(passages: readonly Pick<TutorPassage, "text" | "sectionLabel">[]): string {
  return passages.map((passage) => `${passage.sectionLabel}\n${passage.text}`).join("\n");
}

/** True when the answer token, or its simple singular/plural twin, appears in the notes. */
function answerTokenGrounded(token: string, passageTokens: Set<string>) {
  if (passageTokens.has(token)) return true;
  if (token.length >= 5 && token.endsWith("s") && !token.endsWith("ss") && passageTokens.has(token.slice(0, -1))) {
    return true;
  }
  if (passageTokens.has(`${token}s`)) return true;
  return false;
}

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

export function classifyTutorQuestion(
  question: string,
  subjectId: string,
  /** Optional live catalog so off-subject checks use record IDs, not fixture UUIDs alone. */
  subjects?: readonly { id: string; slug?: string }[],
): TutorQuestionKind {
  const text = question.trim();
  if (!text) return "unclear";
  if (EXAM_POLICY_PATTERNS.some((pattern) => pattern.test(text))) return "exam_policy";

  const tokens = new Set(tutorTokens(text));
  const selected = subjectId.toLocaleLowerCase("en");
  const selectedSlug = subjects?.find((subject) => subject.id.toLocaleLowerCase("en") === selected)?.slug?.toLocaleLowerCase("en");
  let bestOther = 0;
  let own = 0;
  for (const subject of Object.values(SUBJECT_MARKERS)) {
    const hits = subject.markers.filter((marker) => tokens.has(marker) || text.toLocaleLowerCase("en").includes(marker)).length;
    const isOwn =
      (subject.id != null && subject.id === selected) ||
      (selectedSlug != null && subject.slug === selectedSlug);
    if (isOwn) own = hits;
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
  const query = tutorQueryTokens(question);
  if (query.length === 0) return false;
  const needed = Math.min(TUTOR_SOURCE_RELEVANCE_MIN_OVERLAP, query.length);
  if (teaching.some((passage) => passage.overlap >= needed)) return true;
  let best = 0;
  for (const passage of teaching) {
    const hay = new Set([...tutorTokens(passage.text), ...tutorTokens(passage.sectionLabel)]);
    const overlap = query.filter((token) => hay.has(token)).length;
    if (overlap > best) best = overlap;
  }
  return best >= needed;
}

/** @deprecated Name kept for call sites; this is relevance only, not claim support. */
export function passagesSupportQuestion(question: string, teaching: readonly TutorPassage[]): boolean {
  return passagesRelevantToQuestion(question, teaching);
}

function contentTokens(text: string): string[] {
  return tutorTokens(text).filter((token) => token.length >= 4 && !ANSWER_FRAME_WORDS.has(token));
}

/**
 * Split a question into coarse parts so a one-sided note cannot cover a multipart ask.
 * Do not split on bare "/" or "and": those break slash-compounds (either/or) and
 * paired grammar topics (either/or and neither/nor), inventing false uncovered parts.
 */
export function splitTutorQuestionParts(question: string): string[] {
  const cleaned = question.trim();
  if (!cleaned) return [];
  const raw = cleaned
    .split(/\?(?=\s|$)|;+|\band\salso\b|\balso\b|\band\sthen\b|\bthen\b|(?:^|\n)\s*(?:\d+[.)]|[-*])\s+/i)
    .map((part) => part.trim())
    .filter((part) => contentTokens(part).length > 0);
  return raw.length > 1 ? raw : [cleaned];
}

/**
 * When citations are cleared, drop wording that attributes the explanation to an
 * approved manual or notes. Keeps the educational content; removes unvalidated sourcing claims.
 */
export function stripUnvalidatedApprovedSourceAttribution(answer: string): string {
  const trimmed = answer.trim();
  if (!trimmed) return trimmed;
  let text = trimmed
    .replace(/\bthe\s+manual(?:'s)?\s+worked\s+example\s+is\b/gi, "A worked example is")
    .replace(/\ba\s+manual(?:'s)?\s+worked\s+example\s+is\b/gi, "A worked example is")
    .replace(/\b(?:according\s+to|from|in)\s+the\s+approved\s+(?:english\s+)?(?:teaching\s+)?(?:manual|notes?|passages?|sources?)\b/gi, "")
    .replace(/\bthe\s+approved\s+(?:english\s+)?(?:teaching\s+)?(?:manual|notes?|passages?|sources?)\b/gi, "study material")
    .replace(/\b(?:the\s+)?(?:english\s+)?(?:teaching\s+)?manual(?:'s)?\s+(?=worked\s+example)/gi, "a ")
    .replace(/\b(?:the\s+)?(?:teaching\s+)?manual\s+(?:states?|says|shows|explains|warns|advises)\b/gi, "one explanation")
    .replace(/\bfrom\s+the\s+(?:teaching\s+)?manual\b/gi, "")
    .replace(/\bin\s+the\s+(?:teaching\s+)?manual\b/gi, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([,.;:])/g, "$1")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .replace(/\s{2,}/g, " ")
    .trim();
  // If scrubbing left a dangling source claim token, drop remaining isolated "manual" attributions.
  if (/\bmanual\b/i.test(text) && !/\bworked\s+example\b/i.test(text)) {
    text = text.replace(/\b(?:the\s+)?(?:approved\s+)?(?:english\s+)?(?:teaching\s+)?manual(?:'s)?\b/gi, "study material");
    text = text.replace(/[ \t]{2,}/g, " ").replace(/\s+([,.;:])/g, "$1").trim();
  }
  return text.length > 0 ? text : trimmed;
}

/** Bounded grounding demotion diagnostics. No secrets, student ids, or passage bodies. */
export type TutorGroundingDiagnostics = {
  stage: "source_path";
  modelCitationCount: number;
  validatedCitationCount: number;
  claimLevel: TutorClaimSupportLevel | null;
  unsupportedTokenCount: number;
  /** Cap sample size so logs stay small. */
  unsupportedTokenSample: string[];
  uncoveredPartCount: number;
  conflict: boolean;
  demotionReason: "conflict" | "claim_partial" | "claim_none" | "empty_citations" | null;
};

export function buildTutorGroundingDiagnostics(input: {
  modelCitationCount: number;
  validatedCitationCount: number;
  claimSupport: TutorClaimSupportAssessment | null;
  conflict: boolean;
  demoted: boolean;
}): TutorGroundingDiagnostics {
  const unsupported = input.claimSupport?.unsupportedAnswerTokens ?? [];
  let demotionReason: TutorGroundingDiagnostics["demotionReason"] = null;
  if (input.demoted) {
    if (input.conflict) demotionReason = "conflict";
    else if (input.validatedCitationCount === 0) demotionReason = "empty_citations";
    else if (input.claimSupport?.level === "partial") demotionReason = "claim_partial";
    else demotionReason = "claim_none";
  }
  return {
    stage: "source_path",
    modelCitationCount: input.modelCitationCount,
    validatedCitationCount: input.validatedCitationCount,
    claimLevel: input.claimSupport?.level ?? null,
    unsupportedTokenCount: unsupported.length,
    unsupportedTokenSample: unsupported.slice(0, 8),
    uncoveredPartCount: input.claimSupport?.uncoveredQuestionParts.length ?? 0,
    conflict: input.conflict,
    demotionReason,
  };
}

export function logTutorGroundingDiagnostics(diagnostics: TutorGroundingDiagnostics) {
  console.info("[tutor-grounding]", JSON.stringify(diagnostics));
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

  const passageTokens = new Set(tutorTokens(claimCorpus(citedPassages)));
  const answerTokens = contentTokens(answer);
  const answerTokenSet = new Set(answerTokens);
  const unsupportedAnswerTokens = answerTokens.filter((token) => !answerTokenGrounded(token, passageTokens));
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
          const passageHits = partTokens.filter((token) => answerTokenGrounded(token, passageTokens)).length;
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

/** Practice / worked-example pages often share little wording with the rule page without disagreeing. */
function looksLikeExercisePassage(passage: TutorPassage): boolean {
  const haystack = `${passage.sectionLabel}\n${passage.supportText ?? passage.text}`.toLocaleLowerCase("en");
  return (
    /\bworked\s+examples?\b/.test(haystack) ||
    /\bpractice\s+questions?\b/.test(haystack) ||
    /\boriginal\s+practice\b/.test(haystack) ||
    /\bchoose\s+the\s+correct\b/.test(haystack) ||
    /\bexercise\s+\d+\b/.test(haystack) ||
    /\btry\s+these\b/.test(haystack)
  );
}

function passageContentTokenSets(left: TutorPassage, right: TutorPassage) {
  return {
    left: new Set(contentTokens(left.supportText ?? left.text)),
    right: new Set(contentTokens(right.supportText ?? right.text)),
  };
}

function passageContentJaccard(left: TutorPassage, right: TutorPassage): number {
  const { left: leftTokens, right: rightTokens } = passageContentTokenSets(left, right);
  if (leftTokens.size === 0 || rightTokens.size === 0) return 1;
  let shared = 0;
  for (const token of leftTokens) if (rightTokens.has(token)) shared += 1;
  const union = leftTokens.size + rightTokens.size - shared;
  return union === 0 ? 1 : shared / union;
}

function sharedContentTokenCount(left: TutorPassage, right: TutorPassage): number {
  const { left: leftTokens, right: rightTokens } = passageContentTokenSets(left, right);
  let shared = 0;
  for (const token of leftTokens) if (rightTokens.has(token)) shared += 1;
  return shared;
}

/**
 * Two relevant approved excerpts that share almost no content wording may disagree.
 * Flag for review; never auto-edit sources or claim a conclusive error.
 *
 * Contenders include the peak retrieval band and passages one point below when they
 * were retrieved for the model. Exact peak alone must not hide a near-peak contradiction.
 * Compatible rule-vs-practice pages may share little overall wording; they are exempted
 * only when one side is exercise-like and they still share substantive content tokens.
 * A contradictory “worked example” label alone does not exempt a conflict.
 * Prefer revision bodies (`supportText`) when the search RPC supplied them.
 */
export function suspectTeachingConflict(teaching: readonly TutorPassage[]): boolean {
  if (teaching.length < 2) return false;
  let peak = 0;
  for (const passage of teaching) {
    if (passage.overlap > peak) peak = passage.overlap;
  }
  if (peak < TUTOR_SOURCE_RELEVANCE_MIN_OVERLAP) return false;
  const floor = Math.max(peak - 1, TUTOR_SOURCE_RELEVANCE_MIN_OVERLAP);
  const contenders = teaching.filter((passage) => passage.overlap >= floor);
  if (contenders.length < 2) return false;
  for (let i = 0; i < contenders.length; i += 1) {
    for (let j = i + 1; j < contenders.length; j += 1) {
      const first = contenders[i]!;
      const second = contenders[j]!;
      const jaccard = passageContentJaccard(first, second);
      if (jaccard >= 0.18) continue;
      const exercisePair = looksLikeExercisePassage(first) || looksLikeExercisePassage(second);
      // Label alone is not enough: contradictory practice must still be assessed.
      if (exercisePair && sharedContentTokenCount(first, second) >= 3) continue;
      return true;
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
