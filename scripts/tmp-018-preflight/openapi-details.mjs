// Read-only: schema metadata for specific objects plus one storage bucket lookup. No rows, no writes.
import fs from "node:fs";

const env = Object.fromEntries(
  fs.readFileSync(".env.local", "utf8").split(/\r?\n/)
    .filter((line) => /^[A-Z_]+=/.test(line))
    .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1).trim().replace(/^"|"$/g, "")]),
);
const url = env.NEXT_PUBLIC_SUPABASE_URL;
const key = env.SUPABASE_SERVICE_ROLE_KEY;
const headers = { apikey: key, Authorization: `Bearer ${key}` };

const spec = await (await fetch(`${url}/rest/v1/`, { headers: { ...headers, Accept: "application/openapi+json" } })).json();

const cols = (name) => Object.entries(spec.definitions?.[name]?.properties ?? {}).map(([c, d]) => `${c}:${d.format ?? d.type}`);
console.log("profiles columns:", cols("profiles").join(", "));
console.log("support_ticket_reply_reads columns:", cols("support_ticket_reply_reads").join(", "));
console.log("student_subject_pins columns:", cols("student_subject_pins").join(", "));

for (const fn of ["admin_save_question", "admin_update_support_ticket", "admin_reply_to_support_ticket", "is_admin", "rls_auto_enable"]) {
  const op = spec.paths?.[`/rpc/${fn}`]?.post;
  const body = op?.parameters?.find((x) => x.in === "body");
  const props = body?.schema?.properties ?? {};
  console.log(`${fn}:`, Object.entries(props).map(([n, d]) => `${n} ${d.format ?? d.type}`).join(", ") || "(no args)");
}

const bucket = await fetch(`${url}/storage/v1/bucket/student-avatars`, { headers });
const b = bucket.ok ? await bucket.json() : null;
console.log("storage bucket student-avatars:", bucket.status, b ? JSON.stringify({ public: b.public, file_size_limit: b.file_size_limit, allowed_mime_types: b.allowed_mime_types }) : "");
