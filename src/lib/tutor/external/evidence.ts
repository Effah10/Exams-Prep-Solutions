/**
 * External evidence checks. Snippets are discovery only.
 * verified_external requires enough retrieved page context to support claims,
 * with period, negation and conflict checks. This is not factual accuracy proof.
 */

import { tutorTokens } from "../knowledge/retrieve.ts";
import { buildQuestionRelevantExcerpt, citationFromExcerpt, stripPdfExtractionMarkers } from "./citation.ts";
import { isCurriculumOnlyUrl, isExamAuthorityUrl } from "./policy.ts";
import { pageHasBlockingNegation, pageSupportsExaminationPeriod } from "./period.ts";
import type { TutorExamScope, TutorExternalCitation, TutorExternalSearchHit } from "./types.ts";
import { TUTOR_EXTERNAL_MIN_CONTENT_CHARS } from "./types.ts";

const FRAME = new Set(["approved", "official", "regulation", "regulations", "candidate", "candidates", "examination", "waec", "ghana"]);

function contentTokens(text: string) {
  return tutorTokens(text).filter((token) => token.length >= 4 && !FRAME.has(token));
}

/** @deprecated Prefer buildQuestionRelevantExcerpt; kept for call sites that need a plain evidence string. */
export function selectQuestionRelevantExcerpt(text: string, question: string, maxChars = 700): string {
  return buildQuestionRelevantExcerpt(text, question, maxChars).evidenceText;
}

export type ExternalEvidenceAssessment = {
  level: "full" | "partial" | "none" | "conflict" | "wrong_period" | "curriculum_only";
  citations: TutorExternalCitation[];
  unsupportedAnswerTokens: string[];
};

/** Page body only. Snippets and provider summaries are discovery material. */
function usableText(hit: TutorExternalSearchHit) {
  return (hit.content || "").trim();
}

function isPdfHit(hit: TutorExternalSearchHit) {
  try {
    return /\.pdf(?:\?|$)/i.test(new URL(hit.url).pathname);
  } catch {
    return false;
  }
}

/**
 * Category/listing HTML is useful for discovery and period hints, but once an official
 * registration PDF for the sitting is in hand it is the evidence source. Mixing listing
 * copy with the manual falsely trips allow/deny conflict checks.
 */
export function selectEvidenceBodies(periodOkWithBody: readonly TutorExternalSearchHit[]): TutorExternalSearchHit[] {
  const pdfs = periodOkWithBody.filter(isPdfHit);
  return pdfs.length > 0 ? [...pdfs] : [...periodOkWithBody];
}

export function filterAuthorityHits(hits: readonly TutorExternalSearchHit[], countryCode: string): TutorExternalSearchHit[] {
  return hits.filter((hit) => isExamAuthorityUrl(hit.url, countryCode) && !isCurriculumOnlyUrl(hit.url));
}

