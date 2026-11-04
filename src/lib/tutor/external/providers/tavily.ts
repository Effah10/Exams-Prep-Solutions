/**
 * Tavily Search adapter. Domain restriction is enforced independently on returned URLs.
 * Does not call Tavily Extract (paid extraction stays disabled in B2).
 */

import type { TutorExternalSearchHit, TutorExternalSearchProvider } from "../types.ts";

type TavilyResult = {
  url?: string;
  title?: string;
  content?: string;
  raw_content?: string | null;
  published_date?: string | null;
};

export function createTavilySearchProvider(input: {
  apiKey: string;
  timeoutMs: number;
}): TutorExternalSearchProvider {
  return {
    id: "tavily",
    async search(request, signal) {
      const started = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), input.timeoutMs);
      const onAbort = () => controller.abort();
      signal?.addEventListener("abort", onAbort);
      try {
        // Official schema supports include_domains. include_domains_mode is omitted;
        // server-side host checks remain authoritative.
        const body = {
          query: request.query,
          search_depth: "basic",
          max_results: request.maxResults,
          include_answer: false,
          include_raw_content: false,
          include_images: false,
          auto_parameters: false,
          include_domains: [...request.includeHosts],
        };
        const response = await fetch("https://api.tavily.com/search", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${input.apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        const latencyMs = Date.now() - started;
        if (response.status === 401 || response.status === 403) {
          return { ok: false, provider: "tavily", error: "authentication", latencyMs };
        }
        if (response.status === 429) return { ok: false, provider: "tavily", error: "rate_limited", latencyMs };
        if (response.status === 402) return { ok: false, provider: "tavily", error: "insufficient_balance", latencyMs };
        if (response.status === 434) return { ok: false, provider: "tavily", error: "quota_exhausted", latencyMs, detail: "tavily_capacity" };
        if (!response.ok) return { ok: false, provider: "tavily", error: "unavailable", latencyMs, detail: `http_${response.status}` };

        const json = (await response.json()) as { results?: TavilyResult[]; detail?: { error?: string } };
        const detail = typeof json.detail?.error === "string" ? json.detail.error.toLowerCase() : "";
        if (detail.includes("credit") || detail.includes("limit") || detail.includes("quota")) {
          return { ok: false, provider: "tavily", error: "quota_exhausted", latencyMs, detail };
        }
        const hits: TutorExternalSearchHit[] = (json.results ?? []).flatMap((row) => {
          if (typeof row.url !== "string" || !row.url) return [];
          const content = typeof row.content === "string" ? row.content : "";
          return [
            {
              url: row.url,
              title: typeof row.title === "string" ? row.title : "",
              snippet: content.slice(0, 220),
              summary: content.slice(0, 800),
              content: "",
              publishedAt: typeof row.published_date === "string" ? row.published_date : null,
              provider: "tavily" as const,
            },
          ];
        });
        return { ok: true, provider: "tavily", hits, latencyMs };
      } catch (error) {
        const latencyMs = Date.now() - started;
        const name = error instanceof Error ? error.name : "error";
        return {
          ok: false,
          provider: "tavily",
          error: name === "AbortError" ? "timeout" : "unavailable",
          latencyMs,
        };
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      }
    },
  };
}
