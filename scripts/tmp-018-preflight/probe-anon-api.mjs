// Read-only live API checks with the PUBLIC anon key only (no service role, no writes).
import fs from "node:fs";

const env = Object.fromEntries(
  fs.readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);
const url = env.NEXT_PUBLIC_SUPABASE_URL;
const key = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const headers = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };

async function rpc(name, body = {}) {
  const res = await fetch(`${url}/rest/v1/rpc/${name}`, { method: "POST", headers, body: JSON.stringify(body) });
  const text = await res.text();
  let code = "";
  try { const j = JSON.parse(text); code = j.code ?? ""; } catch { /* not json */ }
  return `${res.status} ${code}`.trim();
}
async function table(name) {
  const res = await fetch(`${url}/rest/v1/${name}?select=*&limit=1`, { headers });
  const text = await res.text();
  let info = "";
  try { const j = JSON.parse(text); info = Array.isArray(j) ? `rows=${j.length}` : (j.code ?? ""); } catch { /* */ }
  return `${res.status} ${info}`;
}

console.log(`target project: ${new URL(url).hostname.split(".")[0]}`);
console.log("anon -> admin_current_access:", await rpc("admin_current_access"));
console.log("anon -> admin_dashboard_summary:", await rpc("admin_dashboard_summary"));
console.log("anon -> admin_team_directory:", await rpc("admin_team_directory"));
console.log("anon -> admin_memberships table:", await table("admin_memberships"));
console.log("anon -> admin_invitations table:", await table("admin_invitations"));
console.log("anon -> admin_audit_logs table:", await table("admin_audit_logs"));
console.log("anon -> profiles table:", await table("profiles"));
console.log("anon -> support_tickets table:", await table("support_tickets"));
// Student features: function must exist (not PGRST202) and refuse anonymous callers.
console.log("anon -> student_list_pinned_subjects:", await rpc("student_list_pinned_subjects"));
console.log("anon -> student_unread_support_ticket_count:", await rpc("student_unread_support_ticket_count"));
