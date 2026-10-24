/**
 * Opt-in DeepSeek comparison of lexical retrieval and query expansion.
 * The request cap counts expansion calls and answer calls together.
 * Reads DEEPSEEK_API_KEY from .env.local inside this process and does not print it.
 * Does not write usage rows or approve documents.
 *
 *   node --experimental-strip-types scripts/tutor-expansion-quality-paid.mjs --confirm-spend --max-requests=12
 *
 * Never run this from an agent loop. A full synthetic pass can use 12 requests.
 * The result is one sample. It does not replace embeddings.
 */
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

const maxArg = process.argv.find((arg) => arg.startsWith("--max-requests="));
const maxRequests = Number(maxArg?.slice("--max-requests=".length));
if (!process.argv.includes("--confirm-spend") || !Number.isInteger(maxRequests) || maxRequests < 1 || maxRequests > 16) {
  console.error("Refusing to spend. Re-run with --confirm-spend --max-requests=N where N is 1 to 16. N counts expansion and answer calls together. The key is read from .env.local and is not printed.");
  process.exit(2);
}

loadEnvLocal();
process.env.TUTOR_AI_PROVIDER = "deepseek";
process.env.TUTOR_QUERY_EXPANSION = "on";
if (!(process.env.DEEPSEEK_API_KEY ?? "").trim()) {
  console.error("DEEPSEEK_API_KEY is missing from .env.local.");
  process.exit(2);
}

const configUrl = pathToFileURL(path.join(root, "src/lib/tutor/answer/config.ts")).href;
const deepseekUrl = pathToFileURL(path.join(root, "src/lib/ai/theory-assessment/providers/deepseek.ts")).href;
const reportUrl = pathToFileURL(path.join(root, "src/lib/tutor/answer/expansion-eval.ts")).href;
const { parseTutorAiConfig } = await import(configUrl);
const { createDeepSeekProvider } = await import(deepseekUrl);
const { observeTutorExpansionQualityPaid } = await import(reportUrl);

const config = parseTutorAiConfig(process.env);
if (!config.enabled || config.provider !== "deepseek" || !config.queryExpansion) {
  console.error("Tutor DeepSeek config is invalid.");
  process.exit(2);
}

let paidCalls = 0;
const provider = createDeepSeekProvider({
  apiKey: config.apiKey,
  model: config.model,
  baseUrl: config.baseUrl,
  fetchImpl: async (input, init) => {
    paidCalls += 1;
    if (paidCalls > maxRequests) throw new Error("expansion evaluation refused a request past the maximum");
    return fetch(input, init);
  },
});

const observed = await observeTutorExpansionQualityPaid(provider, "confirm-spend", maxRequests);
console.log(JSON.stringify({
  provider: "deepseek",
  model: config.model,
  paidCalls,
  maxRequests,
  synthetic: true,
  database: false,
  deepseekQualityClaim: false,
  replacesEmbeddings: false,
  tokensMeasured: observed.tokensMeasured,
  inputTokens: observed.tokensMeasured ? observed.inputTokens : null,
  outputTokens: observed.tokensMeasured ? observed.outputTokens : null,
  rows: observed.rows,
}, null, 2));
