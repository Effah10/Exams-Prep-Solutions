/**
 * Reproduce the 159 verify failure against the 156 owner-gated cleanup shells body,
 * apply migration 160 repair, and exercise cross-uploader cleanup behaviour.
 * Disposable local Supabase only.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { createHash, randomUUID } from "node:crypto";

function sha(label) {
  return createHash("sha256").update(label).digest("hex");
}

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { Client: PgClient } = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");

function envFromStatus() {
  const raw = execSync("npx supabase status -o env", { encoding: "utf8", cwd: root });
  const out = {};
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!m) continue;
    out[m[1]] = m[2].replace(/^"|"$/g, "");
  }
  return out;
}

const status = envFromStatus();
const API = status.API_URL || "http://127.0.0.1:55430";
const DB_URL = status.DB_URL || "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const SERVICE = status.SERVICE_ROLE_KEY;
const ANON = status.ANON_KEY;

const admin = createClient(API, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok), detail: String(detail ?? "") });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

const ownerBody = fs.readFileSync(
  path.join(root, "supabase/migrations/20261208160000_156_import_history_hide_and_draft_revision.sql"),
  "utf8",
);
const start = ownerBody.indexOf("create or replace function public.admin_cleanup_import_shells");
const end = ownerBody.indexOf("\n-- Exclude history-hidden", start);
assert.ok(start >= 0 && end > start, "locate 156 cleanup shells body");
const polluted = ownerBody.slice(start, end);

const verify159 = `
do $draft_reset_retarget_verify$
declare
  signature text := 'public.admin_cleanup_import_shells(uuid[],boolean)';
  definition text;
begin
  definition := pg_get_functiondef(to_regprocedure(signature));
  if definition is null then
    raise exception 'Missing destructive RPC %', signature;
  end if;
  if position('content.delete' in definition) = 0 then
    raise exception '% missing content.delete permission', signature;
  end if;
  if position('created_by <> v_uid' in definition) > 0
     or position('created_by is distinct from auth.uid()' in definition) > 0
     or position('reason := ''not_owner''' in definition) > 0 then
    raise exception '% still has owner-only denial', signature;
  end if;
end;
$draft_reset_retarget_verify$;
`;

const repair160 = fs.readFileSync(
  path.join(root, "supabase/migrations/20261209160000_160_cleanup_shells_cross_uploader.sql"),
  "utf8",
);

const pgClient = new PgClient({ connectionString: DB_URL });
await pgClient.connect();

try {
  // Simulate production: content.delete gate but restored 156 owner branch (157 strip no-op).
  let pollutedWithDelete = polluted.replace(
    "admin_has_permission('content.edit')",
    "admin_has_permission('content.delete')",
  );
  await pgClient.query(pollutedWithDelete);

  let failed = false;
  let message = "";
  try {
    await pgClient.query(verify159);
  } catch (error) {
    failed = true;
    message = error.message || String(error);
  }
  check(
    "reproduce_159_owner_denial_failure",
    failed && /still has owner-only denial/i.test(message),
    message,
  );

  await pgClient.query(repair160);
  await pgClient.query(verify159);
  check("verify_passes_after_160", true);

  const def = await pgClient.query(
    `select pg_get_functiondef('public.admin_cleanup_import_shells(uuid[],boolean)'::regprocedure) as def`,
  );
  const body = def.rows[0].def;
  check("repaired_has_content_delete", body.includes("content.delete"));
  check(
    "repaired_no_owner_deny",
    !body.includes("created_by is distinct from auth.uid()") && !body.includes("not_owner"),
  );
  check(
    "repaired_keeps_shell_protections",
    body.includes("has_paper") && body.includes("has_storage") && body.includes("has_items"),
  );

  const stamp = Date.now();
  const emailA = `cleanup-a-${stamp}@example.test`;
  const emailB = `cleanup-b-${stamp}@example.test`;
  const emailC = `cleanup-c-${stamp}@example.test`;
  const password = "Passw0rd!cleanup160";

  const teamInsert = await admin.from("admin_teams").insert({ name: `Cleanup 160 ${stamp}` }).select("id").single();
  if (teamInsert.error) throw teamInsert.error;
  const teamId = teamInsert.data.id;

  async function ensureUser(email, level, permissions) {
    const created = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: email },
    });
    if (created.error) throw created.error;
    const id = created.data.user.id;
    await admin.from("profiles").update({ role: "admin", is_active: true }).eq("id", id);
    const boot = await admin.rpc("admin_bootstrap_membership", {
      p_user_id: id,
      p_level: level,
      p_team_id: level === "super_admin" ? null : teamId,
      p_manager_id: null,
      p_permissions: permissions,
      p_delegable: [],
      p_note: `verify-cleanup-shells-160 ${stamp}`,
    });
    if (boot.error) throw boot.error;
    return id;
  }

  const idA = await ensureUser(emailA, "client_admin", ["content.view", "content.edit", "content.delete"]);
  await ensureUser(emailB, "client_admin", ["content.view", "content.edit", "content.delete"]);
  await ensureUser(emailC, "client_admin", ["content.view", "content.edit"]);

  const batchId = randomUUID();
  await pgClient.query(
    `insert into public.import_batches
      (id, created_by, status, source_filename, source_sha256, source_bytes, document_role)
     values ($1::uuid, $2::uuid, 'abandoned', 'shell-a.docx', $3, 12, 'questions')`,
    [batchId, idA, sha(`shell-a-${stamp}`)],
  );

  async function asUser(email) {
    const client = createClient(API, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
    const { error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw error;
    return client;
  }

  const clientB = await asUser(emailB);
  const preview = await clientB.rpc("admin_cleanup_import_shells", {
    p_batch_ids: [batchId],
    p_confirm: false,
  });
  check(
    "cross_uploader_preview_eligible",
    !preview.error && preview.data?.[0]?.outcome === "eligible",
    preview.error?.message,
  );

  const confirmed = await clientB.rpc("admin_cleanup_import_shells", {
    p_batch_ids: [batchId],
    p_confirm: true,
  });
  check(
    "cross_uploader_confirm_deleted",
    !confirmed.error && confirmed.data?.[0]?.outcome === "deleted",
    confirmed.error?.message,
  );

  const gone = await pgClient.query(`select 1 from public.import_batches where id = $1::uuid`, [batchId]);
  check("batch_row_removed", gone.rowCount === 0);

  const batchId2 = randomUUID();
  await pgClient.query(
    `insert into public.import_batches
      (id, created_by, status, source_filename, source_sha256, source_bytes, document_role)
     values ($1::uuid, $2::uuid, 'abandoned', 'shell-c.docx', $3, 12, 'questions')`,
    [batchId2, idA, sha(`shell-c-${stamp}`)],
  );
  const clientC = await asUser(emailC);
  const denied = await clientC.rpc("admin_cleanup_import_shells", {
    p_batch_ids: [batchId2],
    p_confirm: true,
  });
  check(
    "editor_without_delete_denied",
    Boolean(denied.error) && (denied.error.code === "42501" || /ADMIN_PERMISSION_DENIED/i.test(denied.error.message || "")),
    denied.error?.message,
  );

  const batchId3 = randomUUID();
  await pgClient.query(
    `insert into public.import_batches
      (id, created_by, status, source_filename, source_sha256, source_bytes, document_role, storage_path)
     values ($1::uuid, $2::uuid, 'abandoned', 'kept.docx', $3, 12, 'questions', $4)`,
    [batchId3, idA, sha(`kept-${stamp}`), `${batchId3}/file.docx`],
  );
  const protectedRow = await clientB.rpc("admin_cleanup_import_shells", {
    p_batch_ids: [batchId3],
    p_confirm: true,
  });
  check(
    "storage_shell_protected",
    !protectedRow.error &&
      protectedRow.data?.[0]?.outcome === "protected" &&
      protectedRow.data?.[0]?.reason === "has_storage",
    JSON.stringify(protectedRow.data?.[0] ?? protectedRow.error),
  );
} finally {
  await pgClient.end();
}

const failedRows = results.filter((row) => !row.ok);
if (failedRows.length) {
  console.error(`\n${failedRows.length} failed`);
  process.exit(1);
}
console.log(`\nAll ${results.length} checks passed`);
