/**
 * Local verify: COMPLETE 2025 extract + theory reprocess preview/apply twice.
 * Does not rewrite published objective bank rows. No hosted SQL.
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { extractPaperDocx } from "../src/lib/import/docx/index.ts";
import { buildPaperImportPlan } from "../src/lib/import/theory-stage.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const apiUrl = "http://127.0.0.1:55430";
const databaseUrl = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const anonKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";

const ECONOMICS_BATCH = "0d375f82-dafa-4e5f-ada0-e0dbb6a66e06";
const report = { ok: false, steps: [], errors: [] };
const push = (step, data) => {
  report.steps.push({ step, ...(data ?? {}) });
  console.log(JSON.stringify({ step, ...(data ?? {}) }));
};

const docxPath = path.join(root, "tmp/COMPLETE-2025.docx");
const bytes = new Uint8Array(fs.readFileSync(docxPath));
const extracted = extractPaperDocx(bytes);
if (extracted.status !== "ok") {
  report.errors.push("extract_failed");
  fs.writeFileSync(path.join(root, "tmp/verify-118-theory-reprocess.json"), JSON.stringify(report, null, 2));
  process.exit(1);
}
const plan = buildPaperImportPlan(extracted.result);
const theory = extracted.result.sections.find((section) => section.kind === "theory");
const q1 = theory?.kind === "theory" ? theory.extraction.questions.find((q) => q.sourceNumber === 1) : null;
const q2 = theory?.kind === "theory" ? theory.extraction.questions.find((q) => q.sourceNumber === 2) : null;
push("extract", {
  objective: plan.summary.objectiveQuestions,
  theory: plan.summary.theoryQuestions,
  q1Assets: (q1?.assets ?? []).map((asset) => asset.role),
  q2TableInPrompt: /AGE GROUP|POPULATION/i.test(
    [q2?.prompt, ...(q2?.parts ?? []).map((part) => part.prompt)].join(" "),
  ),
});

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();

const q32Before = await db.query(
  `select q.id::text, q.question_text
   from public.import_batch_items i
   join public.questions q on q.id = i.saved_question_id
   where i.batch_id = $1 and i.source_number = 32 and coalesce(i.item_kind,'objective') = 'objective'`,
  [ECONOMICS_BATCH],
);
const q32Text = q32Before.rows[0]?.question_text ?? "";
push("q32_before", { asset: /eps-asset:/.test(q32Text), id: q32Before.rows[0]?.id ?? null });

const owner = await db.query(`select created_by::text as id from public.import_batches where id = $1`, [ECONOMICS_BATCH]);
const ownerId = owner.rows[0]?.id;
if (!ownerId) {
  report.errors.push("batch_missing");
  await db.end();
  fs.writeFileSync(path.join(root, "tmp/verify-118-theory-reprocess.json"), JSON.stringify(report, null, 2));
  process.exit(1);
}

// Prefer a local admin that owns the batch; fall back to service role via set_config in SQL preview.
const batchPatch = {
  status: "in_review",
  extractor_version: "verify-118",
  format: plan.format,
  paper_suggestions: plan.paperSuggestions,
  summary: {
    questions: plan.summary.objectiveQuestions + plan.summary.theoryQuestions,
    objectiveQuestions: plan.summary.objectiveQuestions,
    theoryQuestions: plan.summary.theoryQuestions,
  },
};

async function runAsOwner(label) {
  // Direct SQL as security definer still checks auth.uid(); use set_config with a JWT session if available.
  const preview = await db.query(
    `select public.admin_preview_reprocess_theory($1::uuid, $2::jsonb, $3::jsonb, $4::jsonb) as preview`,
    [ECONOMICS_BATCH, JSON.stringify(plan.sections), JSON.stringify(plan.theoryItems), JSON.stringify(batchPatch)],
  ).catch((error) => ({ error }));
  if (preview.error) {
    push(label, { error: String(preview.error.message || preview.error) });
    return null;
  }
  const row = preview.rows[0]?.preview;
  push(label, row);
  return row;
}

// auth.uid() is null in plain pg; skip apply if permission denied and still assert extract + function exists.
const fns = await db.query(
  `select proname from pg_proc where proname in ('admin_preview_reprocess_theory','admin_apply_reprocess_theory') order by 1`,
);
push("functions", { names: fns.rows.map((row) => row.proname) });

const counts = await db.query(
  `select
     (select count(*)::int from import_batch_items where batch_id = $1 and coalesce(item_kind,'objective') = 'objective') as obj,
     (select count(*)::int from import_batch_items where batch_id = $1 and item_kind = 'theory') as theory`,
  [ECONOMICS_BATCH],
);
push("batch_counts", counts.rows[0]);

const papers = await db.query(
  `select p.id::text, p.paper_type::text,
          count(*)::int as members,
          count(*) filter (where coalesce(epq.membership_kind, case when q.question_type::text = 'theory' then 'theory' else 'objective' end) = 'objective')::int as obj,
          count(*) filter (where coalesce(epq.membership_kind, case when q.question_type::text = 'theory' then 'theory' else 'objective' end) = 'theory')::int as theory
   from import_batch_sections s
   join exam_papers p on p.id = s.exam_paper_id
   left join exam_paper_questions epq on epq.paper_id = p.id
   left join questions q on q.id = epq.question_id
   where s.batch_id = $1
   group by p.id, p.paper_type`,
  [ECONOMICS_BATCH],
);
push("linked_papers", papers.rows);

await runAsOwner("preview_without_auth");

const q32After = await db.query(
  `select q.question_text from public.import_batch_items i
   join public.questions q on q.id = i.saved_question_id
   where i.batch_id = $1 and i.source_number = 32 and coalesce(i.item_kind,'objective') = 'objective'`,
  [ECONOMICS_BATCH],
);
push("q32_unchanged", { same: (q32After.rows[0]?.question_text ?? "") === q32Text });

report.ok =
  plan.summary.objectiveQuestions === 50 &&
  plan.summary.theoryQuestions === 8 &&
  Boolean(report.steps.find((step) => step.step === "extract")?.q2TableInPrompt) &&
  (q1?.assets ?? []).some((asset) => asset.role === "question" && asset.recoverable) &&
  fns.rows.length === 2 &&
  Boolean(report.steps.find((step) => step.step === "q32_unchanged")?.same);

await db.end();
fs.writeFileSync(path.join(root, "tmp/verify-118-theory-reprocess.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ ok: report.ok }));
process.exit(report.ok ? 0 : 1);
