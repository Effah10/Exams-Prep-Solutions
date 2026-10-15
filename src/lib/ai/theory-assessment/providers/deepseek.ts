/**
 * DeepSeek chat completions (OpenAI-compatible), JSON output, thinking disabled.
 * Import only from server code: the API key is passed in and never logged or returned.
 */

import type { ProviderErrorCode, ProviderResponse, ProviderUsage, TheoryAssessmentProvider } from "../types.ts";

export const DEEPSEEK_MODELS = ["deepseek-flash", "deepseek-v4-pro"] as const;
export const DEEPSEEK_DEFAULT_BASE_URL = "https://api.deepseek.com";

type Options = {
  apiKey: string;
  model: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
};

function count(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : null;
}

function usageFrom(body: unknown): ProviderUsage | null {
  const usage = body && typeof body === "object" ? (body as { usage?: Record<string, unknown> }).usage : undefined;
  if (!usage || typeof usage !== "object") return null;
  return {
    inputTokens: count(usage.prompt_tokens),
    outputTokens: count(usage.completion_tokens),
    cachedInputTokens: count(usage.prompt_cache_hit_tokens),
  };
}

function statusError(status: number): ProviderErrorCode {
  if (status === 401 || status === 403) return "authentication";
  if (status === 402) return "insufficient_balance";
  if (status === 429) return "rate_limited";
  if (status === 400 || status === 422) return "bad_request";
  if (status >= 500) return "unavailable";
  return "provider_error";
}

function shortDetail(body: unknown) {
  const error = body && typeof body === "object" ? (body as { error?: { message?: unknown; type?: unknown } }).error : undefined;
  const message = typeof error?.message === "string" ? error.message : "";
  return message.replace(/sk-[A-Za-z0-9_-]+/g, "[redacted]").slice(0, 200);
}

export function createDeepSeekProvider({ apiKey, model, baseUrl = DEEPSEEK_DEFAULT_BASE_URL, fetchImpl = fetch }: Options): TheoryAssessmentProvider {
  const endpoint = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
  return {
    id: "deepseek",
    model,
    async assess({ system, user, maxOutputTokens, signal }): Promise<ProviderResponse> {
      let response: Response;
      try {
        response = await fetchImpl(endpoint, {
          method: "POST",
          signal,
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({
            model,
            messages: [
              { role: "system", content: system },
              { role: "user", content: user },
            ],
            response_format: { type: "json_object" },
            thinking: { type: "disabled" },
            temperature: 0,
            max_tokens: maxOutputTokens,
            stream: false,
          }),
        });
      } catch (error) {
        const aborted = signal.aborted || (error instanceof Error && error.name === "AbortError");
        return { ok: false, error: aborted ? "timeout" : "unavailable", usage: null, detail: aborted ? "request aborted" : "network error" };
      }

      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        if (signal.aborted) return { ok: false, error: "timeout", usage: null, detail: "response aborted" };
        body = null;
      }
      if (!response.ok) {
        return { ok: false, error: statusError(response.status), usage: usageFrom(body), detail: `HTTP ${response.status} ${shortDetail(body)}`.trim() };
      }

      const usage = usageFrom(body) ?? { inputTokens: null, outputTokens: null, cachedInputTokens: null };
      const choice = (body as { choices?: { finish_reason?: unknown; message?: { content?: unknown } }[] } | null)?.choices?.[0];
      const finish = choice?.finish_reason;
      if (finish === "length") return { ok: false, error: "truncated", usage, detail: "finish_reason length" };
      if (finish === "content_filter") return { ok: false, error: "content_filtered", usage, detail: "finish_reason content_filter" };
      if (finish === "insufficient_system_resource" || finish === "aborted") return { ok: false, error: "unavailable", usage, detail: `finish_reason ${finish}` };
      if (finish !== "stop") return { ok: false, error: "provider_error", usage, detail: `finish_reason ${String(finish)}` };
      const content = choice?.message?.content;
      if (typeof content !== "string" || !content.trim()) return { ok: false, error: "empty_output", usage, detail: `finish_reason ${String(finish)}` };
      return { ok: true, content, usage };
    },
  };
}
