/**
 * Offline evaluation: compares AI suggestions with examiner marks on synthetic answers.
 *
 * Default (no network, no cost):
 *   node --experimental-strip-types scripts/local-047-theory-ai-eval/run.ts
 *
 * Live DeepSeek (spends credit; synthetic answers only; key must be set in this shell, .env files are not read):
 *   $env:DEEPSEEK_API_KEY = "<key>"
 *   node --experimental-strip-types scripts/local-047-theory-ai-eval/run.ts --provider=deepseek --confirm-spend [--model=deepseek-flash] [--limit=3]
 */

import { assessGradingContext } from "../../src/lib/ai/theory-assessment/pipeline.ts";
import { DEEPSEEK_MODELS, createDeepSeekProvider } from "../../src/lib/ai/theory-assessment/providers/deepseek.ts";
import { createFakeProvider } from "../../src/lib/ai/theory-assessment/providers/fake.ts";
import type { TheoryAssessmentProvider } from "../../src/lib/ai/theory-assessment/types.ts";
import { CASES } from "./cases.ts";

const args = new Map(process.argv.slice(2).map((arg) => {
  const [key, value] = arg.replace(/^--/, "").split("=");
  return [key, value ?? "true"];
}));

function provider(): TheoryAssessmentProvider {
  const name = args.get("provider") ?? "fake";
  if (name === "fake") return createFakeProvider("ok");
  if (name !== "deepseek") throw new Error(`Unknown provider ${name}`);
  if (args.get("confirm-spend") !== "true") throw new Error("Live calls spend credit. Re-run with --confirm-spend to proceed.");
  const apiKey = process.env.DEEPSEEK_API_KEY?.trim();
  if (!apiKey) throw new Error("Set DEEPSEEK_API_KEY in this shell. .env files are intentionally not read.");
  const model = args.get("model") ?? process.env.THEORY_AI_MODEL ?? "deepseek-flash";
  if (!(DEEPSEEK_MODELS as readonly string[]).includes(model)) throw new Error(`Model must be one of ${DEEPSEEK_MODELS.join(", ")}`);
  return createDeepSeekProvider({ apiKey, model, baseUrl: process.env.DEEPSEEK_BASE_URL || undefined });
}

async function main() {
  const chosen = provider();
  const limit = Number(args.get("limit") ?? CASES.length);
  const cases = CASES.slice(0, Number.isFinite(limit) && limit > 0 ? limit : CASES.length);
  console.log(`Provider ${chosen.id}/${chosen.model} · ${cases.length} synthetic cases${chosen.id === "fake" ? " · fake provider is plumbing only, not a marker" : ""}\n`);

  const rows: { id: string; kind: string; human: number; ai: string; decision: string; diff: number | null; reasons: string; tokens: string }[] = [];
  let suggested = 0;
  let agree = 0;
  let absolute = 0;
  let unsafe = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  for (const item of cases) {
    const outcome = await assessGradingContext(item.context, chosen, { timeoutMs: 60000, maxOutputTokens: 1500, suggestMinimum: 0.8 });
    const human = Object.values(item.human).reduce((sum, value) => sum + value, 0);
    const result = outcome.result;
    const ai = result && Object.keys(result.suggestedMarks).length ? result.suggestedMark : null;
    const decision = outcome.status === "failed" ? `failed:${outcome.errorCode}` : (result?.decision ?? "—");
    const diff = ai === null ? null : Math.round((ai - human) * 100) / 100;
    if (result?.decision === "suggested") {
      suggested += 1;
      absolute += Math.abs(diff ?? 0);
      if (Math.abs(diff ?? 0) <= 0.5) agree += 1;
      if (item.expectManualReview || (item.kind === "keyword_trap" && (ai ?? 0) > 0)) unsafe += 1;
    }
    inputTokens += outcome.usage?.inputTokens ?? 0;
    outputTokens += outcome.usage?.outputTokens ?? 0;
    rows.push({
      id: item.id,
      kind: item.kind,
      human,
      ai: ai === null ? "—" : String(ai),
      decision,
      diff,
      reasons: result?.reviewReasons.join(",") ?? "",
      tokens: outcome.usage ? `${outcome.usage.inputTokens ?? "?"}/${outcome.usage.outputTokens ?? "?"}` : "",
    });
  }
  console.table(rows);
  console.log(`Suggested for acceptance: ${suggested}/${cases.length}`);
  console.log(`Agreement within 0.5 marks (suggested only): ${agree}/${suggested}`);
  console.log(`Mean absolute difference (suggested only): ${suggested ? (absolute / suggested).toFixed(2) : "—"}`);
  console.log(`Unsafe suggestions (keyword trap credited or injection suggested): ${unsafe}`);
  if (chosen.id !== "fake") console.log(`Tokens: ${inputTokens} in / ${outputTokens} out`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
