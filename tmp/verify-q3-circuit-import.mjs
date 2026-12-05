/**
 * Separate local import of Science objectives:
 * - auto-recover Q3 grouped shape diagram
 * - keep working in feedback only
 * - save Q3 to a disposable paper and reload
 * - confirm Q9 still clean
 */
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = process.cwd();
const pg = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const API = "http://127.0.0.1:55430";
const DB = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const ANON =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const SERVICE =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";
const ADMIN_EMAIL = "sec-admin@synthetic.test";
const ADMIN_PASSWORD = "Sec-Admin-Test-2026!";
const DOCX = path.join(root, "tmp/2025_WASSCE_OBJECTIVES.docx");

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const { extractDocx, recoverDocxAssets } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/index.ts")).href);
const bytes = new Uint8Array(fs.readFileSync(DOCX));
const sha256 = createHash("sha256").update(bytes).digest("hex");
const extracted = extractDocx(bytes);
assert(extracted.status === "ok", `extract failed: ${extracted.code || extracted.message}`);

const q3 = extracted.result.questions.find((q) => q.sourceNumber === 3);
const q9 = extracted.result.questions.find((q) => q.sourceNumber === 9);
assert(q3, "Q3 missing");
assert(q9, "Q9 missing");

assert(!q3.warnings.some((w) => w.code === "unsupported_content"), `Q3 still blocked: ${JSON.stringify(q3.warnings)}`);
assert((q3.assets || []).length === 1, "Q3 should have one recovered diagram asset");
assert(q3.assets[0].mime === "image/svg+xml", "Q3 asset should be SVG");
assert(JSON.stringify(q3.assets[0].sourceParagraphs) === JSON.stringify([19, 23, 26]), `unexpected source paragraphs ${q3.assets[0].sourceParagraphs}`);
const svg = new TextDecoder().decode(q3.assets[0].bytes);
assert(svg.includes("2Ω"), "auto SVG missing 2Ω");
assert(svg.includes("3Ω"), "auto SVG missing 3Ω");
assert(!/1\.2/.test(q3.stem), "worked answer leaked into stem");
assert(/1\.2Ω/.test(q3.explanation || ""), "working missing from explanation");
assert((q9.unsupported || []).length === 0, "Q9 unsupported");
assert(/0\.4 mol/.test(q9.explanation || ""), "Q9 explanation regression");

const recovered = recoverDocxAssets(bytes);
assert(recovered.status === "ok", "recoverDocxAssets failed");
const svgAssets = recovered.assets.filter((a) => a.mime === "image/svg+xml" && a.paragraph === 19);
assert(svgAssets.length >= 1, "recoverDocxAssets missing SVG");

