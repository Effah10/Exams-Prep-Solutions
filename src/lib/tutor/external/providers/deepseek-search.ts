/**
 * DeepSeek Search adapter. Uses site: operators for preferred hosts.
 * Paid Fetch API stays disabled in B2; need_content may be set on Search only
 * (single search charge, not a separate extract product).
 */

import type { TutorExternalSearchHit, TutorExternalSearchProvider } from "../types.ts";

type DeepSeekResult = {
  title?: string;
  url?: string;
  snippet?: string;
  summary?: string;
  content?: string;
  date?: string | null;
};

export function createDeepSeekSearchProvider(input: {
  apiKey: string;
  baseUrl: string;
  timeoutMs: number;
}): TutorExternalSearchProvider {
  const endpoint = `${input.baseUrl.replace(/\/$/, "")}/v1/tools/search`;
  return {
    id: "deepseek",
    async search(request, signal) {
      const started = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), input.timeoutMs);
      const onAbort = () => controller.abort();
      signal?.addEventListener("abort", onAbort);
      try {
        const siteClause = request.includeHosts.map((host) => `site:${host}`).join(" OR ");
        const query = `${request.query} ${siteClause}`.replace(/\s+/g, " ").trim().slice(0, 128);
        const body = {
          query,
          count: request.maxResults,
          need_content: true,
          ori_question: request.originalQuestion.slice(0, 128) || null,
        };
        const response = await fetch(endpoint, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${input.apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        const latencyMs = Date.now() - started;
        if (response.status === 401) return { ok: false, provider: "deepseek", error: "authentication", latencyMs };
        if (response.status === 402) return { ok: false, provider: "deepseek", error: "insufficient_balance", latencyMs };
        if (response.status === 429) return { ok: false, provider: "deepseek", error: "rate_limited", latencyMs };
        if (!response.ok) return { ok: false, provider: "deepseek", error: "unavailable", latencyMs, detail: `http_${response.status}` };

        const json = (await response.json()) as { results?: DeepSeekResult[] };
        const hits: TutorExternalSearchHit[] = (json.results ?? []).flatMap((row) => {
          if (typeof row.url !== "string" || !row.url) return [];
          const summary = typeof row.summary === "string" ? row.summary : "";
          const snippet = typeof row.snippet === "string" ? row.snippet : summary.slice(0, 220);
          const content = typeof row.content === "string" ? row.content : "";
          return [
            {
              url: row.url,
              title: typeof row.title === "string" ? row.title : "",
              snippet,
              summary: summary || content.slice(0, 800),
              content,
              publishedAt: typeof row.date === "string" ? row.date : null,
              provider: "deepseek" as const,
            },
          ];
        });
        return { ok: true, provider: "deepseek", hits, latencyMs };
      } catch (error) {
        const latencyMs = Date.now() - started;
        const name = error instanceof Error ? error.name : "error";
        return {
          ok: false,
          provider: "deepseek",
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
