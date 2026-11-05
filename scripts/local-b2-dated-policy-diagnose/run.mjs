/**
 * Read-only diagnosis of latest same-day exam_policy tutor / search rows.
 * Prints no secrets or student identifiers.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const env = { ...process.env };
for (const line of readFileSync(join(root, ".env.local"), "utf8").split(/\r?\n/)) {
  const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
  if (!match) continue;
  let value = match[2].trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1);
  }
  if (env[match[1]] == null || env[match[1]] === "") env[match[1]] = value;
}

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const studentId = env.STUDENT_TUTOR_ALLOWLIST;
const dayKey = new Date().toISOString().slice(0, 10);
const question =
  "For Ghana WASSCE school candidates in 2026, what are the official rules about taking mobile phones into the examination hall?";
const plainHash = createHash("sha256").update(question.toLocaleLowerCase("en")).digest("hex");
const policyHash = createHash("sha256")
  .update(`b2-exam-policy-v1:${question.toLocaleLowerCase("en")}`)
  .digest("hex");

function redactId(id) {
  if (typeof id !== "string" || id.length < 8) return null;
  return `${id.slice(0, 4)}…${id.slice(-4)}`;
}

const tables = [
  "tutor_external_search_ledger",
  "student_tutor_runs",
  "tutor_external_search_cache",
];

const tableProbe = {};
for (const table of tables) {
  const probe = await admin.from(table).select("*", { count: "exact", head: true }).limit(1);
  tableProbe[table] = { ok: !probe.error, error: probe.error?.message ?? null, countHint: probe.count };
}

const ledger = await admin
  .from("tutor_external_search_ledger")
  .select("*")
  .eq("student_id", studentId)
  .gte("created_at", `${dayKey}T00:00:00.000Z`)
  .order("created_at", { ascending: false })
  .limit(10);

const runs = await admin
  .from("student_tutor_runs")
  .select(
    "id, status, answer_status, insufficient_reason, provider_called, question_hash, created_at, completed_at, resumed, provider, model, operation_id",
  )
  .eq("student_id", studentId)
  .gte("created_at", `${dayKey}T00:00:00.000Z`)
  .order("created_at", { ascending: false })
  .limit(15);

const byHash = await admin
  .from("student_tutor_runs")
  .select("id, status, answer_status, insufficient_reason, provider_called, question_hash, created_at")
  .eq("student_id", studentId)
  .in("question_hash", [plainHash, policyHash])
  .order("created_at", { ascending: false })
  .limit(10);

console.log(
  JSON.stringify(
    {
      dayKey,
      tableProbe,
      questionHashKind: {
        plainPrefix: plainHash.slice(0, 10),
        policyPrefix: policyHash.slice(0, 10),
      },
      ledgerError: ledger.error?.message ?? null,
      ledgerCount: ledger.data?.length ?? 0,
      ledger: (ledger.data ?? []).map((row) => ({
        id: redactId(row.id),
        status: row.status,
        provider: row.provider,
        cacheHit: row.cache_hit ?? row.cacheHit ?? null,
        createdAt: row.created_at,
        updatedAt: row.updated_at ?? null,
        dayKey: row.day_key ?? row.dayKey ?? null,
        operationId: redactId(row.operation_id ?? row.operationId),
        keys: Object.keys(row).sort(),
      })),
      runsError: runs.error?.message ?? null,
      runs: (runs.data ?? []).map((row) => ({
        id: redactId(row.id),
        status: row.status,
        answerStatus: row.answer_status,
        reason: row.insufficient_reason,
        providerCalled: row.provider_called,
        questionHashPrefix: typeof row.question_hash === "string" ? row.question_hash.slice(0, 10) : null,
        hashKind:
          row.question_hash === policyHash ? "b2-exam-policy-v1" : row.question_hash === plainHash ? "plain" : "other",
        createdAt: row.created_at,
        provider: row.provider,
        model: row.model,
      })),
      matchingQuestionRunsError: byHash.error?.message ?? null,
      matchingQuestionRuns: (byHash.data ?? []).map((row) => ({
        id: redactId(row.id),
        status: row.status,
        answerStatus: row.answer_status,
        reason: row.insufficient_reason,
        providerCalled: row.provider_called,
        hashKind:
          row.question_hash === policyHash ? "b2-exam-policy-v1" : row.question_hash === plainHash ? "plain" : "other",
        createdAt: row.created_at,
      })),
    },
    null,
    2,
  ),
);
