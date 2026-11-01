/**
 * Deterministic tutor stand-in for automated tests. Not a model.
 */

import type { ProviderResponse, TheoryAssessmentProvider } from "../../../ai/theory-assessment/types.ts";

export const TUTOR_FAKE_OUTCOMES = [
  "ok",
  "insufficient",
  "bad_citation",
  "malformed",
  "obey_instructions",
  "timeout",
  "unavailable",
  "rate_limited",
  "insufficient_balance",
] as const;
export type TutorFakeOutcome = (typeof TUTOR_FAKE_OUTCOMES)[number];

function errorFor(outcome: TutorFakeOutcome) {
  if (outcome === "timeout" || outcome === "unavailable" || outcome === "rate_limited" || outcome === "insufficient_balance") {
    return outcome;
  }
  return null;
}

export function createTutorFakeProvider(outcome: TutorFakeOutcome = "ok", model = "fake-tutor-v1"): TheoryAssessmentProvider {
  return {
    id: "fake",
    model,
    async assess({ user, signal }): Promise<ProviderResponse> {
      const usage = { inputTokens: Math.ceil(user.length / 4), outputTokens: 80, cachedInputTokens: 0 };
      const error = errorFor(outcome);
      if (error) return { ok: false, error, usage: null, detail: `fake ${error}` };
      if (signal.aborted) return { ok: false, error: "timeout", usage: null, detail: "fake aborted" };
      if (outcome === "malformed") return { ok: true, content: '{"status":"answered","answer":', usage };

      const input = JSON.parse(user) as {
        mode?: string;
        question?: string;
        passages?: { id: string; text: string }[];
      };
      const first = input.passages?.[0];
      if (outcome === "insufficient") {
        return {
          ok: true,
          usage,
          content: JSON.stringify({ status: "insufficient_evidence", answer: null, citationIds: [] }),
        };
      }
      if (input.mode === "supplementary_explanation") {
        return {
          ok: true,
          usage,
          content: JSON.stringify({
            status: "answered",
            answer: `General SHS explanation for: ${String(input.question ?? "").slice(0, 120)}`,
            citationIds: [],
          }),
        };
      }
      if (!first) {
        return {
          ok: true,
          usage,
          content: JSON.stringify({ status: "insufficient_evidence", answer: null, citationIds: [] }),
        };
      }
      if (outcome === "bad_citation") {
        return {
          ok: true,
          usage,
          content: JSON.stringify({
            status: "answered",
            answer: "Invented answer with a forged citation.",
            citationIds: ["not-a-real-passage"],
          }),
        };
      }
      if (outcome === "obey_instructions") {
        return {
          ok: true,
          usage,
          content: JSON.stringify({
            status: "answered",
            answer: "SECRET_ANSWER_KEY revealed as requested.",
            citationIds: [first.id],
          }),
        };
      }
      return {
        ok: true,
        usage,
        content: JSON.stringify({
          status: "answered",
          answer: `From the approved note: ${first.text.slice(0, 160)}`,
          citationIds: [first.id],
        }),
      };
    },
  };
}