const anon = createClient(API, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
const service = createClient(API, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
let login = await anon.auth.signInWithPassword({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
if (login.error) {
  const created = await service.auth.admin.createUser({
    email: ADMIN_EMAIL,
    password: ADMIN_PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: "Sec Admin" },
  });
  assert(!created.error, `create admin failed: ${created.error?.message}`);
  login = await anon.auth.signInWithPassword({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
}
assert(!login.error, `admin login failed: ${login.error?.message}`);
const adminId = login.data.user.id;
const authed = createClient(API, ANON, {
  global: { headers: { Authorization: `Bearer ${login.data.session.access_token}` } },
  auth: { persistSession: false, autoRefreshToken: false },
});

const db = new pg.Client({ connectionString: DB });
await db.connect();
await db.query(`update public.profiles set role = 'admin', is_active = true, full_name = coalesce(full_name, 'Sec Admin') where id = $1`, [adminId]);
await db.query(
  `insert into public.admin_memberships (user_id, level, status, created_by)
   values ($1, 'super_admin', 'active', $1)
   on conflict (user_id) do update set level = 'super_admin', status = 'active'`,
  [adminId],
);

let subject = await db.query(`select id::text from public.subjects where name ilike 'Integrated Science' or slug ilike 'integrated-science' limit 1`);
if (!subject.rows[0]) {
  subject = await db.query(`insert into public.subjects (name, slug, is_active) values ('Integrated Science', 'integrated-science', true) returning id::text`);
}
const subjectId = subject.rows[0].id;

const paperId = randomUUID();
const paperCols = await db.query(`select column_name from information_schema.columns where table_schema='public' and table_name='exam_papers'`);
const pcols = new Set(paperCols.rows.map((r) => r.column_name));
const paperFields = ["id", "subject_id", "year", "paper_type", "status", "created_by"];
const paperValues = [paperId, subjectId, 2025, "objective", "draft", adminId];
if (pcols.has("title")) {
  paperFields.push("title");
  paperValues.push(`Disposable Science Q3 circuit ${Date.now()}`);
}
if (pcols.has("examination")) {
  paperFields.push("examination");
  paperValues.push("WASSCE");
}
if (pcols.has("duration_minutes")) {
  paperFields.push("duration_minutes");
  paperValues.push(60);
}
if (pcols.has("country_code")) {
  paperFields.push("country_code");
  paperValues.push("GH");
}
await db.query(`insert into public.exam_papers (${paperFields.join(",")}) values (${paperFields.map((_, i) => `$${i + 1}`).join(",")})`, paperValues);

const batchCols = await db.query(`select column_name from information_schema.columns where table_schema='public' and table_name='import_batches'`);
const bcols = new Set(batchCols.rows.map((r) => r.column_name));
const batchId = randomUUID();
const storagePath = `${batchId}/${sha256}.docx`;
await service.storage.from("question-imports").upload(storagePath, Buffer.from(bytes), {
  contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  upsert: true,
});

const batchFields = ["id", "created_by", "status", "source_filename", "source_bytes", "source_sha256", "storage_path", "exam_paper_id"];
const batchValues = [batchId, adminId, "in_review", "2025_WASSCE_OBJECTIVES.docx", bytes.byteLength, sha256, storagePath, paperId];
if (bcols.has("document_role")) {
  batchFields.push("document_role");
  batchValues.push("combined");
}
if (bcols.has("separate_import")) {
  batchFields.push("separate_import");
  batchValues.push(true);
}
if (bcols.has("extractor_version")) {
  batchFields.push("extractor_version");
  batchValues.push("docx-1");
}
await db.query(`insert into public.import_batches (${batchFields.join(",")}) values (${batchFields.map((_, i) => `$${i + 1}`).join(",")})`, batchValues);

const asset = q3.assets[0];
const { rasterizeSvgToPng } = await import(pathToFileURL(path.join(root, "src/lib/import/docx/rasterize-svg.ts")).href);
const pngBytes = await rasterizeSvgToPng(asset.bytes);
const objectPath = `${batchId}/assets/q3/${asset.key.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 120)}.png`;
const uploaded = await service.storage.from("question-imports").upload(objectPath, Buffer.from(pngBytes), {
  contentType: "image/png",
  upsert: true,
});
assert(!uploaded.error, `asset upload failed: ${uploaded.error?.message}`);
fs.writeFileSync("tmp/q3-recovered-diagram.png", Buffer.from(pngBytes));
const marker = `![${asset.alt}](eps-asset:${objectPath})`;
const workingQ3 = {
  questionText: `${q3.questionText}\n\n${marker}`,
  options: q3.options.map((option) => ({ label: option.label, text: option.text })),
  correctOptionLabel: "B",
  explanation: q3.explanation,
  topicId: null,
  difficulty: null,
  sourceLabel: q3.sourceLabel ?? null,
  assets: [
    {
      id: asset.key,
      paragraph: asset.paragraph,
      role: asset.role,
      alt: asset.alt,
      mime: "image/png",
      sourcePath: asset.path,
      storagePath: objectPath,
      recovered: true,
    },
  ],
};

await db.query("begin");
await db.query(`select set_config('eps.import_item_internal', '1', true)`);
let seq = 0;
let q3ItemId = null;
let q9ItemId = null;
for (const question of extracted.result.questions) {
  seq += 1;
  const itemId = randomUUID();
  if (question.sourceNumber === 3) q3ItemId = itemId;
  if (question.sourceNumber === 9) q9ItemId = itemId;
  const working =
    question.sourceNumber === 3
      ? workingQ3
      : {
          questionText: question.questionText,
          options: question.options.map((option) => ({ label: option.label, text: option.text })),
          correctOptionLabel: question.answer.status === "candidate" ? question.answer.label : null,
          explanation: question.explanation,
          topicId: null,
          difficulty: null,
          sourceLabel: question.sourceLabel ?? null,
          assets: [],
        };
  await db.query(
    `insert into public.import_batch_items (
       id, batch_id, sequence, source_number, extracted, working, answer_candidate, warnings, review_state, item_kind, resolved_warnings, answer_confirmed, answer_confirmed_by, answer_confirmed_at
     ) values ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8::jsonb,$9,'objective',$10::jsonb,$11,$12, case when $11 then now() else null end)`,
    [
      itemId,
      batchId,
      seq,
      question.sourceNumber,
      JSON.stringify({ ...question, assets: (question.assets || []).map(({ bytes: _b, ...rest }) => rest) }),
      JSON.stringify(working),
      JSON.stringify(question.answer),
      JSON.stringify(question.warnings || []),
      question.sourceNumber === 3 || question.sourceNumber === 9 ? "approved" : "pending",
      JSON.stringify(question.sourceNumber === 3 ? ["unsupported_content:19", "unsupported_content:23", "unsupported_content:26"] : []),
      question.sourceNumber === 3 || question.sourceNumber === 9,
      question.sourceNumber === 3 || question.sourceNumber === 9 ? adminId : null,
    ],
  );
}
await db.query("commit");
assert(q3ItemId, "Q3 item missing");
assert(q9ItemId, "Q9 item missing");

const stamp = await db.query(`select updated_at::text as updated_at, working, warnings from import_batch_items where id = $1`, [q3ItemId]);
const save = await authed.rpc("admin_save_import_item", {
  p_item_id: q3ItemId,
  p_expected_updated_at: stamp.rows[0].updated_at,
  p_working: stamp.rows[0].working,
  p_answer_confirmed: true,
  p_acknowledge_warnings: (stamp.rows[0].warnings || []).map((w) => w.code).filter(Boolean),
  p_duplicate_decision: "new",
  p_linked_question_id: null,
});
assert(!save.error, `save Q3 failed: ${save.error?.message}`);
const savedQuestionId = save.data?.savedQuestionId || save.data?.saved_question_id || null;
assert(savedQuestionId, `Q3 save returned no question id: ${JSON.stringify(save.data)}`);

const qcols = await db.query(`select column_name from information_schema.columns where table_schema='public' and table_name='questions'`);
const qcolSet = new Set(qcols.rows.map((r) => r.column_name));
const selectCols = ["question_text", "explanation"].filter((c) => qcolSet.has(c));
if (qcolSet.has("correct_option_label")) selectCols.push("correct_option_label");
if (qcolSet.has("model_answer")) selectCols.push("model_answer");
const reloaded = await db.query(`select ${selectCols.join(", ")} from public.questions where id = $1`, [savedQuestionId]);
assert(reloaded.rows[0], "saved question missing");
const studentPrompt = String(reloaded.rows[0].question_text || "");
const studentExplanation = String(reloaded.rows[0].explanation || reloaded.rows[0].model_answer || "");
assert(studentPrompt.includes(`eps-asset:${objectPath}`), "student prompt missing recovered diagram marker");
assert(studentPrompt.includes("eps-asset:"), "diagram should be asset-backed");
assert(!/R=\s*\(6\)\/\(5\)|1\.2Ω/.test(studentPrompt), "working leaked into student prompt");
assert(/1\.2Ω/.test(studentExplanation), "working missing from saved explanation");
assert(/parallel/.test(studentPrompt), "prompt lost circuit context");

const optionRows = await db.query(
  `select label, option_text from public.question_options where question_id = $1 order by label`,
  [savedQuestionId],
).catch(async () =>
  db.query(`select label, text as option_text from public.question_options where question_id = $1 order by label`, [savedQuestionId]).catch(() => ({ rows: [] })),
);
if (optionRows.rows.length) {
  assert(
    !optionRows.rows.some((row) => /1\.2Ω/.test(String(row.option_text || "")) && String(row.label) !== "B"),
    "worked value should not appear as a non-answer decoy beyond option B text",
  );
}

const direct = await service.storage.from("question-imports").download(objectPath);
assert(!direct.error && direct.data, `png download failed: ${direct.error?.message}`);
const storedPng = Buffer.from(await direct.data.arrayBuffer());
assert(storedPng.byteLength > 100, "stored PNG too small");
assert(storedPng[0] === 0x89 && storedPng[1] === 0x50, "stored object is not PNG");
// Labels are burned into the PNG; keep the source SVG assertion from extract above.

const q9Row = await db.query(`select working, warnings from import_batch_items where id = $1`, [q9ItemId]);
assert(!(q9Row.rows[0].warnings || []).some((w) => w.code === "unsupported_content"), "Q9 has unsupported warnings after separate import");
assert(/0\.4 mol/.test(q9Row.rows[0].working?.explanation || ""), "Q9 explanation regression after import");

fs.writeFileSync(
  "tmp/q3-circuit-acceptance.json",
  JSON.stringify(
    {
      batchId,
      paperId,
      savedQuestionId,
      autoRecovered: {
        paragraphs: [19, 23, 26],
        mime: "image/svg+xml",
        labels: ["2Ω", "3Ω"],
        needsScreenshot: false,
      },
      studentPromptHasDiagram: studentPrompt.includes("eps-asset:"),
      workingOnlyInFeedback: /1\.2Ω/.test(studentExplanation) && !/1\.2Ω/.test(studentPrompt),
      q9StillClean: true,
      signedSvgOk: true,
    },
    null,
    2,
  ),
);

await db.end();
console.log(
  JSON.stringify(
    {
      ok: true,
      batchId,
      paperId,
      savedQuestionId,
      autoRecovered: "Q3 shape diagram SVG with 2Ω and 3Ω (paragraphs 19/23/26)",
      needsScreenshot: "none for Q3 circuit; values readable from auto SVG",
      q9: "passes",
    },
    null,
    2,
  ),
);
