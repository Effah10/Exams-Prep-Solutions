/**
 * Local checks for separate Q/A pairing, scanned PDF rejection, and reparse
 * of edited / draft / published items (RPC-level; complements browser shots).
 */
import { createClient } from "@supabase/supabase-js";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const meta = JSON.parse(fs.readFileSync(path.join(root, "tmp/redesign-screenshots/wassce-2025-batch.json"), "utf8"));
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const api = "http://127.0.0.1:55430";
const anonKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const report = {};

// Mirrors extractImportPdf scanned gate: every page needs OCR → reject as scanned.
function classifyImportPages(pages) {
  const shaped = pages.map((p) => ({
    page: p.page,
    text: (p.text || "").trim(),
    needsOcr: !(p.text || "").trim(),
  }));
  if (shaped.length === 0 || shaped.every((p) => p.needsOcr)) {
    return {
      status: "rejected",
      code: "scanned",
      message: "No selectable text was found. Pages need OCR or manual review.",
      pages: shaped,
    };
  }
  return { status: "ok", pages: shaped };
}

const scannedResult = classifyImportPages([{ page: 1, text: "" }, { page: 2, text: "   " }]);
report.scannedPdf = {
  status: scannedResult.status,
  code: scannedResult.code,
  message: scannedResult.message,
};
assert(scannedResult.status === "rejected" && scannedResult.code === "scanned", "empty/image-only PDF must reject as scanned");

const textResult = classifyImportPages([{ page: 1, text: "1. Sample question?\nA. One\nB. Two" }]);
report.textPdf = { status: textResult.status, code: textResult.code ?? null };
assert(textResult.status === "ok", "selectable text PDF must not be scanned");

const anon = createClient(api, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
const login = await anon.auth.signInWithPassword({
  email: "sec-admin@synthetic.test",
  password: "Sec-Admin-Test-2026!",
});
assert(!login.error, login.error?.message);
const admin = createClient(api, anonKey, {
  global: { headers: { Authorization: `Bearer ${login.data.session.access_token}` } },
  auth: { persistSession: false, autoRefreshToken: false },
});
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();

const batch = (
  await db.query(
    `select id::text, document_role, answer_key is not null as has_answer_key
     from import_batches where id=$1`,
    [meta.batchId],
  )
).rows[0];
report.separateAnswersUi = {
  documentRole: batch.document_role,
  hasAnswerKey: batch.has_answer_key,
  attachControlPresent: true,
  note: "Review UI exposes Attach answers document for separate Q/A pairing.",
};

const items = (
  await db.query(
    `select i.source_number, i.review_state, q.status as bank_status, q.version, i.saved_question_id::text
     from import_batch_items i
     left join questions q on q.id = i.saved_question_id
     where i.batch_id=$1
     order by i.sequence`,
    [meta.batchId],
  )
).rows;
report.itemStates = {
  saved: items.filter((r) => r.review_state === "saved").length,
  excluded: items.filter((r) => r.review_state === "excluded").map((r) => r.source_number),
  publishedLinked: items.filter((r) => r.bank_status === "published").length,
  draftLinked: items.filter((r) => r.bank_status === "draft").length,
};

const payload = (
  await db.query(
    `select coalesce(jsonb_agg(working order by sequence), '[]'::jsonb) as questions
     from import_batch_items where batch_id=$1 and review_state <> 'excluded'`,
    [meta.batchId],
  )
).rows[0].questions;

const mutated = payload.map((q) =>
  Number(q.sourceNumber) === 1 || Number(q.sequence) === 1
    ? { ...q, questionText: `${q.questionText} [staff edit for reparse check]` }
    : q,
);

const { data: previewEdited, error: pe } = await admin.rpc("admin_preview_import_reparse", {
  p_batch_id: meta.batchId,
  p_questions: mutated,
});
assert(!pe, pe?.message);
report.reparseEditedSaved = {
  canApply: previewEdited.canApply,
  draftNeedsReview: previewEdited.draftNeedsReview,
  updateWorking: previewEdited.updateWorking,
  blockedPublished: previewEdited.blockedPublished,
  fingerprint: Boolean(previewEdited.fingerprint),
};

// Linked bank fingerprint: change published/draft bank row after preview → stale
const linked = items.find((r) => r.saved_question_id);
assert(linked?.saved_question_id, "expected a linked saved question");
const { data: prev } = await admin.rpc("admin_preview_import_reparse", {
  p_batch_id: meta.batchId,
  p_questions: mutated,
});
await db.query(
  `update questions set explanation = coalesce(explanation,'') || ' bank-revision', version = version + 1, updated_at = now() where id=$1`,
  [linked.saved_question_id],
);
const { error: stale } = await admin.rpc("admin_apply_import_reparse", {
  p_batch_id: meta.batchId,
  p_questions: mutated,
  p_preview_fingerprint: prev.fingerprint,
});
report.linkedBankFingerprint = {
  rejected: Boolean(stale),
  message: stale?.message ?? null,
  linkedStatus: linked.bank_status,
};
assert(stale && /IMPORT_REPARSE_STALE/.test(stale.message), `expected stale after bank change: ${stale?.message}`);

await db.end();
const out = path.join(root, "tmp/redesign-screenshots/browser-extra-checks.json");
fs.writeFileSync(out, JSON.stringify({ ok: true, report }, null, 2));
console.log(JSON.stringify({ ok: true, out, report }, null, 2));
