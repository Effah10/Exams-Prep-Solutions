/**
 * Local Economics theory recovery on a COPY shaped so preview adds Q1,Q2,Q3,Q5,Q8
 * and preserves saved Q4,Q6,Q7. Preview→Apply→Save→repeat; assert 50+8=58.
 */
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { extractPaperDocx, recoverDocxAssets } from "../src/lib/import/docx/index.ts";
import { buildPaperImportPlan, theoryTreeFromQuestion } from "../src/lib/import/theory-stage.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");

const apiUrl = "http://127.0.0.1:55430";
const databaseUrl = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const anonKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const serviceKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

const SOURCE_BATCH = "0d375f82-dafa-4e5f-ada0-e0dbb6a66e06";
const PRESERVE_SAVED = new Set([4, 6, 7]);
const EXPECT_ADD = [1, 2, 3, 5, 8];

const report = { ok: false, steps: [], errors: [] };
const push = (step, data) => {
  report.steps.push({ step, ...(data ?? {}) });
  console.log(JSON.stringify({ step, ...(data ?? {}) }));
};
const j = (value) => (value == null ? null : typeof value === "string" ? value : JSON.stringify(value));

function assetMarker(asset) {
  if (!asset.storagePath) return "";
  return `![${asset.alt || "Figure"}](eps-asset:${asset.storagePath})`;
}
function withAssetMarkers(text, assets, roles) {
  const markers = assets.filter((a) => roles.includes(a.role) && a.storagePath).map(assetMarker).filter(Boolean);
  if (!markers.length) return text;
  const without = String(text || "")
    .split(/\n+/)
    .filter((line) => !/^!\[[^\]]*\]\(eps-asset:[^)]+\)$/.test(line.trim()))
    .join("\n\n")
    .trim();
  return [without, ...markers].filter(Boolean).join("\n\n");
}
function enrichTheory(question, assets) {
  const tree = theoryTreeFromQuestion(question);
  const working = {
    ...tree,
    prompt: withAssetMarkers(tree.prompt, assets, ["question", "shared"]),
    approvals: {},
    rubric: [],
    rubricApproval: null,
    assets,
  };
  if (working.suggestion) {
    const markers = assets.filter((a) => a.role === "explanation").map(assetMarker).filter(Boolean);
    if (markers.length) {
      working.suggestion = { blocks: [...(working.suggestion.blocks || []), ...markers.map((text) => ({ text }))] };
    }
  }
  const recoveredParas = new Set(assets.filter((a) => a.recovered && a.storagePath).map((a) => a.paragraph));
  const warnings = (question.warnings || [])
    .filter((w) => {
      if (w.code !== "unsupported_content") return true;
      const paras = w.paragraphs || [];
      return !paras.length || !paras.every((p) => recoveredParas.has(p));
    })
    .map((w) => ({ code: w.code, severity: w.severity, message: w.message, paragraphs: w.paragraphs }));
  return {
    extracted: {
      prompt: working.prompt,
      sourceLabel: working.sourceLabel,
      section: working.section,
      totalMarks: null,
      parts: working.parts,
      ...(working.suggestion ? { suggestion: working.suggestion } : {}),
    },
    working,
    warnings,
  };
}

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
const service = createClient(apiUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

const fn = await db.query(`select 1 from pg_proc where proname = 'admin_apply_reprocess_theory'`);
if (!fn.rows.length) {
  await db.query(fs.readFileSync(path.join(root, "supabase/migrations/20261125160000_118_theory_reprocess_upsert.sql"), "utf8"));
  push("applied_118");
}

const src = (
  await db.query(
    `select id::text, created_by::text, source_filename, storage_path, source_bytes, format, paper_suggestions, summary, extractor_version, exam_paper_id::text
     from import_batches where id = $1`,
    [SOURCE_BATCH],
  )
).rows[0];
if (!src) throw new Error("source missing");
push("source", { id: src.id, owner: src.created_by });

const ownerId = src.created_by;
const email = (await db.query(`select email from auth.users where id = $1`, [ownerId])).rows[0]?.email;
const tempPass = `Local-Verify-${randomUUID().slice(0, 8)}!`;
await service.auth.admin.updateUserById(ownerId, { password: tempPass });
const anon = createClient(apiUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
const login = await anon.auth.signInWithPassword({ email, password: tempPass });
if (login.error) throw login.error;
const userClient = createClient(apiUrl, anonKey, {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { headers: { Authorization: `Bearer ${login.data.session.access_token}` } },
});
push("signed_in", { email });

const dl = await service.storage.from("question-imports").download(src.storage_path);
if (dl.error) throw dl.error;
const docxBytes = Buffer.from(await dl.data.arrayBuffer());

const newBatchId = randomUUID();
const newSha = createHash("sha256").update(`econ-118-copy-${newBatchId}`).digest("hex");
const newStoragePath = `${newBatchId}/COMPLETE-2025.docx`;
const up = await service.storage.from("question-imports").upload(newStoragePath, docxBytes, {
  contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  upsert: true,
});
if (up.error) throw up.error;

await db.query("begin");
await db.query(`select set_config('eps.import_item_internal','1',true), set_config('eps.theory_import_internal','1',true)`);

await db.query(
  `insert into import_batches (
     id, created_by, status, source_filename, storage_path, source_sha256, source_bytes,
     format, paper_suggestions, summary, extractor_version, exam_paper_id
   ) values ($1,$2,'in_review',$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10,$11)`,
  [
    newBatchId,
    ownerId,
    src.source_filename,
    newStoragePath,
    newSha,
    docxBytes.byteLength,
    src.format,
    j(src.paper_suggestions),
    j(src.summary),
    src.extractor_version,
    src.exam_paper_id,
  ],
);

const sections = (await db.query(`select * from import_batch_sections where batch_id = $1 order by ordinal`, [SOURCE_BATCH])).rows;
const sectionMap = new Map();
for (const s of sections) {
  const id = randomUUID();
  sectionMap.set(s.id, id);
  await db.query(
    `insert into import_batch_sections (id, batch_id, kind, ordinal, source_label, source_title, detected, exam_paper_id)
     values ($1,$2,$3,$4,$5,$6,$7::jsonb,$8)`,
    [id, newBatchId, s.kind, s.ordinal, s.source_label, s.source_title, j(s.detected), s.exam_paper_id],
  );
}

// Copy objective items + only preserved saved theory (4,6,7)
const items = (await db.query(`select * from import_batch_items where batch_id = $1 order by sequence`, [SOURCE_BATCH])).rows;
let copied = 0;
for (const item of items) {
  const kind = item.item_kind || "objective";
  if (kind === "theory") {
    if (!PRESERVE_SAVED.has(Number(item.source_number))) continue;
    if (!item.saved_question_id) continue;
  }
  const id = randomUUID();
  await db.query(
    `insert into import_batch_items (
       id, batch_id, section_id, item_kind, sequence, source_number,
       extracted, working, warnings, resolved_warnings, review_state, review_history,
       answer_confirmed, answer_confirmed_at, answer_confirmed_by,
       saved_question_id, linked_question_id, duplicate_decision, updated_by
     ) values (
       $1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9::jsonb,$10::jsonb,$11,$12::jsonb,
       $13,$14,$15,$16,$17,$18,$19
     )`,
    [
      id,
      newBatchId,
      item.section_id ? sectionMap.get(item.section_id) : null,
      kind,
      item.sequence,
      item.source_number,
      j(item.extracted),
      j(item.working),
      j(item.warnings ?? []),
      j(item.resolved_warnings ?? []),
      item.review_state,
      j(item.review_history ?? []),
      item.answer_confirmed,
      item.answer_confirmed_at,
      item.answer_confirmed_by,
      item.saved_question_id,
      item.linked_question_id,
      item.duplicate_decision,
      ownerId,
    ],
  );
  copied += 1;
}
const theoryKept = (
  await db.query(
    `select source_number, review_state, saved_question_id is not null as saved
     from import_batch_items where batch_id = $1 and item_kind = 'theory' order by source_number`,
    [newBatchId],
  )
).rows;
await db.query("commit");
push("cloned", { batchId: newBatchId, copied, theoryKept });

const extracted = extractPaperDocx(new Uint8Array(docxBytes));
if (extracted.status !== "ok") throw new Error("extract failed");
const plan = buildPaperImportPlan(extracted.result);
const theoryQuestions = new Map();
for (const section of extracted.result.sections) {
  if (section.kind !== "theory") continue;
  for (const q of section.extraction.questions) {
    if (q.sourceNumber != null) theoryQuestions.set(q.sourceNumber, q);
  }
}
const batchPatch = {
  status: "in_review",
  extractor_version: "verify-118-workflow",
  format: plan.format,
  paper_suggestions: plan.paperSuggestions,
  summary: {
    questions: plan.summary.objectiveQuestions + plan.summary.theoryQuestions,
    objectiveQuestions: plan.summary.objectiveQuestions,
    theoryQuestions: plan.summary.theoryQuestions,
    contentKind: extracted.result.contentKind,
  },
};
push("plan", { objective: plan.summary.objectiveQuestions, theory: plan.summary.theoryQuestions });

async function previewApply(label) {
  const existing = (
    await db.query(
      `select source_number, saved_question_id is not null as saved, review_state
       from import_batch_items where batch_id = $1 and item_kind = 'theory' order by source_number`,
      [newBatchId],
    )
  ).rows;
  const existingNums = new Set(existing.map((r) => Number(r.source_number)));
  const wouldAdd = plan.theoryItems.map((i) => i.sourceNumber).filter((n) => n != null && !existingNums.has(n));
  push(`${label}_would_add`, { wouldAdd, existing });

  const preview = await userClient.rpc("admin_preview_reprocess_theory", {
    p_batch_id: newBatchId,
    p_sections: plan.sections,
    p_theory_items: plan.theoryItems,
    p_batch_patch: batchPatch,
  });
  if (preview.error) throw new Error(`${label} preview: ${preview.error.message}`);
  push(`${label}_preview`, preview.data);

  const applied = await userClient.rpc("admin_apply_reprocess_theory", {
    p_batch_id: newBatchId,
    p_preview_fingerprint: preview.data.fingerprint,
    p_sections: plan.sections,
    p_theory_items: plan.theoryItems,
    p_batch_patch: batchPatch,
  });
  if (applied.error) throw new Error(`${label} apply: ${applied.error.message}`);
  push(`${label}_apply`, applied.data);
  return { preview: preview.data, apply: applied.data, wouldAdd };
}

const first = await previewApply("run1");
const addMatches =
  first.wouldAdd.length === EXPECT_ADD.length && EXPECT_ADD.every((n) => first.wouldAdd.includes(n));
push("add_matches_expected", { expected: EXPECT_ADD, actual: first.wouldAdd, ok: addMatches });
push("preview_counts", {
  add: first.preview.add,
  skipSavedProtected: first.preview.skipSavedProtected,
  keepEdits: first.preview.keepEdits,
});

// Materialize recoverable assets onto new/updated unsaved theory items
const recovered = recoverDocxAssets(new Uint8Array(docxBytes));
const bytesByKey = recovered.status === "ok" ? new Map(recovered.assets.map((a) => [a.key, a])) : new Map();
const theoryRows = (
  await db.query(
    `select id::text, source_number, review_state, saved_question_id::text as saved
     from import_batch_items where batch_id = $1 and item_kind = 'theory' order by source_number`,
    [newBatchId],
  )
).rows;
for (const row of theoryRows) {
  if (row.saved || row.review_state === "saved") continue;
  const sn = Number(row.source_number);
  const question = theoryQuestions.get(sn);
  if (!question?.assets?.length) continue;
  const assets = [];
  for (const asset of question.assets.filter((a) => a.recoverable)) {
    const blob = bytesByKey.get(asset.key);
    if (!blob) continue;
    const objectPath = `${newBatchId}/assets/${row.id}/${String(asset.key).replace(/[^a-zA-Z0-9._-]+/g, "_")}.png`;
    const uploaded = await service.storage.from("question-imports").upload(objectPath, Buffer.from(blob.bytes), {
      contentType: asset.mime || "image/png",
      upsert: true,
    });
    if (uploaded.error) continue;
    assets.push({
      id: asset.key,
      paragraph: asset.paragraph,
      role: asset.role,
      alt: asset.alt,
      mime: asset.mime || "image/png",
      sourcePath: asset.path,
      storagePath: objectPath,
      recovered: true,
    });
  }
  if (!assets.length) continue;
  const staged = enrichTheory(question, assets);
  await db.query("begin");
  await db.query(`select set_config('eps.import_item_internal','1',true), set_config('eps.theory_import_internal','1',true)`);
  await db.query(
    `update import_batch_items set working = $2::jsonb, extracted = $3::jsonb, warnings = $4::jsonb, updated_at = now() where id = $1`,
    [row.id, j(staged.working), j(staged.extracted), j(staged.warnings)],
  );
  await db.query("commit");
}
push("assets_done");

// Mixed paper
const subjectId = (
  await db.query(
    `select coalesce(
       (select subject_id from exam_papers where id = $1),
       (select p.subject_id from import_batches b join exam_papers p on p.id = b.exam_paper_id where b.id = $2)
     )::text as subject_id`,
    [src.exam_paper_id, newBatchId],
  )
).rows[0].subject_id;

const mixedPaperId = randomUUID();
await db.query(
  `insert into exam_papers (id, subject_id, title, year, paper_type, status, created_by, updated_by)
   values ($1,$2,$3,2025,'mixed','draft',$4,$4)`,
  [mixedPaperId, subjectId, `Economics 2025 Mixed 118 ${newBatchId.slice(0, 8)}`, ownerId],
);
await db.query("begin");
await db.query(`select set_config('eps.import_item_internal','1',true), set_config('eps.theory_import_internal','1',true)`);
await db.query(`update import_batch_sections set exam_paper_id = $2 where batch_id = $1`, [newBatchId, mixedPaperId]);
await db.query(`update import_batches set exam_paper_id = $2 where id = $1`, [newBatchId, mixedPaperId]);
await db.query("commit");
push("mixed_paper", { id: mixedPaperId, subjectId });

// Place already-saved linked questions onto mixed paper
const savedLinks = (
  await db.query(
    `select saved_question_id::text as qid, source_number, item_kind
     from import_batch_items where batch_id = $1 and saved_question_id is not null`,
    [newBatchId],
  )
).rows;
for (const link of savedLinks) {
  const kind = link.item_kind === "theory" ? "theory" : "objective";
  const displayOrder = kind === "theory" ? 250 + Number(link.source_number) : Number(link.source_number);
  const exists = await db.query(`select 1 from exam_paper_questions where paper_id = $1 and question_id = $2`, [
    mixedPaperId,
    link.qid,
  ]);
  if (exists.rows.length) continue;
  await db.query(
    `insert into exam_paper_questions (paper_id, question_id, source_number, display_order, membership_kind)
     values ($1,$2,$3,$4,$5)`,
    [mixedPaperId, link.qid, link.source_number, displayOrder, kind],
  );
}

async function paperCounts(label) {
  const counts = (
    await db.query(
      `select count(*)::int as total,
              count(*) filter (where coalesce(epq.membership_kind, case when q.question_type::text='theory' then 'theory' else 'objective' end)='objective')::int as obj,
              count(*) filter (where coalesce(epq.membership_kind, case when q.question_type::text='theory' then 'theory' else 'objective' end)='theory')::int as theory,
              count(distinct epq.question_id)::int as distinct_q
       from exam_paper_questions epq
       join questions q on q.id = epq.question_id
       where epq.paper_id = $1`,
      [mixedPaperId],
    )
  ).rows[0];
  const dups = (
    await db.query(
      `select membership_kind, source_number, count(*)::int as n
       from exam_paper_questions
       where paper_id = $1 and source_number is not null and membership_kind is not null
       group by 1,2 having count(*) > 1`,
      [mixedPaperId],
    )
  ).rows;
  const row = { ...counts, duplicates: dups };
  push(label, row);
  return row;
}

await paperCounts("paper_after_seed");

// Save unsaved theory via admin_save_theory_import_item
const unsaved = (
  await db.query(
    `select id::text, source_number, working
     from import_batch_items
     where batch_id = $1 and item_kind = 'theory' and saved_question_id is null
     order by source_number`,
    [newBatchId],
  )
).rows;
push("to_save", { numbers: unsaved.map((r) => r.source_number) });

for (const row of unsaved) {
  const working = typeof row.working === "string" ? JSON.parse(row.working) : structuredClone(row.working);
  const approvals = { ...(working.approvals || {}) };
  const walk = (node, key) => {
    if (node?.suggestion) approvals[key] = { by: ownerId, at: new Date().toISOString(), revision: "verify-118" };
    for (const part of node?.parts || []) walk(part, part.stableKey || part.label || "part");
  };
  walk(working, "root");
  working.approvals = approvals;
  // Resolve blockers for local verify save
  await db.query("begin");
  await db.query(`select set_config('eps.import_item_internal','1',true), set_config('eps.theory_import_internal','1',true)`);
  const stamped = await db.query(
    `update import_batch_items
     set working = $2::jsonb,
         review_state = 'approved',
         resolved_warnings = '["unsupported_content","ambiguous_boundary","missing_suggested_answer","prompt_answer_scope_mismatch","numbering_gap"]'::jsonb,
         updated_at = clock_timestamp(),
         updated_by = $3
     where id = $1
     returning to_json(updated_at)#>>'{}' as updated_at`,
    [row.id, j(working), ownerId],
  );
  await db.query("commit");
  const stampIso = stamped.rows[0].updated_at;
  const save = await userClient.rpc("admin_save_theory_import_item", {
    p_item_id: row.id,
    p_expected_updated_at: stampIso,
  });
  if (save.error) {
    const cur = await db.query(
      `select to_json(updated_at)#>>'{}' as updated_at, review_state from import_batch_items where id = $1`,
      [row.id],
    );
    push("save_error", {
      n: row.source_number,
      message: save.error.message,
      sent: stampIso,
      db: cur.rows[0]?.updated_at,
      state: cur.rows[0]?.review_state,
    });
  } else push("saved", { n: row.source_number, questionId: save.data });
}

const afterFirst = await paperCounts("paper_after_first");
const second = await previewApply("run2");
const afterSecond = await paperCounts("paper_after_second");

const q1 = (
  await db.query(
    `select q.id::text, q.question_text from exam_paper_questions epq
     join questions q on q.id = epq.question_id
     where epq.paper_id = $1 and coalesce(epq.membership_kind,'theory')='theory' and epq.source_number = 1`,
    [mixedPaperId],
  )
).rows[0];
const q2 = (
  await db.query(
    `select q.id::text, q.question_text from exam_paper_questions epq
     join questions q on q.id = epq.question_id
     where epq.paper_id = $1 and coalesce(epq.membership_kind,'theory')='theory' and epq.source_number = 2`,
    [mixedPaperId],
  )
).rows[0];
const q32 = (
  await db.query(
    `select q.id::text, q.question_text, q.explanation from exam_paper_questions epq
     join questions q on q.id = epq.question_id
     where epq.paper_id = $1 and coalesce(epq.membership_kind,'objective')='objective' and epq.source_number = 32`,
    [mixedPaperId],
  )
).rows[0];

push("assets", {
  q1Diagram: /eps-asset:/.test(q1?.question_text ?? ""),
  q1Id: q1?.id ?? null,
  q2Table: /AGE GROUP|POPULATION DISTRIBUTION|0\s*-\s*10/i.test(q2?.question_text ?? ""),
  q2Id: q2?.id ?? null,
  q32Graph: /eps-asset:/.test(q32?.question_text ?? "") || /eps-asset:/.test(q32?.explanation ?? ""),
  q32Id: q32?.id ?? null,
  q1Snippet: (q1?.question_text ?? "").slice(0, 180),
  q2Snippet: (q2?.question_text ?? "").slice(0, 220),
});

report.cloneBatchId = newBatchId;
report.mixedPaperId = mixedPaperId;
report.afterFirst = afterFirst;
report.afterSecond = afterSecond;
report.firstWouldAdd = first.wouldAdd;
report.secondPreview = second.preview;
report.ok =
  addMatches &&
  Number(first.preview.skipSavedProtected) === 3 &&
  afterFirst.obj === 50 &&
  afterFirst.theory === 8 &&
  afterFirst.total === 58 &&
  afterFirst.duplicates.length === 0 &&
  afterSecond.obj === 50 &&
  afterSecond.theory === 8 &&
  afterSecond.total === 58 &&
  afterSecond.duplicates.length === 0 &&
  Number(second.preview.add) === 0;

fs.writeFileSync(path.join(root, "tmp/econ-118-workflow.json"), JSON.stringify(report, null, 2));
console.log(
  JSON.stringify(
    {
      ok: report.ok,
      cloneBatchId: newBatchId,
      mixedPaperId,
      firstWouldAdd: first.wouldAdd,
      afterFirst,
      afterSecond,
      secondAdd: second.preview.add,
      assets: report.steps.find((s) => s.step === "assets"),
    },
    null,
    2,
  ),
);
await db.end();
process.exit(report.ok ? 0 : 2);
