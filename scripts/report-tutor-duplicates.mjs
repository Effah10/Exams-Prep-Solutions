#!/usr/bin/env node
/**
 * Read-only report of tutor duplicate candidates via admin_report_tutor_duplicate_candidates.
 *
 * Usage:
 *   CONFIRM_TUTOR_DUP_REPORT=1 node scripts/report-tutor-duplicates.mjs
 *
 * Requires migration 083 applied and credentials in .env.local:
 *   NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (or authenticated user session is not used here).
 *
 * Does nothing unless CONFIRM_TUTOR_DUP_REPORT=1 is set explicitly.
 */
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function loadEnvLocal() {
  try {
    const raw = readFileSync(resolve(process.cwd(), ".env.local"), "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const i = trimmed.indexOf("=");
      if (i < 1) continue;
      const key = trimmed.slice(0, i).trim();
      let value = trimmed.slice(i + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      if (!process.env[key]) process.env[key] = value;
    }
  } catch {
    /* optional */
  }
}

loadEnvLocal();

if (process.env.CONFIRM_TUTOR_DUP_REPORT !== "1") {
  console.error("Refusing to run: set CONFIRM_TUTOR_DUP_REPORT=1 to call the read-only duplicate report RPC.");
  console.error("Example: CONFIRM_TUTOR_DUP_REPORT=1 node scripts/report-tutor-duplicates.mjs");
  process.exit(1);
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
if (!url || !key) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL and a Supabase key (SUPABASE_SERVICE_ROLE_KEY recommended).");
  process.exit(1);
}

const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const { data, error } = await supabase.rpc("admin_report_tutor_duplicate_candidates");

if (error) {
  console.error("RPC failed:", error.message);
  if (/function .* does not exist/i.test(error.message)) {
    console.error("Apply migration 083 (20261109160000_083_tutor_curriculum_document.sql) before running this report.");
  }
  process.exit(1);
}

console.log(JSON.stringify(data, null, 2));
