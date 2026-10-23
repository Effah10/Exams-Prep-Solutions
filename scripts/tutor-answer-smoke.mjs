/**
 * One small paid DeepSeek call against synthetic teaching fixtures.
 * Does not upload, approve, or write a usage row, and does not need migration 064.
 * Reads DEEPSEEK_API_KEY from .env.local inside this process. Never prints the key.
 *
 *   node --experimental-strip-types scripts/tutor-answer-smoke.mjs --confirm-spend
 *
 * Never run this from an agent loop.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadEnvLocal() {
  const file = path.join(root, ".env.local");
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match || match[1].startsWith("#")) continue;
    if (process.env[match[1]]) continue;
    let value = match[2] ?? "";
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[match[1]] = value;
  }
}

if (!process.argv.includes("--confirm-spend")) {
  console.error("Refusing to spend. Re-run with --confirm-spend. The key is read from .env.local and is not printed.");
  process.exit(2);
}

loadEnvLocal();
process.env.TUTOR_AI_PROVIDER = "deepseek";
if (!(process.env.DEEPSEEK_API_KEY ?? "").trim()) {
  console.error("DEEPSEEK_API_KEY is missing from .env.local.");
  process.exit(2);
}

const fixturesUrl = pathToFileURL(path.join(root, "src/lib/tutor/answer/fixtures.ts")).href;
const pipelineUrl = pathToFileURL(path.join(root, "src/lib/tutor/answer/pipeline.ts")).href;
const deepseekUrl = pathToFileURL(path.join(root, "src/lib/ai/theory-assessment/providers/deepseek.ts")).href;
const configUrl = pathToFileURL(path.join(root, "src/lib/tutor/answer/config.ts")).href;

const { TUTOR_ANSWER_FIXTURE_SUBJECT, TUTOR_ANSWER_SMOKE_QUESTION, TUTOR_ANSWER_TEACHING_FIXTURES } = await import(fixturesUrl);
const { answerFromDocuments } = await import(pipelineUrl);
const { createDeepSeekProvider } = await import(deepseekUrl);
const { parseTutorAiConfig } = await import(configUrl);

const config = parseTutorAiConfig(process.env);
assert.ok(config.enabled && config.provider === "deepseek", "tutor DeepSeek config is invalid");

let paidCalls = 0;
const provider = createDeepSeekProvider({
  apiKey: config.apiKey,
  model: config.model,
  baseUrl: config.baseUrl,
  fetchImpl: async (input, init) => {
    paidCalls += 1;
    if (paidCalls > 1) throw new Error("smoke refused a second paid request");
    return fetch(input, init);
  },
});

const outcome = await answerFromDocuments(
  TUTOR_ANSWER_TEACHING_FIXTURES,
  {
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: TUTOR_ANSWER_FIXTURE_SUBJECT,
    levelCode: "shs",
    languageCode: "en",
    question: TUTOR_ANSWER_SMOKE_QUESTION,
  },
  provider,
  { timeoutMs: config.timeoutMs, maxOutputTokens: Math.min(config.maxOutputTokens, 400) },
);

if (outcome.status !== "succeeded") {
  console.error("Smoke failed:", outcome.errorCode, outcome.detail ?? "");
  process.exit(1);
}
if (paidCalls !== 1) {
  console.error("Expected exactly one provider request.");
  process.exit(1);
}

console.log(
  JSON.stringify(
    {
      providerCalled: outcome.providerCalled,
      status: outcome.result.status,
      answerVerified: outcome.result.answerVerified,
      citationCount: outcome.result.citations.length,
      pageStart: outcome.result.citations[0]?.pageStart ?? null,
      latencyMs: outcome.latencyMs,
      inputTokens: outcome.usage?.inputTokens ?? null,
      outputTokens: outcome.usage?.outputTokens ?? null,
      answerPreview: (outcome.result.answer ?? "").slice(0, 160),
    },
    null,
    2,
  ),
);
