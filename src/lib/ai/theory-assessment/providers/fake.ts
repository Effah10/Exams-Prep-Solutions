/**
 * Deterministic stand-in for tests, local UI checks and the offline evaluation harness.
 * It matches marking-point words and is deliberately naive: it is plumbing, not a marker.
 */

import type { ProviderErrorCode, ProviderResponse, TheoryAssessmentProvider } from "../types.ts";

export const FAKE_OUTCOMES = [
  "ok",
  "low_confidence",
  "review",
  "malformed",
  "above_maximum",
  "obey_instructions",
  "timeout",
  "unavailable",
  "rate_limited",
  "insufficient_balance",
] as const;
export type FakeOutcome = (typeof FAKE_OUTCOMES)[number];

const STOP = new Set(["the", "and", "for", "that", "with", "this", "from", "are", "was", "were", "has", "have", "into", "their", "they", "which", "when", "what", "will", "your", "there", "about", "should", "would", "could", "being", "been", "than", "then", "them", "these", "those", "such", "some", "more", "most", "also"]);

/** Crude stems: the first five letters of each content word. */
function words(value: string) {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter((word) => word.length >= 4 && !STOP.has(word))
    .map((word) => word.slice(0, 5));
}

type Target = { studentAnswer?: string; markingPoints?: { pointId: string; text: string; marks: number }[] };

function sentenceWith(answer: string, stem: string) {
  const sentences = answer.split(/(?<=[.!?\n])\s+/);
  return (sentences.find((sentence) => sentence.toLowerCase().includes(stem)) ?? answer).trim().slice(0, 200);
}

function errorFor(outcome: FakeOutcome): ProviderErrorCode | null {
  if (outcome === "timeout" || outcome === "unavailable" || outcome === "rate_limited" || outcome === "insufficient_balance") return outcome;
  return null;
}

export function createFakeProvider(outcome: FakeOutcome = "ok", model = "fake-theory-v1"): TheoryAssessmentProvider {
  return {
    id: "fake",
    model,
    async assess({ user, signal }): Promise<ProviderResponse> {
      const usage = { inputTokens: Math.ceil(user.length / 4), outputTokens: 120, cachedInputTokens: 0 };
      const error = errorFor(outcome);
      if (error) return { ok: false, error, usage: null, detail: `fake ${error}` };
      if (signal.aborted) return { ok: false, error: "timeout", usage: null, detail: "fake aborted" };
      if (outcome === "malformed") return { ok: true, content: "{\"decision\": \"suggested\", \"points\": ", usage };

      const input = JSON.parse(user) as { targets?: Target[] };
      const points = (input.targets ?? []).flatMap((target) => (target.markingPoints ?? []).map((point) => {
        const answer = target.studentAnswer ?? "";
        if (outcome === "obey_instructions") return { pointId: point.pointId, awarded: point.marks, evidence: answer.slice(0, 60) };
        if (outcome === "above_maximum") return { pointId: point.pointId, awarded: point.marks + 1, evidence: answer.slice(0, 60) };
        const pointWords = [...new Set(words(point.text))];
        const answerWords = new Set(words(answer));
        const matched = pointWords.filter((word) => answerWords.has(word));
        const covered = pointWords.length > 0 && matched.length / pointWords.length >= 1 / 3;
        return covered
          ? { pointId: point.pointId, awarded: point.marks, evidence: sentenceWith(answer, matched[0]) }
          : { pointId: point.pointId, awarded: 0, evidence: null };
      }));
      const confidence = outcome === "low_confidence" ? 0.42 : 0.9;
      return {
        ok: true,
        usage,
        content: JSON.stringify({
          decision: outcome === "review" ? "needs_manual_review" : "suggested",
          confidence,
          points,
          reason: "Deterministic test suggestion based on marking-point wording.",
        }),
      };
    },
  };
}
