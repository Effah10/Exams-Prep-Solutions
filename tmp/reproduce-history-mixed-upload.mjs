/**
 * Reproduce History 2020 Mixed Continue-to-review against local Supabase.
 */
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const apiUrl = "http://127.0.0.1:55430";
const databaseUrl = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const anonKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const serviceKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

const docxPath = path.join(root, "tmp/WASSCE-2020-History.docx");
const { extractPaperDocx } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/index.ts")).href);
const { buildPaperImportPlan } = await import(pathToFileURL(path.join(root, "src/lib/import/theory-stage.ts")).href);

const bytes = new Uint8Array(fs.readFileSync(docxPath));
const sha256 = createHash("sha256").update(bytes).digest("hex");
const extracted = extractPaperDocx(bytes);
if (extracted.status !== "ok") {
  fs.writeFileSync(path.join(root, "tmp/history-2020-repro.json"), JSON.stringify({ ok: false, stage: "extract", extracted }, null, 2));
  throw new Error("extract failed");
}
const plan = buildPaperImportPlan(extracted.result);

const anon = createClient(apiUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
const service = createClient(apiUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const login = await anon.auth.signInWithPassword({
  email: "sec-admin@synthetic.test",
  password: "Sec-Admin-Test-2026!",
});
if (login.error) throw login.error;
const adminId = login.data.user.id;
const authed = createClient(apiUrl, anonKey, {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { headers: { Authorization: `Bearer ${login.data.session.access_token}` } },
});

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();

const subject = await db.query(`select id, name from public.subjects where name ilike '%histor%' order by name limit 1`);
const subjectId = subject.rows[0]?.id;
if (!subjectId) throw new Error("History subject missing");

const existing = await db.query(
  `select id, status from public.import_batches
   where created_by = $1 and source_sha256 = $2 and status in ('uploaded','extracting','in_review')
   order by created_at desc limit 1`,
  [adminId, sha256],
);
if (existing.rows[0]) {
  const report = {
    ok: true,
    stage: "resume_existing",
    batchId: existing.rows[0].id,
    status: existing.rows[0].status,
    plan: plan.summary,
  };
  fs.writeFileSync(path.join(root, "tmp/history-2020-repro.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  await db.end();
  process.exit(0);
}

const paperId = randomUUID();
await db.query(
  `insert into public.exam_papers (id, subject_id, year, paper_type, status, created_by, examination, duration_minutes, country_code, title, expected_question_count)
   values ($1,$2,2020,'mixed','draft',$3,'WASSCE',150,'GH',$4,59)`,
  [paperId, subjectId, adminId, `LOCAL History Mixed 2020 ${new Date().toISOString().slice(0, 19)}`],
);

const batchId = randomUUID();
const storagePath = `${batchId}/${sha256}.docx`;
const up = await service.storage.from("question-imports").upload(storagePath, Buffer.from(bytes), {
  contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  upsert: true,
});
if (up.error) throw up.error;

await db.query(
  `insert into public.import_batches (
     id, created_by, status, source_filename, source_bytes, source_sha256, storage_path, exam_paper_id, source_kind, document_role
   ) values ($1,$2,'uploaded',$3,$4,$5,$6,$7,'docx','combined')`,
  [batchId, adminId, "WASSCE-2020-History.docx", bytes.byteLength, sha256, storagePath, paperId],
);

const steps = [];
try {
  steps.push("admin_stage_theory_import");
  const staged = await authed.rpc("admin_stage_theory_import", {
    p_batch_id: batchId,
    p_sections: plan.sections,
    p_items: plan.theoryItems,
  });
  if (staged.error) throw new Error(`stage_theory: ${staged.error.message}`);
  steps.push("stage_theory_ok");

  if (plan.objectiveItems.length) {
    steps.push("admin_insert_import_batch_items");
    const inserted = await authed.rpc("admin_insert_import_batch_items", {
      p_batch_id: batchId,
      p_items: plan.objectiveItems,
    });
    if (inserted.error) throw new Error(`insert_items: ${inserted.error.message}`);
    steps.push("insert_ok");

    const bySection = new Map();
    for (const item of plan.objectiveItems) {
      const list = bySection.get(item.sectionOrdinal) ?? [];
      list.push(item.sequence);
      bySection.set(item.sectionOrdinal, list);
    }
    for (const [ordinal, sequences] of bySection) {
      steps.push(`attach_objective_${ordinal}`);
      const attached = await authed.rpc("admin_attach_objective_import_section", {
        p_batch_id: batchId,
        p_ordinal: ordinal,
        p_sequences: sequences,
      });
      if (attached.error) throw new Error(`attach_section_${ordinal}: ${attached.error.message}`);
    }
    steps.push("attach_ok");
  }

  steps.push("batch_in_review");
  await db.query(
    `update public.import_batches set status='in_review', extracted_at=now(),
      summary=$2::jsonb, format=$3, paper_suggestions=$4::jsonb
     where id=$1`,
    [
      batchId,
      JSON.stringify({
        questions: plan.summary.objectiveQuestions + plan.summary.theoryQuestions,
        objectiveQuestions: plan.summary.objectiveQuestions,
        theoryQuestions: plan.summary.theoryQuestions,
        declaredContentKind: "mixed",
        contentKind: extracted.result.contentKind,
      }),
      plan.format,
      JSON.stringify(plan.paperSuggestions ?? []),
    ],
  );

  steps.push("admin_link_import_mixed_paper");
  const linked = await authed.rpc("admin_link_import_mixed_paper", {
    p_batch_id: batchId,
    p_paper_id: paperId,
  });
  if (linked.error) throw new Error(`link_mixed: ${linked.error.message}`);
  steps.push("link_ok");

  const sections = await db.query(
    `select ordinal, kind, exam_paper_id::text from public.import_batch_sections where batch_id=$1 order by ordinal`,
    [batchId],
  );
  const counts = await db.query(
    `select item_kind, count(*)::int as n from public.import_batch_items where batch_id=$1 group by 1 order by 1`,
    [batchId],
  );
  const batch = await db.query(`select status, summary, exam_paper_id::text from public.import_batches where id=$1`, [batchId]);

  // Retry with same hash + forceNew unchecked must resume this batch.
  const resume = await db.query(
    `select id::text, status from public.import_batches
     where created_by = $1 and source_sha256 = $2 and status in ('uploaded','extracting','in_review')
     order by created_at desc limit 1`,
    [adminId, sha256],
  );

  // Simulate reload: both sections still point at the same Mixed draft.
  const membership = await db.query(
    `select ep.id::text as paper_id, ep.paper_type::text, ep.status::text
     from public.exam_papers ep where ep.id = $1`,
    [paperId],
  );
  const sameDraft =
    sections.rows.length >= 2 &&
    sections.rows.every((row) => row.exam_paper_id === paperId) &&
    batch.rows[0]?.exam_paper_id === paperId;

  const report = {
    ok: true,
    stage: "staged",
    batchId,
    paperId,
    steps,
    plan: plan.summary,
    batchStatus: batch.rows[0]?.status,
    summary: batch.rows[0]?.summary,
    itemCounts: counts.rows,
    sections: sections.rows,
    resumeSameBatch: resume.rows[0]?.id === batchId,
    resumeStatus: resume.rows[0]?.status ?? null,
    sameMixedDraftAfterReload: sameDraft,
    membership: membership.rows[0] ?? null,
    reviewUrl: `http://127.0.0.1:3000/admin/questions/import/${batchId}`,
    causeFixed:
      "admin_stage_theory_import previously raised THEORY_INVALID_TREE because bare numbered marking points (e.g. '3. Promotion of further research') stole Q3–Q7 from Q-prefixed stems, producing Essay Q7 with duplicate part labels a–e then b",
  };
  fs.writeFileSync(path.join(root, "tmp/history-2020-repro.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  const report = {
    ok: false,
    stage: "failed",
    batchId,
    paperId,
    steps,
    plan: plan.summary,
    error: error?.message || String(error),
  };
  fs.writeFileSync(path.join(root, "tmp/history-2020-repro.json"), JSON.stringify(report, null, 2));
  console.error(JSON.stringify(report, null, 2));
  process.exitCode = 1;
} finally {
  await db.end();
}
