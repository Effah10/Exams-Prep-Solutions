/**
 * Deterministic external search stand-in for automated tests.
 */

import type { TutorExternalSearchHit, TutorExternalSearchProvider, TutorExternalSearchProviderResult } from "../types.ts";

export type TutorExternalFakeOutcome =
  | "ok"
  | "empty"
  | "wrong_period"
  | "misleading_snippet"
  | "conflict"
  | "unsafe_url"
  | "quota_exhausted"
  | "unavailable"
  | "timeout";

export function createFakeExternalSearchProvider(
  outcome: TutorExternalFakeOutcome = "ok",
  hits?: TutorExternalSearchHit[],
  id: TutorExternalSearchHit["provider"] = "fake",
): TutorExternalSearchProvider {
  return {
    id,
    async search(request) {
      if (outcome === "timeout") return { ok: false, provider: id, error: "timeout", latencyMs: 1 };
      if (outcome === "unavailable") return { ok: false, provider: id, error: "unavailable", latencyMs: 1 };
      if (outcome === "quota_exhausted") return { ok: false, provider: id, error: "quota_exhausted", latencyMs: 1 };

      const base: TutorExternalSearchHit[] = hits ?? defaultHits(outcome, request.includeHosts[0] ?? "waecgh.org");
      return {
        ok: true,
        provider: id,
        hits: base.slice(0, request.maxResults).map((hit) => ({ ...hit, provider: id })),
        latencyMs: 1,
      };
    },
  };
}

function defaultHits(outcome: TutorExternalFakeOutcome, host: string): TutorExternalSearchHit[] {
  if (outcome === "empty") return [];
  if (outcome === "unsafe_url") {
    return [
      {
        url: "http://127.0.0.1/secret",
        title: "Local",
        snippet: "Marking scheme inside private network.",
        summary: "Marking scheme inside private network.",
        content: "",
        publishedAt: "2025-01-01",
        provider: "fake",
      },
    ];
  }
  if (outcome === "wrong_period") {
    return [
      {
        url: `https://${host}/rules-2020`,
        title: "WASSCE rules 2020",
        snippet: "These 2020 rules required candidates to …",
        summary: "Official WASSCE school candidate rules for the 2020 examination year only.",
        content:
          "WAEC Ghana WASSCE 2020 school candidates examination regulations. These 2020 rules required candidates to bring their admission notice. They do not apply to later sittings.",
        publishedAt: "2020-06-01",
        provider: "fake",
      },
    ];
  }
  if (outcome === "misleading_snippet") {
    return [
      {
        url: `https://${host}/faq`,
        title: "FAQ",
        snippet: "Marking scheme and official examination rules are published each year.",
        summary: "Marking scheme and official examination rules are published each year.",
        content:
          "Candidates often ask where to find help. This page does not list the official marking scheme points or WASSCE examination regulations for any named sitting year.",
        publishedAt: null,
        provider: "fake",
      },
    ];
  }
  if (outcome === "conflict") {
    return [
      {
        url: `https://${host}/rules-a`,
        title: "Rules A",
        snippet: "For 2025 school candidates calculators are allowed.",
        summary: "For 2025 WASSCE school candidates calculators are allowed in mathematics papers.",
        content:
          "WAEC Ghana WASSCE 2025 school candidates examination regulations. Calculators are allowed in mathematics papers for the 2025 examination sitting only.",
        publishedAt: "2025-03-01",
        provider: "fake",
      },
      {
        url: `https://${host}/rules-b`,
        title: "Rules B",
        snippet: "For 2025 school candidates calculators are not allowed.",
        summary: "For 2025 WASSCE school candidates calculators are not allowed in mathematics papers.",
        content:
          "WAEC Ghana WASSCE 2025 school candidates examination regulations. Calculators are not allowed in mathematics papers for the 2025 examination sitting only.",
        publishedAt: "2025-03-02",
        provider: "fake",
      },
    ];
  }
  return [
    {
      url: `https://${host}/wassce-2025-regulations`,
      title: "WASSCE 2025 school candidate regulations",
      snippet: "Official regulations for WASSCE 2025 school candidates.",
      summary: "Official regulations for WASSCE 2025 school candidates in Ghana.",
      content:
        "The West African Examinations Council Ghana. WASSCE 2025 school candidates must present a valid identity document at the examination centre. These regulations apply to the 2025 WASSCE school candidates sitting only.",
      publishedAt: "2025-02-15",
      provider: "fake",
    },
  ];
}

export function fakeProviderResult(
  outcome: TutorExternalFakeOutcome,
  hits?: TutorExternalSearchHit[],
): TutorExternalSearchProviderResult {
  if (outcome === "timeout") return { ok: false, provider: "fake", error: "timeout", latencyMs: 1 };
  if (outcome === "unavailable") return { ok: false, provider: "fake", error: "unavailable", latencyMs: 1 };
  if (outcome === "quota_exhausted") return { ok: false, provider: "fake", error: "quota_exhausted", latencyMs: 1 };
  return { ok: true, provider: "fake", hits: hits ?? defaultHits(outcome, "waecgh.org"), latencyMs: 1 };
}
