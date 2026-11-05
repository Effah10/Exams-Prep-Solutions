/**
 * Reports whether the configured Supabase project has migration 076 objects.
 * Prints presence only — never secrets. Read-only probes; no search provider calls.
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
const url = env.NEXT_PUBLIC_SUPABASE_URL || "";
const host = (() => {
  try {
    return new URL(url).host;
  } catch {
    return "(invalid url)";
  }
})();
console.log("supabase_host:", host);
console.log(
  "external_search_env:",
  JSON.stringify({
    TUTOR_EXTERNAL_SEARCH: Boolean(env.TUTOR_EXTERNAL_SEARCH),
    TUTOR_EXTERNAL_SEARCH_PROVIDER: env.TUTOR_EXTERNAL_SEARCH_PROVIDER || null,
    TUTOR_EXTERNAL_DEEPSEEK_FALLBACK: env.TUTOR_EXTERNAL_DEEPSEEK_FALLBACK || null,
    TAVILY_API_KEY_present: Boolean(env.TAVILY_API_KEY),
    DEEPSEEK_API_KEY_present: Boolean(env.DEEPSEEK_API_KEY),
  }),
);

const admin = createClient(url, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function probe(name, work) {
  const { error } = await work();
  if (!error) {
    console.log(name + ": present");
    return;
  }
  const msg = String(error.message || "");
  const code = String(error.code || "");
  if (/Could not find the function|schema cache|does not exist|PGRST202|42P01|42703/i.test(msg + code)) {
    console.log(name + ": missing");
    return;
  }
  // Ownership / RLS / business raises mean the object exists.
  if (/TUTOR_FORBIDDEN|TUTOR_INVALID|P0001|42501|PGRST116/i.test(msg + code)) {
    console.log(name + ": present");
    return;
  }
  console.log(name + ": error (" + (code || "unknown") + ")");
}

await probe("rpc.tutor_external_reserve_search", () =>
  admin.rpc("tutor_external_reserve_search", {
    p_student_id: "00000000-0000-4000-8000-000000000001",
    p_operation_id: "00000000-0000-4000-8000-000000000002",
    p_day_key: "2099-01-01",
    p_month_key: "2099-01",
    p_student_day_limit: 1,
    p_app_day_limit: 1,
    p_month_limit: 1,
  }),
);
await probe("table.tutor_external_search_ledger", () => admin.from("tutor_external_search_ledger").select("id").limit(1));
await probe("column.student_tutor_ai_runs.external_citations", () =>
  admin.from("student_tutor_ai_runs").select("external_citations").limit(1),
);
