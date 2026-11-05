/**
 * Isolate generation + claim grounding after verified_external evidence.
 */
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
for (const line of readFileSync(join(root, ".env.local"), "utf8").split(/\r?\n/)) {
  const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
  if (!match) continue;
  let value = match[2].trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
  if (process.env[match[1]] == null || process.env[match[1]] === "") process.env[match[1]] = value;
}

const { parseTutorAiConfig } = await import(pathToFileURL(join(root, "src/lib/tutor/answer/config.ts")).href);
const { createDeepSeekProvider } = await import(
  pathToFileURL(join(root, "src/lib/ai/theory-assessment/providers/deepseek.ts")).href
);
const { parseTutorExternalSearchConfig } = await import(
  pathToFileURL(join(root, "src/lib/tutor/external/config.ts")).href
);
const { runExamPolicyExternalSearch } = await import(
  pathToFileURL(join(root, "src/lib/tutor/external/search.ts")).href
);
const { createTavilySearchProvider } = await import(
  pathToFileURL(join(root, "src/lib/tutor/external/providers/tavily.ts")).href
);
const { createMemoryExternalBudgetStore, createMemoryProviderQuotaStore } = await import(
  pathToFileURL(join(root, "src/lib/tutor/external/memory-store.ts")).href
);
const { buildTutorExternalUserPrompt, TUTOR_EXTERNAL_SYSTEM } = await import(
  pathToFileURL(join(root, "src/lib/tutor/answer/prompt.ts")).href
);
const { parseTutorAnswerModelOutput } = await import(pathToFileURL(join(root, "src/lib/tutor/answer/validate.ts")).href);
const { assessAnswerClaimSupport } = await import(pathToFileURL(join(root, "src/lib/tutor/answer/modes.ts")).href);

const question =
  "For Ghana WASSCE private candidates in 2026, what are the official rules about taking mobile phones into the examination hall?";
const subjectId = "11111111-1111-4111-8111-111111111111";
const externalConfig = parseTutorExternalSearchConfig(process.env);
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const cache = {
  async get(key) {
    const { data } = await admin
      .from("tutor_external_search_cache")
      .select("hits,provider,domain_policy_version,expires_at")
      .eq("cache_key", key)
      .maybeSingle();
    if (!data) return null;
    return {
      hits: Array.isArray(data.hits) ? data.hits : [],
      provider: data.provider,
      domainPolicyVersion: data.domain_policy_version,
      expiresAt: data.expires_at ? new Date(data.expires_at).getTime() : Date.now() + 3600_000,
    };
  },
  async set() {},
};

const external = await runExamPolicyExternalSearch({
  studentId: process.env.STUDENT_TUTOR_ALLOWLIST,
  operationId: randomUUID(),
  question,
  countryCode: "GH",
  curriculumCode: "wassce",
  subjectId,
  config: externalConfig,
  providers: {
    tavily: createTavilySearchProvider({ apiKey: externalConfig.tavilyApiKey, timeoutMs: externalConfig.timeoutMs }),
  },
  budget: createMemoryExternalBudgetStore({ studentDayLimit: 5, appDayLimit: 25, monthLimit: 300 }),
  cache,
  quota: createMemoryProviderQuotaStore(),
  fetchPages: true,
});

if (external.status !== "verified_external") {
  console.log(JSON.stringify({ stage: "search", external }, null, 2));
  process.exit(0);
}

const aiConfig = parseTutorAiConfig(process.env);
const provider = createDeepSeekProvider({ apiKey: aiConfig.apiKey, model: aiConfig.model, baseUrl: aiConfig.baseUrl });
const externalIds = external.citations.map((_, i) => `ext-${i}`);
const prompt = buildTutorExternalUserPrompt(
  question,
  external.citations.map((citation, index) => ({
    id: `ext-${index}`,
    text: citation.excerpt,
    url: citation.url,
  })),
);
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), aiConfig.timeoutMs);
const called = await provider.assess({
  system: TUTOR_EXTERNAL_SYSTEM,
  user: prompt,
  maxOutputTokens: aiConfig.maxOutputTokens,
  signal: controller.signal,
});
clearTimeout(timer);

const out = { searchCitations: external.citations.map((c) => ({ url: c.url, excerpt: c.excerpt.slice(0, 240) })) };
if (!called.ok) {
  out.stage = "provider";
  out.error = called.errorCode;
  console.log(JSON.stringify(out, null, 2));
  process.exit(0);
}
out.rawModel = String(called.content).slice(0, 1200);
const parsed = parseTutorAnswerModelOutput(called.content, externalIds, { allowEmptyCitations: false });
out.parsedOk = parsed.ok;
out.parsed = parsed.ok
  ? { status: parsed.value.status, answer: parsed.value.answer?.slice(0, 500), citationIds: parsed.value.citationIds }
  : { error: parsed.error };
if (!parsed.ok || parsed.value.status === "insufficient_evidence" || !parsed.value.answer) {
  out.failStage = "parse_or_model_insufficient";
  writeFileSync(join(dirname(fileURLToPath(import.meta.url)), "claim-stage-out.json"), JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
  process.exit(0);
}
const used = new Set(parsed.value.citationIds);
const usedCitations = external.citations.filter((_, index) => used.has(`ext-${index}`));
out.usedCount = usedCitations.length;
if (usedCitations.length === 0) {
  out.failStage = "no_used_citations";
  console.log(JSON.stringify(out, null, 2));
  process.exit(0);
}
const grounded = assessAnswerClaimSupport(
  question,
  parsed.value.answer,
  usedCitations.map((citation) => ({ text: citation.excerpt, sectionLabel: citation.title })),
);
out.grounded = grounded;
out.failStage = grounded.level === "full" ? null : "claim_support";
out.success = grounded.level === "full";
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), "claim-stage-out.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
