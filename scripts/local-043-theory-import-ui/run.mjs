/**
 * Isolated Import Centre proof for theory and mixed review.
 * Replays local migrations, stages synthetic DOCX through the application parser,
 * then leaves Postgres and a dev server running for the browser harness.
 *
 *   node --experimental-strip-types scripts/local-043-theory-import-ui/run.mjs
 */
import { createHash } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..", "..");
const migrations = path.join(root, "supabase", "migrations");
const deps = path.join(root, "scripts", "local-016-ticket-reads-verify");
const dataDir = path.join(__dirname, ".pgdata");
const port = 55463;
const EDITOR = "23000000-0000-4000-8000-000000000002";
const VIEWER = "23000000-0000-4000-8000-000000000093";
const SUBJECT = "44444444-4444-4444-8444-444444444444";
const OBJECTIVE_PAPER = "23000000-0000-4000-8000-000000000231";
const THEORY_PAPER = "23000000-0000-4000-8000-000000000232";
const pg = createRequire(path.join(deps, "package.json"))("pg");
const { extractPaperDocx } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/index.ts")).href);
const { buildPaperImportPlan, paperHasTheorySection } = await import(pathToFileURL(path.join(root, "src/lib/import/theory-stage.ts")).href);

const results = [];
const check = (name, condition, detail = "") => {
  results.push(Boolean(condition));
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${!condition && detail ? ` — ${detail}` : ""}`);
};

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function zip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.from(content);
    const data = deflateRawSync(raw);
    const nameBuf = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(raw), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc32(raw), 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(Buffer.concat([local, nameBuf, data]));
    centrals.push(Buffer.concat([central, nameBuf]));
    offset += locals.at(-1).length;
  }
  const centralDir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(centralDir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralDir, end]);
}
const NS = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"`;
const run = (text, bold = false) => `<w:r>${bold ? "<w:rPr><w:b/></w:rPr>" : ""}<w:t xml:space="preserve">${text}</w:t></w:r>`;
const para = (text, bold = false) => `<w:p>${run(text, bold)}</w:p>`;
const docx = (paragraphs) => zip({
  "[Content_Types].xml": "<Types/>",
  "word/document.xml": `<?xml version="1.0" encoding="UTF-8"?><w:document ${NS}><w:body>${paragraphs.join("")}<w:sectPr/></w:body></w:document>`,
});

const objectiveDoc = docx([
  para("1. Which practice promotes unity?"),
  para("A. Tribalism"),
  para("B. Tolerance", true),
  para("C. Isolation"),
  para("D. Silence"),
  para("Tolerance helps unity."),
]);
const theoryDoc = docx([
  para("WASSCE 2033", true),
  para("SOCIAL STUDIES", true),
  para("THEORY", true),
  para("1. Explain civic participation."),
  para("(a) Explain one reason."),
  para("(i) State the group."),
  para("Suggested group answer", true),
  para("Citizens."),
  para("2. State one duty."),
]);
const mixedDoc = docx([
  para("OBJECTIVE TEST", true),
  para("1. Which practice promotes unity?"),
  para("A. Tribalism"),
  para("B. Tolerance", true),
  para("C. Isolation"),
  para("D. Silence"),
  para("Tolerance helps unity."),
  para("THEORY", true),
  para("1. Explain civic participation."),
  para("(a) Explain one reason."),
  para("Suggested reason", true),
  para("People join local groups."),
]);

async function replay(db) {
  const storageStub = path.join(root, "scripts", "local-013-grants-verify", "storage_stub.sql");
  await db.query(fs.readFileSync(path.join(root, "scripts", "local-011-verify", "auth_stub.sql"), "utf8"));
  await db.query(`
    alter table auth.users add column if not exists raw_app_meta_data jsonb not null default '{}'::jsonb;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  `);
  for (const file of fs.readdirSync(migrations).filter((name) => name.endsWith(".sql")).sort()) {
    if (file.includes("_013_")) await db.query(fs.readFileSync(storageStub, "utf8"));
    await db.query(fs.readFileSync(path.join(migrations, file), "utf8"));
  }
}

async function asUser(db, userId, sql, params = []) {
  await db.query("begin");
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    await db.query("select set_config('request.jwt.claim.role', 'authenticated', true)");
    await db.query("set local role authenticated");
    const out = await db.query(sql, params);
    await db.query("commit");
    return { ok: true, rows: out.rows };
  } catch (error) {
    await db.query("rollback");
    return { ok: false, error: error.message };
  }
}

