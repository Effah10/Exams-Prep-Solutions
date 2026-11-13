/**
 * Stage COMPLETE 2025.docx as a legacy flat objective batch under the exact ID
 * used in local acceptance screenshots, then optionally apply mixed recovery.
 */
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const api = "http://127.0.0.1:55430";
const databaseUrl = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const anonKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const serviceKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";
const batchId = "0d375f82-dafa-4e5f-ada0-e0dbb6a66e06";
const docxPath = "C:/Users/Effah/Downloads/EXAMS PREP QUESTIONS/ECONOMICS/COMPLETE 2025.docx";
const recover = process.argv.includes("--recover");

const { extractDocx } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/index.ts")).href);

function workingFromExtracted(question) {
  const candidate = question.answer?.status === "candidate" ? question.answer.label : null;
  return {
    questionText: question.questionText,
    options: (question.options ?? []).map((option) => ({ label: option.label, text: option.text })),
    correctOptionLabel: candidate,
    explanation: question.explanation ?? "",
    topicId: null,
    difficulty: null,
    sourceLabel: question.sourceLabel ?? null,
  };
}

const bytes = new Uint8Array(fs.readFileSync(docxPath));
const sha256 = createHash("sha256").update(bytes).digest("hex");
const extracted = extractDocx(bytes);
if (extracted.status !== "ok") throw new Error(JSON.stringify(extracted));

