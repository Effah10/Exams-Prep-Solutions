/**
 * Local probe: undated exam_policy must return exam_period_unclear with zero
 * AI/search spend. Does not print secrets. Does not mutate historical tutor runs.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function loadEnv() {
  const env = { ...process.env };
  for (const line of readFileSync(join(root, ".env.local"), "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (env[match[1]] == null || env[match[1]] === "") env[match[1]] = value;
  }
  return env;
}

const env = loadEnv();
for (const [key, value] of Object.entries(env)) {
  if (process.env[key] == null) process.env[key] = value;
}

const askUrl = pathToFileURL(join(root, "src/lib/tutor/student/ask.ts")).href;
const configUrl = pathToFileURL(join(root, "src/lib/tutor/answer/config.ts")).href;
const fakeUrl = pathToFileURL(join(root, "src/lib/tutor/answer/providers/fake.ts")).href;
const externalConfigUrl = pathToFileURL(join(root, "src/lib/tutor/external/config.ts")).href;
const memoryUrl = pathToFileURL(join(root, "src/lib/tutor/external/memory-store.ts")).href;
const policyUrl = pathToFileURL(join(root, "src/lib/tutor/external/policy.ts")).href;

const { askStudentTutor } = await import(askUrl);
const { parseTutorAiConfig } = await import(configUrl);
const { createTutorFakeProvider } = await import(fakeUrl);
const { parseTutorExternalSearchConfig } = await import(externalConfigUrl);
const {
  createMemoryExternalBudgetStore,
  createMemoryExternalCacheStore,
  createMemoryProviderQuotaStore,
} = await import(memoryUrl);
const { TUTOR_EXTERNAL_DOMAIN_POLICY_VERSION } = await import(policyUrl);

const studentId = env.STUDENT_TUTOR_ALLOWLIST;
if (!studentId) {
  console.log(JSON.stringify({ ok: false, error: "allowlist_missing" }));
  process.exit(1);
}

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const config = parseTutorAiConfig(process.env);
if (!config.enabled) {
  console.log(JSON.stringify({ ok: false, error: "ai_not_configured" }));
  process.exit(1);
}

const parsedExternal = parseTutorExternalSearchConfig(process.env);
let searchCalls = 0;
const externalConfig = parsedExternal.enabled
  ? parsedExternal
  : {
      enabled: true,
      preferredProvider: "tavily",
      deepseekFallbackEnabled: false,
      tavilyApiKey: "probe-not-used",
      deepseekApiKey: null,
      deepseekBaseUrl: "https://api.deepseek.com",
      maxResults: 3,
      timeoutMs: 8000,
      maxBytes: 250000,
      cacheTtlHours: 24,
      studentDayLimit: 5,
      appDayLimit: 25,
      monthLimit: 300,
      deepseekMonthlySpendCapUsd: 5,
      domainPolicyVersion: TUTOR_EXTERNAL_DOMAIN_POLICY_VERSION,
      allowPaidExtraction: false,
    };
const providers = {
  tavily: {
    id: "tavily",
    async search() {
      searchCalls += 1;
      return { ok: true, hits: [], provider: "tavily", latencyMs: 1 };
    },
  },
};
const external = {
  config: externalConfig,
  providers,
  budget: createMemoryExternalBudgetStore({
    studentDayLimit: externalConfig.studentDayLimit,
    appDayLimit: externalConfig.appDayLimit,
    monthLimit: externalConfig.monthLimit,
  }),
  cache: createMemoryExternalCacheStore(),
  quota: createMemoryProviderQuotaStore(),
};

const subjects = await admin.from("subjects").select("id,name").eq("is_active", true).ilike("name", "%english%").limit(3);
const realSubject = subjects.data?.[0]?.id;
if (!realSubject) {
  console.log(JSON.stringify({ ok: false, error: "english_subject_missing" }));
  process.exit(1);
}

const dayKey = new Date().toISOString().slice(0, 10);
const before = await admin
  .from("tutor_external_search_ledger")
  .select("id", { count: "exact", head: true })
  .eq("student_id", studentId)
  .gte("created_at", dayKey);

const question = "What are the official WASSCE rules about mobile phones in the examination hall?";
const operationId = randomUUID();
let beginCalls = 0;
let providerCalls = 0;
const fake = createTutorFakeProvider("ok");
const provider = {
  id: fake.id,
  model: fake.model,
  async assess(input) {
    providerCalls += 1;
    return fake.assess(input);
  },
};

const asked = await askStudentTutor({
  studentId,
  mode: "allowlist",
  request: {
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: realSubject,
    levelCode: "shs",
    languageCode: "en",
    question,
    operationId,
  },
  documents: [],
  search: {
    async search() {
      return {
        approvedTeaching: false,
        evidence: {
          teaching: [],
          syllabus: [],
          queryTruncated: false,
          teachingOmitted: false,
          reason: "no_approved_match",
        },
      };
    },
    async citations() {
      return [];
    },
  },
  config,
  provider,
  store: {
    async read() {
      return null;
    },
    async begin() {
      beginCalls += 1;
      throw new Error("begin_should_not_run_for_period_unclear");
    },
    async markDispatched() {
      return false;
    },
    async complete() {
      return { idempotent: false };
    },
    async readExpansion() {
      return { status: "absent", phrases: [], errorCode: null, latencyMs: null };
    },
    async markExpansionDispatched() {
      return { acquired: false, status: "absent", phrases: [] };
    },
    async completeExpansion() {},
  },
  operationId,
  external,
});

const after = await admin
  .from("tutor_external_search_ledger")
  .select("id", { count: "exact", head: true })
  .eq("student_id", studentId)
  .gte("created_at", dayKey);

console.log(
  JSON.stringify(
    {
      ok: asked.ok,
      insufficientReason: asked.ok ? asked.result.insufficientReason : null,
      providerCalled: asked.ok ? asked.result.providerCalled : null,
      answerMode: asked.ok ? asked.result.answerMode : null,
      error: asked.ok ? null : asked.error,
      searchCalls,
      beginCalls,
      providerCalls,
      ledgerBefore: before.count ?? null,
      ledgerAfter: after.count ?? null,
      envExternalEnabled: parsedExternal.enabled === true,
      deepseekFallback: externalConfig.deepseekFallbackEnabled,
      preferredProvider: externalConfig.preferredProvider,
    },
    null,
    2,
  ),
);

if (
  !asked.ok ||
  asked.result.insufficientReason !== "exam_period_unclear" ||
  asked.result.providerCalled !== false ||
  searchCalls !== 0 ||
  beginCalls !== 0 ||
  providerCalls !== 0 ||
  (before.count ?? 0) !== (after.count ?? 0)
) {
  process.exit(1);
}
