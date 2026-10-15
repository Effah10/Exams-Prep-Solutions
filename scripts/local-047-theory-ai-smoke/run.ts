/**
 * Opt-in DeepSeek smoke test: ONE live call with a synthetic answer. Spends a small amount of credit.
 * Never reads .env files and never touches the database or student content.
 *
 *   $env:DEEPSEEK_API_KEY = "<key>"
 *   node --experimental-strip-types scripts/local-047-theory-ai-smoke/run.ts --confirm-spend [--model=deepseek-flash]
 */

import { assessGradingContext } from "../../src/lib/ai/theory-assessment/pipeline.ts";
import { DEEPSEEK_MODELS, createDeepSeekProvider } from "../../src/lib/ai/theory-assessment/providers/deepseek.ts";
import { CASES } from "../local-047-theory-ai-eval/cases.ts";

async function main() {
  const args = process.argv.slice(2);
  if (!args.includes("--confirm-spend")) throw new Error("This makes one paid DeepSeek call. Re-run with --confirm-spend to proceed.");
  const apiKey = process.env.DEEPSEEK_API_KEY?.trim();
  if (!apiKey) throw new Error("Set DEEPSEEK_API_KEY in this shell. .env files are intentionally not read.");
  const model = args.find((arg) => arg.startsWith("--model="))?.slice(8) ?? "deepseek-flash";
  if (!(DEEPSEEK_MODELS as readonly string[]).includes(model)) throw new Error(`Model must be one of ${DEEPSEEK_MODELS.join(", ")}`);

  const sample = CASES.find((item) => item.id === "paraphrase");
  if (!sample) throw new Error("Synthetic case missing");
  const provider = createDeepSeekProvider({ apiKey, model, baseUrl: process.env.DEEPSEEK_BASE_URL || undefined });
  const outcome = await assessGradingContext(sample.context, provider, { timeoutMs: 60000, maxOutputTokens: 1500, suggestMinimum: 0.8 });

  console.log(`Provider: deepseek/${model}`);
  console.log(`Status: ${outcome.status}${outcome.errorCode ? ` (${outcome.errorCode})` : ""}`);
  console.log(`Latency: ${outcome.latencyMs ?? "?"} ms · tokens ${outcome.usage?.inputTokens ?? "?"} in / ${outcome.usage?.outputTokens ?? "?"} out (cached ${outcome.usage?.cachedInputTokens ?? 0})`);
  if (outcome.result) {
    console.log(`Decision: ${outcome.result.decision} · suggested ${outcome.result.suggestedMark}/${outcome.result.maximumMark} (examiner ${sample.human[""]}) · confidence ${outcome.result.confidence}`);
    console.log(`Review reasons: ${outcome.result.reviewReasons.join(", ") || "none"}`);
    console.log(`Reason: ${outcome.result.reason}`);
  }
  if (outcome.status !== "succeeded") process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
