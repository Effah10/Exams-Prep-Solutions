/**
 * Create a short-lived local session for the allowlisted student so the browser
 * can exercise /student/ai-tutor without printing the password.
 */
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

const studentId = process.env.STUDENT_TUTOR_ALLOWLIST;
const { data: userData, error: userError } = await admin.auth.admin.getUserById(studentId);
if (userError || !userData?.user?.email) {
  console.log(JSON.stringify({ ok: false, stage: "getUser", error: userError?.message ?? "no_email" }));
  process.exit(1);
}

const email = userData.user.email;
const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
  type: "magiclink",
  email,
  options: { redirectTo: "http://127.0.0.1:3000/student/ai-tutor" },
});
if (linkError || !linkData) {
  console.log(JSON.stringify({ ok: false, stage: "generateLink", error: linkError?.message ?? "no_link" }));
  process.exit(1);
}

const props = linkData.properties ?? {};
const out = {
  ok: true,
  emailDomain: email.split("@")[1] ?? null,
  actionLink: props.action_link ?? null,
  hashedToken: props.hashed_token ? "present" : null,
  verificationType: props.verification_type ?? null,
};
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), "session-link.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
