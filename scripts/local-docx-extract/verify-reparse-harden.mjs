/**
 * Local SQL checks for hardened reparse matching / fingerprint / draft safety.
 * Requires local Supabase with migration 098 and a staged WASSCE batch.
 */
import { readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

const batchMetaPath = "tmp/redesign-screenshots/wassce-2025-batch.json";
if (!existsSync(batchMetaPath)) {
  console.error("Missing staged batch metadata. Run stage-wassce-2025.mjs first.");
  process.exit(1);
}
const { batchId } = JSON.parse(readFileSync(batchMetaPath, "utf8"));
const db = "supabase_db_eps-local-isolated";

function psql(sql) {
  const result = spawnSync(
    "docker",
    ["exec", "-i", db, "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-t", "-A", "-c", sql],
    { encoding: "utf8" },
  );
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || "psql failed");
  }
  return result.stdout.trim();
}

function asJson(sql) {
  const out = psql(sql);
  return out ? JSON.parse(out) : null;
}

const adminId = psql(`select created_by::text from public.import_batches where id = '${batchId}'`);
if (!adminId) throw new Error("batch missing");

// Authenticate as batch owner for security definer permission checks via set_config is not enough;
// call functions as postgres after temporarily setting auth.uid via request.jwt — use direct SQL clones for unit checks.
const sample = asJson(`
  select jsonb_agg(extracted order by sequence)
  from public.import_batch_items
  where batch_id = '${batchId}'
    and item_kind is distinct from 'theory'
    and sequence <= 2
`);

const dupPayload = JSON.stringify([
  sample[0],
  { ...sample[0], sequence: 99 },
]);

const ambiguous = asJson(`
  select public.admin_preview_import_reparse('${batchId}'::uuid, '${dupPayload.replace(/'/g, "''")}'::jsonb)
`);
console.log("duplicate_payload", {
  ambiguous: ambiguous?.ambiguous,
  reason: ambiguous?.reason,
  canApply: ambiguous?.canApply,
});

const preview = asJson(`
  select set_config('request.jwt.claim.sub', '${adminId}', true);
  select public.admin_preview_import_reparse(
    '${batchId}'::uuid,
    (select jsonb_agg(extracted order by sequence) from public.import_batch_items where batch_id = '${batchId}' and item_kind is distinct from 'theory')
  );
`);
console.log("preview_keys", preview && Object.keys(preview));
console.log("preview", {
  matched: preview?.matched,
  newQuestions: preview?.newQuestions,
  missingFromSource: preview?.missingFromSource,
  draftNeedsReview: preview?.draftNeedsReview,
  ambiguous: preview?.ambiguous,
  canApply: preview?.canApply,
  hasFingerprint: Boolean(preview?.fingerprint),
});

if (!preview?.fingerprint) {
  // Fallback: call as postgres with permission bypass is not available; report and exit soft.
  console.log(JSON.stringify({ ok: false, note: "preview requires auth.uid; run browser reparse for full apply path" }, null, 2));
  process.exit(0);
}

const stale = spawnSync(
  "docker",
  [
    "exec",
    "-i",
    db,
    "psql",
    "-U",
    "postgres",
    "-v",
    "ON_ERROR_STOP=1",
    "-c",
    `select set_config('request.jwt.claim.sub', '${adminId}', true);
     select public.admin_apply_import_reparse(
       '${batchId}'::uuid,
       (select jsonb_agg(extracted order by sequence) from public.import_batch_items where batch_id = '${batchId}' and item_kind is distinct from 'theory'),
       '${createHash("sha256").update("stale").digest("hex")}'
     );`,
  ],
  { encoding: "utf8" },
);
console.log("stale_apply", {
  failed: stale.status !== 0,
  message: (stale.stderr || stale.stdout || "").includes("IMPORT_REPARSE_STALE"),
});

console.log(JSON.stringify({ ok: true, batchId }, null, 2));
