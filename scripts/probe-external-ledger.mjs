/**
 * Read-only: list recent external search ledger rows (no provider calls).
 */
import { createClient } from "@supabase/supabase-js";
import fs from "node:fs";
import path from "node:path";

function loadEnv(file) {
  const text = fs.readFileSync(file, "utf8");
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith("#")) continue;
    const i = line.indexOf("=");
    if (i < 0) continue;
    const key = line.slice(0, i).trim();
    let value = line.slice(i + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

const env = loadEnv(path.resolve("scripts", "..", ".env.local"));
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const { data, error } = await admin
  .from("tutor_external_search_ledger")
  .select("id,student_id,operation_id,status,provider,cache_hit,charge_state,day_key,created_at,completed_at")
  .order("created_at", { ascending: false })
  .limit(10);

if (error) {
  console.log("ledger_read:", error.code || "error", String(error.message || "").slice(0, 160));
  process.exit(0);
}
console.log("ledger_rows:", data?.length ?? 0);
for (const row of data ?? []) {
  console.log(
    JSON.stringify({
      status: row.status,
      provider: row.provider,
      charge_state: row.charge_state,
      cache_hit: row.cache_hit,
      day_key: row.day_key,
      created_at: row.created_at,
    }),
  );
}