async function stageDocument(db, filename, bytes) {
  const extracted = extractPaperDocx(bytes);
  if (extracted.status !== "ok") throw new Error(extracted.message);
  const batch = await db.query(
    `insert into public.import_batches (created_by, status, source_filename, source_bytes, source_sha256)
     values ($1, 'uploaded', $2, $3, $4) returning id::text`,
    [EDITOR, filename, bytes.length, createHash("sha256").update(filename).digest("hex")],
  );
  const batchId = batch.rows[0].id;
  if (!paperHasTheorySection(extracted.result)) {
    const objective = extracted.result.sections.find((section) => section.kind === "objective");
    const items = objective.extraction.questions.map((question) => ({
      sequence: question.sequence,
      source_number: question.sourceNumber,
      extracted: question,
      working: {
        questionText: question.questionText,
        options: question.options.map((option) => ({ label: option.label, text: option.text })),
        correctOptionLabel: question.answer.status === "candidate" ? question.answer.label : null,
        explanation: question.explanation,
        topicId: null,
        difficulty: null,
        sourceLabel: question.sourceLabel,
      },
      answer_candidate: question.answer,
      warnings: question.warnings,
    }));
    const inserted = await asUser(db, EDITOR, `select public.admin_insert_import_batch_items($1::uuid, $2::jsonb)`, [batchId, JSON.stringify(items)]);
    check(`${filename} stays on the objective insert path`, inserted.ok && !paperHasTheorySection(extracted.result), inserted.error);
    return { batchId, kind: "objective" };
  }
  const plan = buildPaperImportPlan(extracted.result);
  const staged = await asUser(
    db,
    EDITOR,
    `select public.admin_stage_theory_import($1::uuid, $2::jsonb, $3::jsonb) as value`,
    [batchId, JSON.stringify(plan.sections), JSON.stringify(plan.theoryItems)],
  );
  if (!staged.ok) throw new Error(staged.error);
  if (plan.objectiveItems.length) {
    const inserted = await asUser(db, EDITOR, `select public.admin_insert_import_batch_items($1::uuid, $2::jsonb)`, [batchId, JSON.stringify(plan.objectiveItems)]);
    if (!inserted.ok) throw new Error(inserted.error);
  }
  await db.query(`update public.import_batches set status = 'in_review', format = $2 where id = $1`, [batchId, plan.format]);
  return { batchId, kind: plan.summary.objectiveQuestions && plan.summary.theoryQuestions ? "mixed" : "theory", plan };
}

