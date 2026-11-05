/**
 * Read-only: recent student tutor AI runs for the allowlisted student (no provider calls).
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
const studentId = env.STUDENT_TUTOR_ALLOWLIST?.split(",")[0]?.trim();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const { data, error } = await admin
  .from("student_tutor_ai_runs")
  .select("id,status,answer_status,insufficient_reason,provider_called,created_at,completed_at")
  .eq("student_id", studentId)
  .order("created_at", { ascending: false })
  .limit(8);

if (error) {
  console.log("runs_read:", error.code || "error", String(error.message || "").slice(0, 160));
  process.exit(0);
}
console.log("recent_runs:", data?.length ?? 0);
for (const row of data ?? []) {
  console.log(
    JSON.stringify({
      status: row.status,
      answer_status: row.answer_status,
      insufficient_reason: row.insufficient_reason,
      provider_called: row.provider_called,
      created_at: row.created_at,
    }),
  );
}