const anon = createClient(api, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
const service = createClient(api, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const login = await anon.auth.signInWithPassword({
  email: "sec-admin@synthetic.test",
  password: "Sec-Admin-Test-2026!",
});
if (login.error) throw login.error;
const adminId = login.data.user.id;
const admin = createClient(api, anonKey, {
  global: { headers: { Authorization: `Bearer ${login.data.session.access_token}` } },
  auth: { persistSession: false, autoRefreshToken: false },
});

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
await db.query("begin");
await db.query(`select set_config('eps.import_item_internal', '1', true)`);
await db.query(`select set_config('eps.theory_import_internal', '1', true)`);
await db.query(
  `delete from public.import_batch_items where batch_id in (select id from public.import_batches where created_by=$1 and source_sha256=$2)`,
  [adminId, sha256],
);
await db.query(
  `delete from public.import_batch_sections where batch_id in (select id from public.import_batches where created_by=$1 and source_sha256=$2)`,
  [adminId, sha256],
);
await db.query(`delete from public.import_batches where created_by=$1 and source_sha256=$2`, [adminId, sha256]);
await db.query(`delete from public.import_batch_items where batch_id=$1`, [batchId]);
await db.query(`delete from public.import_batch_sections where batch_id=$1`, [batchId]);
await db.query(`delete from public.import_batches where id=$1`, [batchId]);
await db.query("commit");

const storagePath = `${batchId}/${sha256}.docx`;
await service.storage.from("question-imports").upload(storagePath, Buffer.from(bytes), {
  contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  upsert: true,
});

await db.query(
  `insert into public.import_batches (id, created_by, status, source_filename, source_bytes, source_sha256, storage_path, document_role, summary)
   values ($1,$2,'in_review',$3,$4,$5,$6,'combined',$7::jsonb)`,
  [
    batchId,
    adminId,
    path.basename(docxPath),
    bytes.byteLength,
    sha256,
    storagePath,
    JSON.stringify({ questions: extracted.result.questions.length, contentKind: "objective" }),
  ],
);

await db.query("begin");
await db.query(`select set_config('eps.import_item_internal', '1', true)`);
let seq = 0;
for (const question of extracted.result.questions) {
  seq += 1;
  const working = workingFromExtracted(question);
  await db.query(
    `insert into public.import_batch_items (
       id, batch_id, sequence, source_number, extracted, working, answer_candidate, warnings, review_state, item_kind
     ) values ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8::jsonb,'pending','objective')`,
    [
      randomUUID(),
      batchId,
      seq,
      question.sourceNumber ?? seq,
      JSON.stringify(question),
      JSON.stringify(working),
      JSON.stringify(question.answer ?? { status: "missing" }),
      JSON.stringify(question.warnings ?? []),
    ],
  );
}
await db.query("commit");

const before = (
  await db.query(
    `select item_kind, count(*)::int as n from import_batch_items where batch_id=$1 group by 1`,
    [batchId],
  )
).rows;

let recovery = null;
if (recover) {
  const preview = await admin.rpc("admin_preview_import_reparse", {
    p_batch_id: batchId,
    p_questions: extracted.result.questions,
  });
  // Use app recovery via dynamic import of mixed helpers + finalize path through RPC-less restage.
  // Call the same preview/apply actions would need Next server; restage here with paper path.
  const { extractPaperDocx } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/index.ts")).href);
  const { buildPaperImportPlan } = await import(pathToFileURL(path.join(root, "src/lib/import/theory-stage.ts")).href);
  const paper = extractPaperDocx(bytes);
  if (paper.status !== "ok") throw new Error("paper extract failed");
  const plan = buildPaperImportPlan(paper.result);
  await db.query("begin");
  await db.query(`select set_config('eps.import_item_internal', '1', true)`);
  await db.query(`select set_config('eps.theory_import_internal', '1', true)`);
  await db.query(`delete from public.import_batch_items where batch_id=$1`, [batchId]);
  await db.query(`delete from public.import_batch_sections where batch_id=$1`, [batchId]);
  await db.query("commit");

  const stagedTheory = await admin.rpc("admin_stage_theory_import", {
    p_batch_id: batchId,
    p_sections: plan.sections,
    p_items: plan.theoryItems,
  });
  if (stagedTheory.error) throw stagedTheory.error;
  if (plan.objectiveItems.length) {
    const { error } = await admin.rpc("admin_insert_import_batch_items", {
      p_batch_id: batchId,
      p_items: plan.objectiveItems,
    });
    if (error) throw error;
    const bySection = new Map();
    for (const item of plan.objectiveItems) {
      const sequences = bySection.get(item.sectionOrdinal) ?? [];
      sequences.push(item.sequence);
      bySection.set(item.sectionOrdinal, sequences);
    }
    for (const [ordinal, sequences] of bySection) {
      const attached = await admin.rpc("admin_attach_objective_import_section", {
        p_batch_id: batchId,
        p_ordinal: ordinal,
        p_sequences: sequences,
      });
      if (attached.error) throw attached.error;
    }
  }
  await admin
    .from("import_batches")
    .update({
      status: "in_review",
      summary: {
        questions: plan.summary.objectiveQuestions + plan.summary.theoryQuestions,
        objectiveQuestions: plan.summary.objectiveQuestions,
        theoryQuestions: plan.summary.theoryQuestions,
        contentKind: "mixed",
      },
    })
    .eq("id", batchId);
  recovery = {
    previewSkipped: Boolean(preview.error),
    plan: plan.summary,
  };
}

const after = (
  await db.query(
    `select item_kind, count(*)::int as n from import_batch_items where batch_id=$1 group by 1 order by 1`,
    [batchId],
  )
).rows;
const theorySamples = (
  await db.query(
    `select source_number, item_kind, section_id is not null as has_section,
            left(coalesce(working->>'questionText', working->>'prompt', extracted->>'prompt',''), 80) as preview
     from import_batch_items
     where batch_id=$1 and (item_kind='theory' or source_number in (4,6,7))
     order by sequence`,
    [batchId],
  )
).rows;

await db.end();
const out = {
  batchId,
  reviewUrl: `http://127.0.0.1:3000/admin/questions/import/${batchId}`,
  before,
  after,
  recovery,
  theorySamples,
};
fs.mkdirSync(path.join(root, "tmp/redesign-screenshots"), { recursive: true });
fs.writeFileSync(path.join(root, "tmp/redesign-screenshots/stage-complete-stale.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
