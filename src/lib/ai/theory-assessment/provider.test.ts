import assert from "node:assert/strict";
import { test } from "node:test";

import { estimateCostUsd, parseTheoryAiConfig } from "./config.ts";
import { createDeepSeekProvider } from "./providers/deepseek.ts";
import { retryTheoryAiCompletion } from "./run-policy.ts";

const FAKE_KEY = "sk-test-0000000000000000000000000000";

test("AI marking is off by default and an API key alone enables nothing", () => {
  assert.deepEqual(parseTheoryAiConfig({}), { enabled: false, reason: "disabled", problems: [] });
  assert.equal(parseTheoryAiConfig({ DEEPSEEK_API_KEY: FAKE_KEY }).enabled, false);
  assert.equal(parseTheoryAiConfig({ THEORY_AI_PROVIDER: "none", DEEPSEEK_API_KEY: FAKE_KEY }).enabled, false);
});

test("DeepSeek config needs a key, a known model and an https endpoint", () => {
  const ok = parseTheoryAiConfig({ THEORY_AI_PROVIDER: "deepseek", DEEPSEEK_API_KEY: FAKE_KEY });
  assert.ok(ok.enabled && ok.provider === "deepseek" && ok.model === "deepseek-flash" && ok.baseUrl === "https://api.deepseek.com");
  assert.equal(parseTheoryAiConfig({ THEORY_AI_PROVIDER: "deepseek" }).enabled, false);
  assert.equal(parseTheoryAiConfig({ THEORY_AI_PROVIDER: "deepseek", DEEPSEEK_API_KEY: "short" }).enabled, false);
  assert.equal(parseTheoryAiConfig({ THEORY_AI_PROVIDER: "deepseek", DEEPSEEK_API_KEY: FAKE_KEY, THEORY_AI_MODEL: "gpt-4" }).enabled, false);
  assert.equal(parseTheoryAiConfig({ THEORY_AI_PROVIDER: "deepseek", DEEPSEEK_API_KEY: FAKE_KEY, DEEPSEEK_BASE_URL: "http://api.deepseek.com" }).enabled, false);
  const pro = parseTheoryAiConfig({ THEORY_AI_PROVIDER: "deepseek", DEEPSEEK_API_KEY: FAKE_KEY, THEORY_AI_MODEL: "deepseek-v4-pro" });
  assert.ok(pro.enabled && pro.model === "deepseek-v4-pro");
});

test("browser-exposed AI settings are refused and the fake provider is blocked in production", () => {
  const exposed = parseTheoryAiConfig({ THEORY_AI_PROVIDER: "deepseek", DEEPSEEK_API_KEY: FAKE_KEY, NEXT_PUBLIC_DEEPSEEK_API_KEY: FAKE_KEY });
  assert.ok(!exposed.enabled && exposed.problems.some((problem) => problem.includes("NEXT_PUBLIC_")));
  assert.equal(parseTheoryAiConfig({ THEORY_AI_PROVIDER: "fake", NODE_ENV: "production" }).enabled, false);
  assert.equal(parseTheoryAiConfig({ THEORY_AI_PROVIDER: "fake", NODE_ENV: "development" }).enabled, true);
  assert.equal(parseTheoryAiConfig({ THEORY_AI_PROVIDER: "gemini" }).enabled, false);
});

test("thresholds and timeouts are validated, and problems never echo the key", () => {
  const config = parseTheoryAiConfig({ THEORY_AI_PROVIDER: "fake", THEORY_AI_SUGGEST_MIN_CONFIDENCE: "0.9", THEORY_AI_TIMEOUT_MS: "20000" });
  assert.ok(config.enabled && config.suggestMinimum === 0.9 && config.timeoutMs === 20000);
  assert.equal(parseTheoryAiConfig({ THEORY_AI_PROVIDER: "fake", THEORY_AI_SUGGEST_MIN_CONFIDENCE: "0.2" }).enabled, false);
  assert.equal(parseTheoryAiConfig({ THEORY_AI_PROVIDER: "fake", THEORY_AI_TIMEOUT_MS: "999999" }).enabled, false);
  const bad = parseTheoryAiConfig({ THEORY_AI_PROVIDER: "deepseek", DEEPSEEK_API_KEY: `${FAKE_KEY} x`, THEORY_AI_MODEL: "nope" });
  assert.ok(!bad.enabled && !JSON.stringify(bad).includes(FAKE_KEY));
});

test("cost is estimated only from configured prices", () => {
  const usage = { inputTokens: 1_000_000, outputTokens: 500_000, cachedInputTokens: 200_000 };
  assert.equal(estimateCostUsd(null, usage), null);
  assert.equal(estimateCostUsd({ inputPerMTok: 0.3, cachedInputPerMTok: 0.03, outputPerMTok: 1.2 }, usage), 0.846);
  assert.equal(estimateCostUsd({ inputPerMTok: 0.3, cachedInputPerMTok: 0.03, outputPerMTok: 1.2 }, null), null);
});

