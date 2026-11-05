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
const question =
  "For Ghana WASSCE school candidates in 2026, what are the official rules about taking mobile phones into the examination hall?";
const plainHash = createHash("sha256").update(question.toLocaleLowerCase("en")).digest("hex");
const policyHash = createHash("sha256")
  .update(`b2-exam-policy-v1:${question.toLocaleLowerCase("en")}`)
  .digest("hex");

const runs = await admin
  .from("student_tutor_ai_runs")
  .select(
    "id,status,answer_status,insufficient_reason,provider_called,question_hash,created_at,provider,model,external_citations",
  )
  .eq("student_id", studentId)
  .gte("created_at", "2026-11-03T00:00:00.000Z")
  .order("created_at", { ascending: false })
  .limit(20);

const ledger = await admin
  .from("tutor_external_search_ledger")
  .select("id,status,provider,cache_hit,day_key,month_key,created_at,operation_id,student_id")
  .eq("student_id", studentId)
  .order("created_at", { ascending: false })
  .limit(20);

console.log(
  JSON.stringify(
    {
      runsError: runs.error?.message ?? null,
      runs: (runs.data ?? []).map((row) => ({
        idPrefix: String(row.id).slice(0, 8),
        status: row.status,
        answerStatus: row.answer_status,
        reason: row.insufficient_reason,
        providerCalled: row.provider_called,
        hashKind:
          row.question_hash === policyHash ? "b2-exam-policy-v1" : row.question_hash === plainHash ? "plain" : "other",
        createdAt: row.created_at,
        provider: row.provider,
        externalCitationCount: Array.isArray(row.external_citations) ? row.external_citations.length : 0,
      })),
      ledgerError: ledger.error?.message ?? null,
      ledger: (ledger.data ?? []).map((row) => ({
        status: row.status,
        provider: row.provider,
        cacheHit: row.cache_hit,
        dayKey: row.day_key,
        createdAt: row.created_at,
        opPrefix: String(row.operation_id).slice(0, 8),
      })),
    },
    null,
    2,
  ),
);
