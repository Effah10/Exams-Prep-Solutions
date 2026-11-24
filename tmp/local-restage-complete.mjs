/**
 * Local-only restage for COMPLETE batch after theory extract fix.
 * Refuses any non-loopback Supabase URL.
 */
import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join } from "node:path";

const API = process.env.LOCAL_SUPABASE_URL || "http://127.0.0.1:55430";
const ANON =
  process.env.LOCAL_SUPABASE_ANON_KEY ||
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const BATCH = "0d375f82-dafa-4e5f-ada0-e0dbb6a66e06";
const ADMIN_EMAIL = process.env.LOCAL_ADMIN_EMAIL || "sec-admin@synthetic.test";
const ADMIN_PASSWORD = process.env.LOCAL_ADMIN_PASSWORD || "Sec-Admin-Test-2026!";

if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/i.test(API.replace(/\/rest\/v1.*$/, ""))) {
  throw new Error(`Refusing non-local API: ${API}`);
}

const rootDir = fileURLToPath(new URL("..", import.meta.url));
const load = (rel) => import(pathToFileURL(join(rootDir, rel)).href);
const { extractPaperDocx } = await load("src/lib/import/docx/index.ts");
const { buildPaperImportPlan } = await load("src/lib/import/theory-stage.ts");
const {
  mixedRecoveryPreviewFingerprint,
  snapshotImportItemForRecovery,
  preservedEditsForRecovery,
  importClassificationKey,
} = await load("src/lib/import/mixed-recovery.ts");

const authClient = createClient(API, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
const login = await authClient.auth.signInWithPassword({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
if (login.error || !login.data.session) throw new Error(`admin login failed: ${login.error?.message}`);
const supabase = createClient(API, ANON, {
  global: { headers: { Authorization: `Bearer ${login.data.session.access_token}` } },
  auth: { persistSession: false, autoRefreshToken: false },
});

const { data: batch, error: batchError } = await supabase
  .from("import_batches")
  .select("id, status, storage_path, extractor_version, created_by")
  .eq("id", BATCH)
  .maybeSingle();
if (batchError || !batch) throw new Error(`batch missing: ${batchError?.message}`);
if (batch.created_by && batch.created_by !== login.data.user.id) {
  console.warn("batch created_by differs from login user; restage may still require ownership checks");
}

const { data: file, error: dlError } = await supabase.storage.from("import-uploads").download(batch.storage_path);
if (dlError) console.warn("storage download failed, using local fixture", dlError.message);
const bytes = !dlError && file
  ? new Uint8Array(await file.arrayBuffer())
  : new Uint8Array(readFileSync(join(rootDir, "tmp/COMPLETE-2025-local.docx")));

const extracted = extractPaperDocx(bytes);
if (extracted.status !== "ok") throw new Error(`extract failed: ${extracted.status}`);
const paper = extracted.result;
const plan = buildPaperImportPlan(paper);
console.log("plan", plan.summary);

const { data: items, error: itemsError } = await supabase
  .from("import_batch_items")
  .select("id, item_kind, source_number, sequence, working, extracted, answer_confirmed, saved_question_id, review_state")
  .eq("batch_id", BATCH)
  .order("sequence", { ascending: true });
if (itemsError) throw new Error(itemsError.message);

const objective = paper.sections.find((section) => section.kind === "objective");
const batchPatch = {
  status: "in_review",
  storage_path: batch.storage_path,
  extractor_version: batch.extractor_version,
  format: plan.format,
  paper_suggestions: plan.paperSuggestions,
  summary: {
    paragraphs: objective?.kind === "objective" ? objective.extraction.summary.paragraphs : 0,
    questions: plan.summary.objectiveQuestions + plan.summary.theoryQuestions,
    objectiveQuestions: plan.summary.objectiveQuestions,
    theoryQuestions: plan.summary.theoryQuestions,
    options: objective?.kind === "objective" ? objective.extraction.summary.options : 0,
    extractorVersion: batch.extractor_version,
    contentKind: paper.contentKind,
  },
};

const { data: proposalFp, error: fpError } = await supabase.rpc("import_mixed_recovery_proposal_fingerprint", {
  p_batch_id: BATCH,
  p_sections: plan.sections,
  p_theory_items: plan.theoryItems,
  p_objective_items: plan.objectiveItems,
  p_batch_patch: batchPatch,
});
if (fpError || !proposalFp) throw new Error(`fingerprint failed: ${fpError?.message}`);
const fingerprint = mixedRecoveryPreviewFingerprint(String(proposalFp));

const snapshots = (items ?? []).map((row) => {
  const working = (row.working ?? {}) ;
  const extractedRow = (row.extracted ?? {});
  return snapshotImportItemForRecovery({
    itemKind: row.item_kind === "theory" || row.item_kind === "objective" ? row.item_kind : null,
    sourceNumber: row.source_number == null ? null : Number(row.source_number),
    sequence: Number(row.sequence),
    working: {
      questionText: String(working.questionText ?? ""),
      explanation: working.explanation ?? null,
      correctOptionLabel: working.correctOptionLabel ?? null,
      options: Array.isArray(working.options) ? working.options : [],
    },
    extracted: extractedRow,
    answerConfirmed: Boolean(row.answer_confirmed),
    savedQuestionId: row.saved_question_id ? String(row.saved_question_id) : null,
    reviewState: String(row.review_state ?? "pending"),
  });
});
const preserved = preservedEditsForRecovery(snapshots);
console.log("preserved edits", preserved.length, "keys sample", preserved.slice(0, 3).map((row) => row.key ?? importClassificationKey(row)));

const { data: restaged, error: restageError } = await supabase.rpc("admin_restage_mixed_import_batch", {
  p_batch_id: BATCH,
  p_preview_fingerprint: fingerprint,
  p_sections: plan.sections,
  p_theory_items: plan.theoryItems,
  p_objective_items: plan.objectiveItems,
  p_batch_patch: batchPatch,
  p_preserved_edits: preserved,
});
if (restageError) throw new Error(`restage failed: ${restageError.message}`);
console.log("restaged", restaged);

const { data: after } = await supabase
  .from("import_batch_items")
  .select("item_kind, source_number")
  .eq("batch_id", BATCH);
const theory = (after ?? []).filter((row) => row.item_kind === "theory").map((row) => row.source_number).sort((a, b) => a - b);
const objectiveCount = (after ?? []).filter((row) => row.item_kind === "objective").length;
console.log("after", { total: after?.length, objectiveCount, theory });
console.log("sha", createHash("sha256").update(bytes).digest("hex").slice(0, 12));