async function main() {
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  const entry = path.join(deps, "node_modules", "embedded-postgres", "dist", "index.js");
  const mod = await import(pathToFileURL(entry).href);
  const EmbeddedPostgres = mod.default ?? mod;
  const postgres = new EmbeddedPostgres({ databaseDir: dataDir, user: "postgres", password: "postgres", port, persistent: false });
  await postgres.initialise();
  await postgres.start();
  const admin = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "postgres" });
  await admin.connect();
  await admin.query("create database eps_theory_ui with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'");
  await admin.end();
  const db = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_theory_ui" });
  await db.connect();
  pg.types.setTypeParser(1184, (value) => value);

  await replay(db);
  await db.query("insert into auth.users (id, email) values ($1, $2), ($3, $4)", [EDITOR, "editor-ui@test", VIEWER, "viewer-ui@test"]);
  await db.query("update public.profiles set role = 'admin' where id = any($1::uuid[])", [[EDITOR, VIEWER]]);
  await db.query("begin");
  await db.query("select set_config('request.jwt.claim.sub', '', true)");
  await db.query("select set_config('request.jwt.claim.role', 'service_role', true)");
  await db.query("set local role service_role");
  await db.query("select public.admin_bootstrap_membership($1, 'super_admin')", [EDITOR]);
  await db.query("commit");
  await db.query(
    `insert into public.admin_teams (id, name, created_by) values ('23000000-0000-4000-8000-000000000240', 'Reviewers', $1)`,
    [EDITOR],
  );
  await db.query(
    `insert into public.admin_memberships (user_id, level, team_id, permissions, created_by)
     values ($1, 'client_admin', '23000000-0000-4000-8000-000000000240', '{content.view}', $2)`,
    [VIEWER, EDITOR],
  );
  await db.query(
    `insert into public.exam_papers (id, subject_id, title, year, paper_number, paper_type, status, created_by, updated_by)
     values ($1, $3, 'Social Studies objective draft', 2033, '1', 'objective', 'draft', $4, $4),
            ($2, $3, 'Social Studies theory draft', 2033, '2', 'theory', 'draft', $4, $4)`,
    [OBJECTIVE_PAPER, THEORY_PAPER, SUBJECT, EDITOR],
  );

  const objectiveOnly = extractPaperDocx(objectiveDoc);
  check("objective-only document has no theory section", objectiveOnly.status === "ok" && !paperHasTheorySection(objectiveOnly.result));
  const objectiveBatch = await stageDocument(db, "objective-only.docx", objectiveDoc);
  const theoryBatch = await stageDocument(db, "theory-only.docx", theoryDoc);
  const mixedBatch = await stageDocument(db, "mixed.docx", mixedDoc);

  const theoryItems = await db.query(
    `select id::text, sequence, item_kind, extracted, working, review_state from public.import_batch_items where batch_id = $1 order by sequence`,
    [theoryBatch.batchId],
  );
  const nested = theoryItems.rows[0];
  check(
    "theory batch stores nested part keys",
    nested?.item_kind === "theory" && nested.extracted.parts?.[0]?.stableKey === "a" && nested.extracted.parts?.[0]?.parts?.[0]?.stableKey === "a/i",
    JSON.stringify(theoryItems.rows.map((row) => ({ sequence: row.sequence, keys: row.extracted?.parts }))),
  );
  if (!nested?.extracted?.parts?.[0]?.parts?.[0]) throw new Error("theory fixture did not produce a nested part");
  const version = (await db.query(`select updated_at::text as updated_at from public.import_batch_items where id = $1`, [nested.id])).rows[0].updated_at;
  const edited = structuredClone(nested.working);
  edited.prompt = "Working civic prompt";
  edited.parts[0].parts[0].prompt = "Working group prompt";
  const corrected = await asUser(db, EDITOR, `select public.admin_correct_theory_import_item($1::uuid, $2::timestamptz, $3::jsonb)`, [nested.id, version, JSON.stringify(edited)]);
  const afterCorrect = await db.query(`select extracted->>'prompt' as extracted_prompt, working->>'prompt' as working_prompt, saved_question_id from public.import_batch_items where id = $1`, [nested.id]);
  check("corrected prompt stays in staging until save", corrected.ok && afterCorrect.rows[0].working_prompt === "Working civic prompt" && afterCorrect.rows[0].extracted_prompt !== "Working civic prompt" && afterCorrect.rows[0].saved_question_id == null, corrected.error);

  const suggestionVersion = (await db.query(`select updated_at::text as updated_at from public.import_batch_items where id = $1`, [nested.id])).rows[0].updated_at;
  const approved = await asUser(db, EDITOR, `select public.admin_approve_theory_suggestion($1::uuid, $2::timestamptz, $3::text)`, [nested.id, suggestionVersion, "a/i"]);
  const approval = await db.query(`select working->'approvals'->'a/i' as approval from public.import_batch_items where id = $1`, [nested.id]);
  check("suggestion approval is stored", approved.ok && approval.rows[0].approval?.by === EDITOR, approved.error);
  const sameVersion = (await db.query(`select updated_at::text as updated_at from public.import_batch_items where id = $1`, [nested.id])).rows[0].updated_at;
  const sameTree = (await db.query(`select working from public.import_batch_items where id = $1`, [nested.id])).rows[0].working;
  const kept = await asUser(db, EDITOR, `select public.admin_correct_theory_import_item($1::uuid, $2::timestamptz, $3::jsonb)`, [nested.id, sameVersion, JSON.stringify(sameTree)]);
  const keptApproval = await db.query(`select working->'approvals'->'a/i'->>'at' as at from public.import_batch_items where id = $1`, [nested.id]);
  check("unchanged text keeps suggestion approval", kept.ok && keptApproval.rows[0].at === approval.rows[0].approval.at, kept.error);
  const changedVersion = (await db.query(`select updated_at::text as updated_at from public.import_batch_items where id = $1`, [nested.id])).rows[0].updated_at;
  const changedTree = structuredClone(sameTree);
  changedTree.parts[0].prompt = "Changed parent reason";
  const cleared = await asUser(db, EDITOR, `select public.admin_correct_theory_import_item($1::uuid, $2::timestamptz, $3::jsonb)`, [nested.id, changedVersion, JSON.stringify(changedTree)]);
  const clearedApproval = await db.query(`select working->'approvals' ? 'a/i' as present from public.import_batch_items where id = $1`, [nested.id]);
  check("parent prompt change clears descendant suggestion approval", cleared.ok && clearedApproval.rows[0].present === false, cleared.error);

  const rubricVersion = (await db.query(`select updated_at::text as updated_at from public.import_batch_items where id = $1`, [nested.id])).rows[0].updated_at;
  const rubric = await asUser(db, EDITOR, `select public.admin_set_theory_import_rubric($1::uuid, $2::timestamptz, $3::jsonb)`, [nested.id, rubricVersion, JSON.stringify([{ partKey: "a/i", pointText: "Names the group", marks: 2 }])]);
  const rubricRow = await db.query(`select working->'rubricApproval'->>'by' as by from public.import_batch_items where id = $1`, [nested.id]);
  check("rubric approval records the reviewer", rubric.ok && rubricRow.rows[0].by === EDITOR, rubric.error);
  const rubricPromptVersion = (await db.query(`select updated_at::text as updated_at from public.import_batch_items where id = $1`, [nested.id])).rows[0].updated_at;
  const rubricTree = (await db.query(`select working from public.import_batch_items where id = $1`, [nested.id])).rows[0].working;
  rubricTree.parts[0].parts[0].prompt = "Changed group prompt";
  const rubricCleared = await asUser(db, EDITOR, `select public.admin_correct_theory_import_item($1::uuid, $2::timestamptz, $3::jsonb)`, [nested.id, rubricPromptVersion, JSON.stringify(rubricTree)]);
  const rubricAfter = await db.query(`select working ? 'rubricApproval' as present from public.import_batch_items where id = $1`, [nested.id]);
  check("prompt change clears rubric approval", rubricCleared.ok && rubricAfter.rows[0].present === false, rubricCleared.error);

  const pendingSave = await asUser(db, EDITOR, `select public.admin_save_theory_import_item($1::uuid, $2::timestamptz)`, [nested.id, (await db.query(`select updated_at::text as updated_at from public.import_batch_items where id = $1`, [nested.id])).rows[0].updated_at]);
  check("unapproved theory item is not saved", !pendingSave.ok && pendingSave.error.includes("THEORY_ITEM_NOT_APPROVED"), pendingSave.error);
  const approveItem = await asUser(db, EDITOR, `select public.admin_approve_theory_import_item($1::uuid, $2::timestamptz)`, [nested.id, (await db.query(`select updated_at::text as updated_at from public.import_batch_items where id = $1`, [nested.id])).rows[0].updated_at]);
  const section = await db.query(`select id::text from public.import_batch_sections where batch_id = $1 and kind = 'theory'`, [theoryBatch.batchId]);
  const linked = await asUser(db, EDITOR, `select public.admin_link_import_section_paper($1::uuid, $2::uuid)`, [section.rows[0].id, THEORY_PAPER]);
  const firstSave = await asUser(db, EDITOR, `select public.admin_save_theory_import_item($1::uuid, $2::timestamptz) as value`, [nested.id, (await db.query(`select updated_at::text as updated_at from public.import_batch_items where id = $1`, [nested.id])).rows[0].updated_at]);
  const secondSave = await asUser(db, EDITOR, `select public.admin_save_theory_import_item($1::uuid, $2::timestamptz) as value`, [nested.id, (await db.query(`select updated_at::text as updated_at from public.import_batch_items where id = $1`, [nested.id])).rows[0].updated_at]);
  const questionCount = await db.query(`select count(*)::int as count from public.questions q join public.import_batch_items i on i.saved_question_id = q.id where i.id = $1`, [nested.id]);
  const partCount = await db.query(`select count(*)::int as count from public.theory_question_parts where question_id = $1`, [firstSave.rows?.[0]?.value]);
  check("repeated save reuses one theory question and its parts", approveItem.ok && linked.ok && firstSave.ok && secondSave.ok && firstSave.rows[0].value === secondSave.rows[0].value && questionCount.rows[0].count === 1 && partCount.rows[0].count >= 2, `${approveItem.error ?? ""} ${linked.error ?? ""} ${firstSave.error ?? ""} ${secondSave.error ?? ""}`);

  const incomplete = theoryItems.rows[1];
  const incompleteSave = await asUser(db, EDITOR, `select public.admin_save_theory_import_item($1::uuid, $2::timestamptz)`, [incomplete.id, (await db.query(`select updated_at::text as updated_at from public.import_batch_items where id = $1`, [incomplete.id])).rows[0].updated_at]);
  check("incomplete theory item remains unsaved", !incompleteSave.ok && incomplete.review_state === "pending", incompleteSave.error);
  const denied = await asUser(db, VIEWER, `select public.admin_correct_theory_import_item($1::uuid, $2::timestamptz, $3::jsonb)`, [incomplete.id, (await db.query(`select updated_at::text as updated_at from public.import_batch_items where id = $1`, [incomplete.id])).rows[0].updated_at, JSON.stringify(incomplete.working)]);
  check("viewer cannot correct theory staging", !denied.ok && denied.error.includes("ADMIN_PERMISSION_DENIED"), denied.error);

  const duplicate = await db.query(
    `select id::text from public.exam_papers where subject_id = $1 and paper_type = 'theory' and year = 2033 and paper_number = '2' and id <> $2`,
    [SUBJECT, THEORY_PAPER],
  );
  check("fixture keeps one theory paper for that subject, year and number", duplicate.rows.length === 0);
  const paper = await db.query(`select duration_minutes, question_selection_rule from public.exam_papers where id = $1`, [THEORY_PAPER]);
  check("linked theory paper did not gain duration or a selection rule", paper.rows[0].duration_minutes == null && paper.rows[0].question_selection_rule == null);

  const mixedRows = await db.query(`select item_kind, count(*)::int as count from public.import_batch_items where batch_id = $1 group by item_kind order by item_kind`, [mixedBatch.batchId]);
  check("mixed batch keeps objective and theory items", mixedRows.rows.some((row) => row.item_kind == null && row.count >= 1) && mixedRows.rows.some((row) => row.item_kind === "theory" && row.count >= 1), JSON.stringify(mixedRows.rows));
  const objectiveRows = await db.query(`select item_kind from public.import_batch_items where batch_id = $1`, [objectiveBatch.batchId]);
  check("objective batch has no theory rows", objectiveRows.rows.every((row) => row.item_kind == null) && objectiveRows.rows.length >= 1);

  const failed = results.filter((pass) => !pass).length;
  console.log(`${results.length - failed}/${results.length} PASS`);
  console.log(`UI_READY postgres://postgres:postgres@127.0.0.1:${port}/eps_theory_ui`);
  console.log(`OBJECTIVE_BATCH ${objectiveBatch.batchId}`);
  console.log(`THEORY_BATCH ${theoryBatch.batchId}`);
  console.log(`MIXED_BATCH ${mixedBatch.batchId}`);
  if (failed) process.exitCode = 1;

  const nextBin = path.join(root, "node_modules", "next", "dist", "bin", "next");
  const child = spawn(process.execPath, [nextBin, "dev", "-p", "3011"], {
    cwd: root,
    env: { ...process.env, EPS_IMPORT_HARNESS_URL: `postgres://postgres:postgres@127.0.0.1:${port}/eps_theory_ui` },
    stdio: "inherit",
  });
  const stop = async () => {
    child.kill();
    await db.end();
    await postgres.stop();
    process.exit(process.exitCode ?? 0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
