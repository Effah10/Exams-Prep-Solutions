/**
 * Reproduce production starting state for cleanup shells, then:
 *   160 repair → full 159 migration → cleanup + draft-reset verifies.
 * Disposable local only. Does not touch hosted SQL or migration history recording.
 */
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { Client: PgClient } = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");

function statusEnv() {
  const out = spawnSync("npx", ["supabase", "status", "-o", "env"], {
    cwd: root,
    shell: true,
    encoding: "utf8",
  });
  if (out.status !== 0) throw new Error(out.stderr || "supabase status failed");
  for (const line of out.stdout.split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)="?(.*?)"?$/.exec(line.trim());
    if (!m) continue;
    process.env[m[1]] = m[2];
  }
  if (process.env.API_URL) process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.API_URL;
  if (process.env.ANON_KEY) process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.ANON_KEY;
  if (process.env.SERVICE_ROLE_KEY) process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SERVICE_ROLE_KEY;
}

statusEnv();
const dbUrl = process.env.DB_URL;
if (!dbUrl) throw new Error("DB_URL missing");

/** Exact production body from diagnostic (CRLF + content.delete + not_owner). */
const productionCleanupShells = String.raw`CREATE OR REPLACE FUNCTION public.admin_cleanup_import_shells(p_batch_ids uuid[], p_confirm boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '3s'
AS $function$
declare
  batch_id uuid;
  b public.import_batches%rowtype;
  outcome text;
  reason text;
  results jsonb := '[]'::jsonb;
begin
  if not public.admin_has_permission('content.delete') then
    raise exception 'ADMIN_PERMISSION_DENIED' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_batch_ids), 0) not between 1 and 100 then
    raise exception 'IMPORT_INVALID_PAYLOAD' using errcode = '22023';
  end if;

  for batch_id in select distinct id from unnest(p_batch_ids) as ids(id) order by id
  loop
    if p_confirm then
      select * into b from public.import_batches where id = batch_id for update;
    else
      select * into b from public.import_batches where id = batch_id;
    end if;

    outcome := 'protected';
    reason := 'unknown';

    if b.id is null then
      reason := 'unknown';
    elsif b.created_by is distinct from auth.uid() then
      reason := 'not_owner';
    elsif b.status is distinct from 'abandoned' then
      reason := 'not_abandoned';
    elsif b.exam_paper_id is not null then
      reason := 'has_paper';
    elsif b.import_group_id is not null then
      reason := 'has_paper';
    elsif b.storage_path is not null then
      reason := 'has_storage';
    elsif b.answer_key is not null or b.answer_match_summary is not null then
      reason := 'has_answers';
    elsif exists (select 1 from public.import_batch_items i where i.batch_id = b.id) then
      reason := 'has_items';
    elsif exists (select 1 from public.import_batch_sections s where s.batch_id = b.id) then
      reason := 'has_sections';
    elsif b.extracted_at is not null or b.completed_at is not null then
      reason := 'has_items';
    else
      outcome := 'eligible';
      reason := null;
      if p_confirm then
        perform public.admin_write_audit(
          auth.uid(),
          'import_delete_abandoned',
          'import_batches',
          b.id,
          jsonb_build_object('filename', b.source_filename, 'sha256', b.source_sha256, 'emptyShell', true)
        );
        delete from public.import_batches where id = b.id;
        outcome := 'deleted';
      end if;
    end if;

    results := results || jsonb_build_array(
      case
        when reason is null then jsonb_build_object('id', batch_id, 'outcome', outcome)
        else jsonb_build_object('id', batch_id, 'outcome', outcome, 'reason', reason)
      end
    );
  end loop;

  return results;
end;
$function$;`;

// Force CRLF inside the function body the way production stores it.
const productionWithCrlf = productionCleanupShells.replace(
  /AS \$function\$\n([\s\S]*?)\n\$function\$;/m,
  (_m, body) => `AS $function$\r\n${body.replace(/\n/g, "\r\n")}\r\n$function$;`,
);

