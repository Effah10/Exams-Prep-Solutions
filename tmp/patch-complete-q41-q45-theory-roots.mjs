/**
 * Local-only: patch COMPLETE batch Q41/Q45 from fresh extract, and clear invented
 * theory root labels ("3","4",…) so empty-root part-only structure is preserved.
 */
import { readFileSync, writeFileSync } from "fs";
import { createClient } from "@supabase/supabase-js";
import { extractPaperDocx } from "../src/lib/import/docx/index.ts";
import { workingFromExtracted } from "../src/lib/import/batch-rules.ts";
import { theoryTreeFromQuestion } from "../src/lib/import/theory-stage.ts";

const BATCH = "0d375f82-dafa-4e5f-ada0-e0dbb6a66e06";
const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "http://127.0.0.1:55430";
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY required");
if (!/127\.0\.0\.1|localhost/.test(url)) throw new Error(`refusing non-local ${url}`);

const supabase = createClient(url, key, { auth: { persistSession: false } });
const buf = readFileSync("tmp/COMPLETE-2025-local.docx");
const out = extractPaperDocx(buf);
if (out.status !== "ok") throw new Error(JSON.stringify(out));

const obj = out.result.sections.find((s) => s.kind === "objective");
const theory = out.result.sections.find((s) => s.kind === "theory");
if (obj?.kind !== "objective" || theory?.kind !== "theory") throw new Error("sections missing");

const report = { patched: [], skipped: [] };

for (const n of [41, 45]) {
  const q = obj.extraction.questions.find((x) => x.sourceNumber === n);
  if (!q) {
    report.skipped.push({ n, reason: "missing_in_extract" });
    continue;
  }
  const { data: row, error } = await supabase
    .from("import_batch_items")
    .select("id, review_state, saved_question_id, working, extracted, warnings")
    .eq("batch_id", BATCH)
    .eq("item_kind", "objective")
    .eq("source_number", n)
    .maybeSingle();
  if (error) throw error;
  if (!row || row.review_state === "saved" || row.saved_question_id) {
    report.skipped.push({ n, reason: "saved_or_missing", review_state: row?.review_state });
    continue;
  }
  const working = workingFromExtracted(q);
  // Keep any staff-held recovery assets already on the row.
  if (Array.isArray(row.working?.assets) && row.working.assets.length) {
    working.assets = row.working.assets;
  }
  const { error: upd } = await supabase
    .from("import_batch_items")
    .update({
      extracted: q,
      working,
      warnings: q.warnings,
      answer_candidate: q.answer,
      answer_confirmed: false,
      review_state: "pending",
      resolved_warnings: [],
    })
    .eq("id", row.id)
    .eq("review_state", "pending");
  if (upd) throw upd;
  report.patched.push({
    n,
    id: row.id,
    ans: working.correctOptionLabel,
    opts: working.options.map((o) => o.label).join(""),
  });
}

// Clear invented root labels on unsaved theory items when extract has empty root.
for (const q of theory.extraction.questions) {
  if ((q.prompt || "").trim()) continue;
  const { data: row, error } = await supabase
    .from("import_batch_items")
    .select("id, review_state, saved_question_id, working, extracted, source_number")
    .eq("batch_id", BATCH)
    .eq("item_kind", "theory")
    .eq("source_number", q.sourceNumber)
    .maybeSingle();
  if (error) throw error;
  if (!row || row.review_state === "saved" || row.saved_question_id) {
    report.skipped.push({ theory: q.sourceNumber, reason: "saved_or_missing" });
    continue;
  }
  const currentPrompt = String(row.working?.prompt ?? "").trim();
  // Only clear bare source-number roots; leave real staff edits alone.
  if (currentPrompt && !/^\d{1,3}[.)]?$/.test(currentPrompt)) {
    report.skipped.push({ theory: q.sourceNumber, reason: "staff_prompt", prompt: currentPrompt.slice(0, 40) });
    continue;
  }
  const tree = theoryTreeFromQuestion(q);
  const nextWorking = {
    ...(typeof row.working === "object" && row.working ? row.working : {}),
    ...tree,
    approvals: row.working?.approvals ?? {},
    rubric: row.working?.rubric ?? [],
  };
  const { error: upd } = await supabase
    .from("import_batch_items")
    .update({
      extracted: { ...(typeof row.extracted === "object" ? row.extracted : {}), ...tree, prompt: "" },
      working: nextWorking,
    })
    .eq("id", row.id)
    .eq("review_state", "pending");
  if (upd) throw upd;
  report.patched.push({ theory: q.sourceNumber, id: row.id, prompt: nextWorking.prompt, parts: nextWorking.parts?.length });
}

writeFileSync("tmp/patch-complete-q41-q45-theory-roots.json", JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
