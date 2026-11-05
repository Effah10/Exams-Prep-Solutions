/**
 * Full student ask path for the private-2026 mobile-phone question.
 * Live cache + PDF follow (no Tavily when warm) + DeepSeek generation.
 */
import { randomUUID, createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
for (const line of readFileSync(join(root, ".env.local"), "utf8").split(/\r?\n/)) {
  const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
  if (!match) continue;
  let value = match[2].trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1);
  }
  if (process.env[match[1]] == null || process.env[match[1]] === "") process.env[match[1]] = value;
}

const { parseTutorAiConfig } = await import(pathToFileURL(join(root, "src/lib/tutor/answer/config.ts")).href);
const { createDeepSeekProvider } = await import(
  pathToFileURL(join(root, "src/lib/ai/theory-assessment/providers/deepseek.ts")).href
);
const { askStudentTutor, TUTOR_EXAM_POLICY_QUESTION_HASH_PREFIX } = await import(
  pathToFileURL(join(root, "src/lib/tutor/student/ask.ts")).href
);
const { MemoryStudentTutorStore } = await import(
  pathToFileURL(join(root, "src/lib/tutor/student/memory-store.ts")).href
);
const { parseTutorExternalSearchConfig } = await import(
  pathToFileURL(join(root, "src/lib/tutor/external/config.ts")).href
);
const { createTavilySearchProvider } = await import(
  pathToFileURL(join(root, "src/lib/tutor/external/providers/tavily.ts")).href
);
const { createMemoryExternalBudgetStore, createMemoryProviderQuotaStore } = await import(
  pathToFileURL(join(root, "src/lib/tutor/external/memory-store.ts")).href
);
const { classifyTutorQuestion } = await import(pathToFileURL(join(root, "src/lib/tutor/answer/modes.ts")).href);

const question =
  "For Ghana WASSCE private candidates in 2026, what are the official rules about taking mobile phones into the examination hall?";
const subjectId = "11111111-1111-4111-8111-111111111111";
const studentId = process.env.STUDENT_TUTOR_ALLOWLIST;
const operationId = randomUUID();

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const externalConfig = parseTutorExternalSearchConfig(process.env);
if (!externalConfig.enabled) {
  console.log(JSON.stringify({ error: "external_disabled" }));
  process.exit(1);
}

const cache = {
  async get(key) {
    const { data } = await admin
      .from("tutor_external_search_cache")
      .select("hits,provider,domain_policy_version,expires_at")
      .eq("cache_key", key)
      .maybeSingle();
    if (!data) return null;
    if (data.expires_at && new Date(data.expires_at).getTime() < Date.now()) return null;
    return {
      hits: Array.isArray(data.hits) ? data.hits : [],
      provider: data.provider,
      domainPolicyVersion: data.domain_policy_version,
      expiresAt: data.expires_at ? new Date(data.expires_at).getTime() : Date.now() + 3600_000,
    };
  },
  async set(key, entry) {
    await admin.from("tutor_external_search_cache").upsert({
      cache_key: key,
      hits: entry.hits,
      provider: entry.provider,
      domain_policy_version: entry.domainPolicyVersion,
      expires_at: new Date(entry.expiresAt).toISOString(),
    });
  },
};

const external = {
  config: externalConfig,
  providers: {
    tavily: createTavilySearchProvider({ apiKey: externalConfig.tavilyApiKey, timeoutMs: externalConfig.timeoutMs }),
  },
  budget: createMemoryExternalBudgetStore({
    studentDayLimit: externalConfig.studentDayLimit,
    appDayLimit: externalConfig.appDayLimit,
    monthLimit: externalConfig.monthLimit,
  }),
  cache,
  quota: createMemoryProviderQuotaStore(),
};

const aiConfig = parseTutorAiConfig(process.env);
if (!aiConfig.enabled) {
  console.log(JSON.stringify({ error: "ai_disabled" }));
  process.exit(1);
}

const store = new MemoryStudentTutorStore(5);
store.allowance.push(studentId);
const provider = createDeepSeekProvider({
  apiKey: aiConfig.apiKey,
  model: aiConfig.model,
  baseUrl: aiConfig.baseUrl,
});

const asked = await askStudentTutor({
  studentId,
  mode: "allowlist",
  request: {
    operationId,
    question,
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId,
    levelCode: "shs",
    languageCode: "en",
  },
  documents: [],
  config: aiConfig,
  provider,
  store,
  operationId,
  external,
});

const out = {
  classification: classifyTutorQuestion(question, subjectId),
  hashPrefix: TUTOR_EXAM_POLICY_QUESTION_HASH_PREFIX,
  questionHashPrefix: createHash("sha256")
    .update(`${TUTOR_EXAM_POLICY_QUESTION_HASH_PREFIX}${question.toLocaleLowerCase("en")}`)
    .digest("hex")
    .slice(0, 12),
  deepseekFallback: externalConfig.deepseekFallbackEnabled,
  maxBytes: externalConfig.maxBytes,
  ask: asked.ok
    ? {
        ok: true,
        status: asked.result.status,
        insufficientReason: asked.result.insufficientReason,
        answerMode: asked.result.answerMode,
        answerVerified: asked.result.answerVerified,
        providerCalled: asked.result.providerCalled,
        answerPreview: asked.result.answer ? asked.result.answer.slice(0, 600) : null,
        externalCitationUrls: (asked.result.externalCitations || []).map((c) => c.url),
        externalExcerptPreview: (asked.result.externalCitations || [])[0]?.excerpt?.slice(0, 220) ?? null,
      }
    : { ok: false, error: asked.error },
};
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), "ask-full-path-out.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
