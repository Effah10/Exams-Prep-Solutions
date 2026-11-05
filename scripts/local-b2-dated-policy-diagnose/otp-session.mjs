import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
for (const line of readFileSync(join(root, ".env.local"), "utf8").split(/\r?\n/)) {
  const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
  if (!match) continue;
  let value = match[2].trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1);
  }
  if (process.env[match[1]] == null || process.env[match[1]] === "") process.env[match[1]] = value;
}

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const studentId = process.env.STUDENT_TUTOR_ALLOWLIST;
const { data: userData } = await admin.auth.admin.getUserById(studentId);
const email = userData.user.email;
const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({ type: "magiclink", email });
if (linkError) {
  console.log(JSON.stringify({ ok: false, error: linkError.message }));
  process.exit(1);
}
const tokenHash = linkData.properties.hashed_token;
const { data, error } = await anon.auth.verifyOtp({ token_hash: tokenHash, type: "email" });
if (error || !data.session) {
  console.log(JSON.stringify({ ok: false, stage: "verifyOtp", error: error?.message ?? "no_session" }));
  process.exit(1);
}

const session = data.session;
const projectRef = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname.split(".")[0];
const cookieName = `sb-${projectRef}-auth-token`;
const payload = JSON.stringify({
  access_token: session.access_token,
  refresh_token: session.refresh_token,
  expires_at: session.expires_at,
  expires_in: session.expires_in,
  token_type: session.token_type,
  user: session.user,
});
// @supabase/ssr stores base64- prefixed JSON, often chunked
const encoded = `base64-${Buffer.from(payload).toString("base64")}`;
const out = {
  ok: true,
  cookieName,
  encodedLen: encoded.length,
  userId: session.user.id,
  expiresAt: session.expires_at,
  // Keep tokens out of console; write for one-shot browser injection then delete.
  encoded,
};
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), "otp-session.json"), JSON.stringify(out));
console.log(JSON.stringify({ ok: true, cookieName, encodedLen: encoded.length, userId: session.user.id }));
