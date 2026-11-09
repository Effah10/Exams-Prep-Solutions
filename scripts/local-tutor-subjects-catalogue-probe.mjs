/**
 * Read-only probe: compare hosted subjects table vs Ghana WASSCE catalogue definitions.
 * Does not insert, update, approve or delete.
 */
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function loadEnvLocal() {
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
}

loadEnvLocal();

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}

const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

const { data, error } = await admin
  .from("subjects")
  .select("id, name, slug, is_core, is_active, display_order")
  .order("display_order")
  .order("name");

if (error) {
  console.error("subjects query failed:", error.message);
  process.exit(1);
}

const rows = data ?? [];
const bySlug = Object.fromEntries(rows.map((row) => [row.slug, row]));
const needed = [
  "english-language",
  "mathematics",
  "core-mathematics",
  "additional-mathematics",
  "integrated-science",
  "social-studies",
  "economics",
  "government",
  "chemistry",
  "physics",
  "biology",
  "geography",
];

console.log(JSON.stringify({
  host: new URL(url).host,
  count: rows.length,
  names: rows.map((row) => row.name),
  slugs: rows.map((row) => row.slug),
  activeCount: rows.filter((row) => row.is_active).length,
  inactiveCount: rows.filter((row) => !row.is_active).length,
  needed: Object.fromEntries(needed.map((slug) => [slug, bySlug[slug] ? { id: bySlug[slug].id, name: bySlug[slug].name, active: bySlug[slug].is_active } : null])),
}, null, 2));