test("storing a finished reply is retried without asking the provider again", async () => {
  let writes = 0;
  const saved = await retryTheoryAiCompletion(async () => {
    writes += 1;
    return writes < 2 ? { ok: false as const, message: "connection reset" } : { ok: true as const, value: "stored" };
  });
  assert.deepEqual(saved, { ok: true, value: "stored" });
  assert.equal(writes, 2);
  let refusals = 0;
  await retryTheoryAiCompletion(async () => {
    refusals += 1;
    return { ok: false as const, message: "AI_RUN_NOT_PENDING" };
  });
  assert.equal(refusals, 1);
});

function stubFetch(status: number, body: unknown, seen: { url?: string; init?: RequestInit }[] = []) {
  return (async (url: string, init?: RequestInit) => {
    seen.push({ url, init });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch;
}

const REQUEST = { system: "sys json", user: "{}", maxOutputTokens: 500, signal: new AbortController().signal };

test("DeepSeek requests JSON output with thinking disabled and the key only in the header", async () => {
  const seen: { url?: string; init?: RequestInit }[] = [];
  const provider = createDeepSeekProvider({
    apiKey: FAKE_KEY,
    model: "deepseek-flash",
    fetchImpl: stubFetch(200, {
      choices: [{ finish_reason: "stop", message: { content: "{\"ok\":true}" } }],
      usage: { prompt_tokens: 120, completion_tokens: 30, prompt_cache_hit_tokens: 100 },
    }, seen),
  });
  const response = await provider.assess(REQUEST);
  assert.deepEqual(response, { ok: true, content: "{\"ok\":true}", usage: { inputTokens: 120, outputTokens: 30, cachedInputTokens: 100 } });
  assert.equal(seen[0].url, "https://api.deepseek.com/chat/completions");
  const body = JSON.parse(String(seen[0].init?.body));
  assert.equal(body.model, "deepseek-flash");
  assert.deepEqual(body.response_format, { type: "json_object" });
  assert.deepEqual(body.thinking, { type: "disabled" });
  assert.equal(body.temperature, 0);
  assert.equal(body.max_tokens, 500);
  assert.equal(body.stream, false);
  assert.deepEqual(body.messages.map((message: { role: string }) => message.role), ["system", "user"]);
  assert.ok(!String(seen[0].init?.body).includes(FAKE_KEY));
  assert.equal((seen[0].init?.headers as Record<string, string>).Authorization, `Bearer ${FAKE_KEY}`);
});

test("DeepSeek errors are classified and details never carry the key", async () => {
  const cases: [number, string][] = [[401, "authentication"], [402, "insufficient_balance"], [429, "rate_limited"], [400, "bad_request"], [503, "unavailable"], [500, "unavailable"]];
  for (const [status, code] of cases) {
    const provider = createDeepSeekProvider({ apiKey: FAKE_KEY, model: "deepseek-flash", fetchImpl: stubFetch(status, { error: { message: `bad key ${FAKE_KEY}` } }) });
    const response = await provider.assess(REQUEST);
    assert.ok(!response.ok && response.error === code, String(status));
    assert.ok(!response.ok && !response.detail.includes(FAKE_KEY));
  }
  const truncated = await createDeepSeekProvider({ apiKey: FAKE_KEY, model: "deepseek-flash", fetchImpl: stubFetch(200, { choices: [{ finish_reason: "length", message: { content: "{\"a\":" } }] }) }).assess(REQUEST);
  assert.ok(!truncated.ok && truncated.error === "truncated");
  const empty = await createDeepSeekProvider({ apiKey: FAKE_KEY, model: "deepseek-flash", fetchImpl: stubFetch(200, { choices: [{ finish_reason: "stop", message: { content: "" } }] }) }).assess(REQUEST);
  assert.ok(!empty.ok && empty.error === "empty_output");
  for (const [finish, code] of [["aborted", "unavailable"], ["insufficient_system_resource", "unavailable"], ["content_filter", "content_filtered"], ["tool_calls", "provider_error"], [null, "provider_error"]]) {
    const interrupted = await createDeepSeekProvider({ apiKey: FAKE_KEY, model: "deepseek-flash", fetchImpl: stubFetch(200, { choices: [{ finish_reason: finish, message: { content: "{\"partial\":true}" } }] }) }).assess(REQUEST);
    assert.ok(!interrupted.ok && interrupted.error === code, String(finish));
  }
  const offline = await createDeepSeekProvider({ apiKey: FAKE_KEY, model: "deepseek-flash", fetchImpl: (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch }).assess(REQUEST);
  assert.ok(!offline.ok && offline.error === "unavailable");
  const controller = new AbortController();
  controller.abort();
  const aborted = await createDeepSeekProvider({ apiKey: FAKE_KEY, model: "deepseek-flash", fetchImpl: (async () => { throw Object.assign(new Error("aborted"), { name: "AbortError" }); }) as unknown as typeof fetch }).assess({ ...REQUEST, signal: controller.signal });
  assert.ok(!aborted.ok && aborted.error === "timeout");
});