export function assessExternalEvidence(input: {
  question: string;
  answer: string;
  scope: TutorExamScope;
  hits: readonly TutorExternalSearchHit[];
  retrievedAt?: string;
}): ExternalEvidenceAssessment {
  const retrievedAt = input.retrievedAt ?? new Date().toISOString();
  const authority = filterAuthorityHits(input.hits, input.scope.countryCode);
  if (authority.length === 0) {
    if (input.hits.some((hit) => isCurriculumOnlyUrl(hit.url))) {
      return { level: "curriculum_only", citations: [], unsupportedAnswerTokens: [] };
    }
    return { level: "none", citations: [], unsupportedAnswerTokens: [] };
  }

  if (input.scope.examinationPeriod == null) {
    return { level: "wrong_period", citations: [], unsupportedAnswerTokens: [] };
  }

  // Period must be supported by fetched page body (and title), never discovery snippets alone.
  const periodOk = authority.filter((hit) => {
    const text = `${hit.title}\n${stripPdfExtractionMarkers(usableText(hit))}`;
    return usableText(hit).length > 0 && pageSupportsExaminationPeriod(text, input.scope.examinationPeriod!);
  });
  if (periodOk.length === 0) {
    return { level: "wrong_period", citations: [], unsupportedAnswerTokens: [] };
  }

  const withBody = periodOk.filter((hit) => stripPdfExtractionMarkers(usableText(hit)).length >= TUTOR_EXTERNAL_MIN_CONTENT_CHARS);
  if (withBody.length === 0) {
    // Snippets / summaries alone are discovery material — not verified_external.
    return { level: "partial", citations: [], unsupportedAnswerTokens: [] };
  }

  const evidenceHits = selectEvidenceBodies(withBody);

  if (evidenceHits.some((hit) => pageHasBlockingNegation(stripPdfExtractionMarkers(usableText(hit)))) && evidenceHits.length >= 2) {
    const polarities = evidenceHits.map((hit) =>
      /not allowed|are allowed|must|must not/i.test(stripPdfExtractionMarkers(usableText(hit))),
    );
    if (polarities.includes(true)) {
      // Conflicting directive language across official pages → do not claim verified_external.
      const left = contentTokens(stripPdfExtractionMarkers(usableText(evidenceHits[0]!)));
      const right = contentTokens(stripPdfExtractionMarkers(usableText(evidenceHits[1]!)));
      const leftSet = new Set(left);
      let shared = 0;
      for (const token of right) if (leftSet.has(token)) shared += 1;
      const union = left.length + right.length - shared || 1;
      if (
        shared / union < 0.35 &&
        /not allowed|are allowed|must not|must /.test(
          stripPdfExtractionMarkers(usableText(evidenceHits[0]!)) + stripPdfExtractionMarkers(usableText(evidenceHits[1]!)),
        )
      ) {
        return { level: "conflict", citations: [], unsupportedAnswerTokens: [] };
      }
    }
  }

  // Explicit conflict outcome from contradictory allow/not-allow pairs — before grounding.
  if (evidenceHits.length >= 2) {
    const joined = evidenceHits.map((hit) => stripPdfExtractionMarkers(usableText(hit)).toLocaleLowerCase("en"));
    const allow = joined.some((text) => /\bare allowed\b/.test(text) || /\bis allowed\b/.test(text));
    const deny = joined.some((text) => /\bnot allowed\b/.test(text) || /\bare not allowed\b/.test(text));
    if (allow && deny) return { level: "conflict", citations: [], unsupportedAnswerTokens: [] };
  }

  const passageText = evidenceHits.map((hit) => stripPdfExtractionMarkers(usableText(hit))).join("\n");
  const passageTokens = new Set(contentTokens(passageText));
  const answerTokens = contentTokens(input.answer);
  const unsupportedAnswerTokens = answerTokens.filter((token) => !passageTokens.has(token));
  const groundedRatio = answerTokens.length === 0 ? 0 : (answerTokens.length - unsupportedAnswerTokens.length) / answerTokens.length;

  // When assessing provisional evidence text (search stage), empty unsupported set with body is enough.
  if (answerTokens.length === 0) {
    return { level: "none", citations: [], unsupportedAnswerTokens };
  }
  if (groundedRatio < 0.75 || unsupportedAnswerTokens.length >= 3) {
    return { level: "none", citations: [], unsupportedAnswerTokens };
  }

  const citations: TutorExternalCitation[] = evidenceHits.slice(0, 3).map((hit) => {
    const built = buildQuestionRelevantExcerpt(usableText(hit), input.question, 700);
    return citationFromExcerpt({
      url: hit.url,
      host: safeHost(hit.url),
      publishedAt: hit.publishedAt,
      retrievedAt,
      built,
      fallbackTitle: hit.title || hit.url,
    });
  });

  if (unsupportedAnswerTokens.length > 0) {
    return { level: "partial", citations: [], unsupportedAnswerTokens };
  }
  return { level: "full", citations, unsupportedAnswerTokens };
}

function safeHost(url: string) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}
