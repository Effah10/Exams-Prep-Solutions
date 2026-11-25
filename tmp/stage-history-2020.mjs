/**
 * Local-only: stage History WASSCE 2020 as Mixed into a draft paper via service role.
 * Uses NEXT_PUBLIC_SUPABASE_URL pointing at local Kong (55430) + SERVICE_ROLE from env.
 */
import { createClient } from "@supabase/supabase-js";
import { readFileSync, writeFileSync } from "fs";
import { createHash, randomUUID } from "crypto";
import { extractPaperDocx } from "../src/lib/import/docx/index.ts";
import { buildPaperImportPlan } from "../src/lib/import/theory-stage.ts";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "http://127.0.0.1:55430";
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY required");
if (!/127\.0\.0\.1|localhost/.test(url)) throw new Error(`refusing non-local ${url}`);

const supabase = createClient(url, key, { auth: { persistSession: false } });
const bytes = readFileSync("tmp/WASSCE-2020-History.docx");
const sha = createHash("sha256").update(bytes).digest("hex");
const extracted = extractPaperDocx(bytes);
if (extracted.status !== "ok") {
  writeFileSync("tmp/history-2020-stage.json", JSON.stringify({ ok: false, stage: "extract", extracted }, null, 2));
  throw new Error("extract failed");
}
let plan;
try {
  plan = buildPaperImportPlan(extracted.result);
} catch (error) {
  writeFileSync("tmp/history-2020-stage.json", JSON.stringify({ ok: false, stage: "plan", error: String(error) }, null, 2));
  throw error;
}

const { data: subject } = await supabase.from("subjects").select("id,name").ilike("name", "%histor%").limit(1).maybeSingle();
if (!subject) throw new Error("no history subject");

const title = `LOCAL History Mixed 2020 ${new Date().toISOString().slice(0, 19)}`;
const { data: paper, error: paperErr } = await supabase
  .from("exam_papers")
  .insert({
    subject_id: subject.id,
    year: 2020,
    paper_type: "mixed",
    title,
    status: "draft",
    duration_minutes: 150,
    expected_question_count: 59,
  })
  .select("id")
  .single();
if (paperErr) throw paperErr;

const batchId = randomUUID();
const storagePath = `${batchId}/source/${sha}.docx`;
const { error: upErr } = await supabase.storage.from("question-imports").upload(storagePath, bytes, {
  contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  upsert: false,
});
if (upErr) {
  writeFileSync("tmp/history-2020-stage.json", JSON.stringify({ ok: false, stage: "storage", error: upErr }, null, 2));
  throw upErr;
}

// Need an admin owner for RLS/ownership. Use an admin profile id.
const { data: admin } = await supabase.from("profiles").select("id").eq("role", "admin").limit(1).maybeSingle();
if (!admin) throw new Error("no admin profile");

const { error: batchErr } = await supabase.from("import_batches").insert({
  id: batchId,
  created_by: admin.id,
  status: "uploaded",
  source_filename: "WASSCE-2020-History.docx",
  source_bytes: bytes.byteLength,
  source_sha256: sha,
  exam_paper_id: paper.id,
  storage_path: storagePath,
  source_kind: "docx",
  document_role: "combined",
});
if (batchErr) {
  writeFileSync("tmp/history-2020-stage.json", JSON.stringify({ ok: false, stage: "batch_insert", error: batchErr }, null, 2));
  throw batchErr;
}

// Impersonation is not available via service role for SECURITY DEFINER auth.uid().
// Call staging functions as postgres via SQL instead is better — record plan sizes here.
const report = {
  ok: true,
  stage: "pre_rpc",
  paperId: paper.id,
  batchId,
  sha,
  plan: {
    objective: plan.summary.objectiveQuestions,
    theory: plan.summary.theoryQuestions,
    sections: plan.sections,
  },
  note: "RPC staging requires auth.uid()=batch owner; continue via SQL as owner.",
};
writeFileSync("tmp/history-2020-stage.json", JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