const sql160 = fs.readFileSync(
  path.join(root, "supabase/migrations/20261209160000_160_cleanup_shells_cross_uploader.sql"),
  "utf8",
);
const sql159 = fs.readFileSync(
  path.join(root, "supabase/migrations/20261209150000_159_draft_reset_safety.sql"),
  "utf8",
);

const pg = new PgClient({ connectionString: dbUrl });
await pg.connect();

function log(step, detail = "") {
  console.log(`==> ${step}${detail ? `: ${detail}` : ""}`);
}

try {
  log("1 install exact production cleanup shells (CRLF + not_owner + content.delete)");
  await pg.query(productionWithCrlf);
  const pre = await pg.query(`
    select
      (position(E'created_by is distinct from auth.uid()' in pg_get_functiondef(oid)) > 0) as has_owner,
      (position(E'reason := ''not_owner''' in pg_get_functiondef(oid)) > 0) as has_not_owner,
      (position('content.delete' in pg_get_functiondef(oid)) > 0) as has_delete,
      (position(E'\\r\\n' in pg_get_functiondef(oid)) > 0) as has_crlf
    from (select 'public.admin_cleanup_import_shells(uuid[],boolean)'::regprocedure as oid) s
  `);
  const p = pre.rows[0];
  if (!p.has_owner || !p.has_not_owner || !p.has_delete) {
    throw new Error(`prestate mismatch: ${JSON.stringify(p)}`);
  }
  log("prestate ok", JSON.stringify(p));

  log("2 apply migration 160 (full file)");
  await pg.query(sql160);

  const mid = await pg.query(`
    select
      (position(E'created_by is distinct from auth.uid()' in d) = 0) as no_owner,
      (position(E'reason := ''not_owner''' in d) = 0) as no_not_owner,
      (position('content.delete' in d) > 0) as has_delete
    from (select pg_get_functiondef('public.admin_cleanup_import_shells(uuid[],boolean)'::regprocedure) as d) s
  `);
  if (!mid.rows[0].no_owner || !mid.rows[0].no_not_owner || !mid.rows[0].has_delete) {
    throw new Error(`after 160 mismatch: ${JSON.stringify(mid.rows[0])}`);
  }
  log("after 160 ok", JSON.stringify(mid.rows[0]));

  log("3 apply complete migration 159 (full file, not verifier-only)");
  await pg.query(sql159);

  const draftFns = await pg.query(`
    select
      to_regprocedure('public.admin_preview_draft_reset(text,uuid,uuid)') is not null as preview,
      to_regprocedure('public.admin_confirm_draft_reset(text,uuid,uuid,jsonb)') is not null as confirm,
      to_regprocedure('public.draft_reset_question_keep_reason(uuid,uuid[],uuid,boolean)') is not null as keep_reason,
      to_regprocedure('public.admin_claim_import_storage_cleanup(integer)') is not null as claim
  `);
  const d = draftFns.rows[0];
  if (!d.preview || !d.confirm || !d.keep_reason || !d.claim) {
    throw new Error(`159 functions missing: ${JSON.stringify(d)}`);
  }
  log("after 159 draft-reset functions ok", JSON.stringify(d));
} finally {
  await pg.end();
}

function runNode(script) {
  log(`run ${script}`);
  const out = spawnSync(process.execPath, [path.join(root, script)], {
    cwd: root,
    encoding: "utf8",
    shell: false,
    env: process.env,
  });
  process.stdout.write(out.stdout || "");
  process.stderr.write(out.stderr || "");
  if (out.status !== 0) {
    throw new Error(`${script} exited ${out.status}`);
  }
}

runNode("scripts/verify-cleanup-shells-160.mjs");
runNode("scripts/verify-draft-reset-157.mjs");

log("sequence complete: 160 → full 159 → both verifies PASS");
console.log(
  JSON.stringify(
    {
      stagingApplyOrder: [
        "20261209160000_160_cleanup_shells_cross_uploader.sql",
        "20261209150000_159_draft_reset_safety.sql",
      ],
      note: "Do not record failed partial pastes as applied. Apply 160 then 159 as SQL files.",
    },
    null,
    2,
  ),
);
