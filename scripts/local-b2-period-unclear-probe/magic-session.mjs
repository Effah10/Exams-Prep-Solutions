/**
 * Creates a one-time magiclink token_hash for the allowlisted student so the
 * local browser can open /auth/callback without printing email or secrets.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const outPath = join(dirname(fileURLToPath(import.meta.url)), ".session-callback.url");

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
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const studentId = env.STUDENT_TUTOR_ALLOWLIST;
const { data: userData, error: userError } = await admin.auth.admin.getUserById(studentId);
if (userError || !userData?.user?.email) {
  console.log(JSON.stringify({ ok: false, error: "user_lookup_failed" }));
  process.exit(1);
}

const { data, error } = await admin.auth.admin.generateLink({
  type: "magiclink",
  email: userData.user.email,
  options: { redirectTo: "http://localhost:3000/student/ai-tutor" },
});
if (error || !data?.properties?.hashed_token) {
  console.log(JSON.stringify({ ok: false, error: "link_failed", detail: error?.message ?? null }));
  process.exit(1);
}

const tokenHash = data.properties.hashed_token;
const type = data.properties.verification_type || "magiclink";
const url = `http://localhost:3000/auth/callback?token_hash=${encodeURIComponent(tokenHash)}&type=${encodeURIComponent(type)}&next=${encodeURIComponent("/student/ai-tutor")}`;
writeFileSync(outPath, url, "utf8");
console.log(JSON.stringify({ ok: true, wrote: ".session-callback.url", type }));
