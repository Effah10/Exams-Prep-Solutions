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
const ledger = await admin
  .from("tutor_external_search_ledger")
  .select("id, status, provider", { count: "exact" })
  .eq("student_id", studentId)
  .gte("created_at", dayKey);

console.log(
  JSON.stringify(
    {
      ledgerCount: ledger.count,
      ledgerError: ledger.error?.message ?? null,
      rows: ledger.data ?? [],
    },
    null,
    2,
  ),
);
