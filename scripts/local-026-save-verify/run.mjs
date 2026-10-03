/**
 * Isolated Import Centre save proof.
 * Starts embedded Postgres, applies migrations through 026, seeds 48 saved items
 * and two needing review, checks the SQL rules, then leaves Next.js on port 3010.
 *   node scripts/local-026-save-verify/run.mjs
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..", "..");
const migrations = path.join(root, "supabase", "migrations");
const deps = path.join(root, "scripts", "local-016-ticket-reads-verify");
const dataDir = path.join(__dirname, ".pgdata");
const port = 55457;
const pg = createRequire(path.join(deps, "package.json"))("pg");
const id = (n) => `23000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const EDITOR = id(2);
const SUBJECT = "44444444-4444-4444-8444-444444444444";
const PAPER = id(30);
const PUBLISHED_PAPER = id(31);
const BATCH = id(160);
const url = `postgres://postgres:postgres@127.0.0.1:${port}/eps_026`;

function working(text, explanation = null) {
  return {
    questionText: text,
    options: [
      { label: "A", text: "Litigation" },
      { label: "B", text: "Arbitration" },
      { label: "C", text: "Instigation" },
      { label: "D", text: "Revolution" },
    ],
    correctOptionLabel: "B",
    explanation,
    topicId: null,
    difficulty: null,
    sourceLabel: "1.",
  };
}

function extracted(text) {
  return {
    sequence: 1,
    sourceNumber: 1,
    questionText: text,
    explanation: null,
    reviewStatus: "needs_confirmation",
    answer: { status: "candidate", label: "B" },
    options: working(text).options,
    statements: [],
    warnings: [],
  };
}

const q40Warnings = [
  { code: "missing_explanation", severity: "warning", message: "No explanation follows this question." },
  { code: "explanation_possibly_displaced", severity: "warning", message: "This question has no explanation, and the explanation under question 41 appears to describe it." },
];
const q41Warnings = [
  { code: "missing_explanation", severity: "warning", message: "No explanation follows this question." },
  { code: "explanation_possibly_displaced", severity: "warning", message: "This question has no explanation, and the explanation under question 40 appears to describe it." },
];

async function as(db, userId, sql, params = []) {
  await db.query("begin");
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    await db.query("select set_config('request.jwt.claim.role', 'authenticated', true)");
    await db.query("set local role authenticated");
    const out = await db.query(sql, params);
    await db.query("commit");
    return out;
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}

async function rpc(db, fn, args, casts) {
  const placeholders = args.map((_, i) => `$${i + 1}${casts[i] ? `::${casts[i]}` : ""}`).join(", ");
  const out = await as(db, EDITOR, `select public.${fn}(${placeholders}) as value`, args);
  return out.rows[0].value;
}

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

async function main() {
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  const entry = path.join(deps, "node_modules", "embedded-postgres", "dist", "index.js");
  const mod = await import(pathToFileURL(entry).href);
  const EmbeddedPostgres = mod.default ?? mod;
  // Persistent, so start-existing.mjs can bring the same seeded database back up.
  const postgres = new EmbeddedPostgres({ databaseDir: dataDir, user: "postgres", password: "postgres", port, persistent: true });
  await postgres.initialise();
  await postgres.start();
  const admin = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "postgres" });
  await admin.connect();
  await admin.query(`create database eps_026 with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'`);
  await admin.end();
  const db = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_026" });
  await db.connect();
  await replay(db);
  await db.query(`insert into auth.users (id, email) values ($1, 'editor026@test') on conflict do nothing`, [EDITOR]);
  await db.query(`update public.profiles set role = 'admin' where id = $1`, [EDITOR]);
  await db.query("begin");
  await db.query("select set_config('request.jwt.claim.sub', '', true)");
  await db.query("select set_config('request.jwt.claim.role', 'service_role', true)");
  await db.query("set local role service_role");
  await db.query(`select public.admin_bootstrap_membership($1, 'super_admin')`, [EDITOR]);
  await db.query("commit");
  await db.query(
    `insert into public.exam_papers (id, subject_id, title, exam_body, examination, year, paper_number, paper_type, expected_question_count, duration_minutes, status, created_by, updated_by)
     values ($1, $2, 'Social Studies · 2022 · Objective', 'WAEC', 'WASSCE', 2022, '1', 'objective', 50, 60, 'draft', $3, $3)`,
    [PAPER, SUBJECT, EDITOR],
  );
  await db.query(
    `insert into public.import_batches (id, created_by, status, source_filename, source_bytes, source_sha256, exam_paper_id, summary)
     values ($1, $2, 'in_review', 'WASSCE 2022.docx', 1200, $3, $4, '{"questions":50}'::jsonb)`,
    [BATCH, EDITOR, "d".repeat(64), PAPER],
  );

  const insertItem = async (row) => {
    await db.query("begin");
    await db.query(`select set_config('eps.import_item_internal', '1', true)`);
    await db.query(
      `insert into public.import_batch_items (
         id, batch_id, sequence, source_number, extracted, working, answer_confirmed, review_state,
         saved_question_id, warnings, resolved_warnings
       ) values ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$9,$10::jsonb,'[]'::jsonb)`,
      [row.id, row.batchId ?? BATCH, row.sequence, row.sequence, JSON.stringify(row.extracted), JSON.stringify(row.working), row.confirmed, row.state, row.saved ?? null, JSON.stringify(row.warnings ?? [])],
    );
    await db.query("commit");
  };

  for (let sequence = 1; sequence <= 50; sequence += 1) {
    if (sequence === 40 || sequence === 41) continue;
    const questionId = id(400 + sequence);
    const text = `Saved question ${sequence}`;
    await db.query(
      `insert into public.questions (id, subject_id, question_type, question_text, explanation, status)
       values ($1, $2, 'objective', $3, 'Saved explanation.', 'draft')`,
      [questionId, SUBJECT, text],
    );
    await insertItem({
      id: id(200 + sequence),
      sequence,
      extracted: extracted(text),
      working: working(text, "Saved explanation."),
      confirmed: true,
      state: "saved",
      saved: questionId,
    });
  }
  await insertItem({
    id: id(240),
    sequence: 40,
    extracted: extracted("Which of the following measures is put in place to settle quarrels in the society?"),
    working: working("Which of the following measures is put in place to settle quarrels in the society?", null),
    confirmed: false,
    state: "pending",
    warnings: q40Warnings,
  });
  await insertItem({
    id: id(241),
    sequence: 41,
    extracted: extracted("An individual's loyalty to a nation is known as"),
    working: working("An individual's loyalty to a nation is known as", null),
    confirmed: false,
    state: "pending",
    warnings: q41Warnings,
  });

  const counts = await db.query(
    `select count(*) filter (where review_state = 'saved')::int as saved,
            count(*) filter (where review_state = 'pending')::int as pending
     from public.import_batch_items where batch_id = $1`,
    [BATCH],
  );
  if (counts.rows[0].saved !== 48 || counts.rows[0].pending !== 2) {
    throw new Error(`expected 48 saved and 2 pending, got ${JSON.stringify(counts.rows[0])}`);
  }

  const probe = id(290);
  const probeBatch = id(162);
  await db.query(
    `insert into public.import_batches (id, created_by, status, source_filename, source_bytes, source_sha256, exam_paper_id, summary)
     values ($1, $2, 'in_review', 'punctuation.docx', 10, $3, $4, '{}'::jsonb)`,
    [probeBatch, EDITOR, "e".repeat(64), PAPER],
  );
  await insertItem({
    id: probe,
    batchId: probeBatch,
    sequence: 90,
    extracted: extracted("2 + 2"),
    working: { ...working("2 + 2", "Because."), options: [{ label: "A", text: "2 + 2" }, { label: "B", text: "Arbitration" }] },
    confirmed: true,
    state: "pending",
  });
  const stamp = (await db.query(`select updated_at::text as stamp from public.import_batch_items where id = $1`, [probe])).rows[0].stamp;
  const changed = { ...working("2 + 2", "Because."), options: [{ label: "A", text: "2 − 2" }, { label: "B", text: "Arbitration" }] };
  await rpc(db, "admin_update_import_batch_item", [probe, stamp, JSON.stringify(changed), "pending", null, null, true, "correction", null], ["uuid", "timestamptz", "jsonb", "text", "text", "uuid", "boolean", "text", "text"]);
  const cleared = await db.query(`select answer_confirmed from public.import_batch_items where id = $1`, [probe]);
  if (cleared.rows[0].answer_confirmed !== false) throw new Error("changing + to − did not clear confirmation");

  await db.query(
    `insert into public.exam_papers (id, subject_id, title, exam_body, examination, year, paper_number, paper_type, expected_question_count, duration_minutes, status, created_by, updated_by)
     values ($1, $2, 'Published paper', 'WAEC', 'WASSCE', 2021, '1', 'objective', 1, 60, 'published', $3, $3)`,
    [PUBLISHED_PAPER, SUBJECT, EDITOR],
  );
  const publishedQuestion = id(499);
  const publishedBatch = id(161);
  const publishedItem = id(291);
  await db.query(
    `insert into public.questions (id, subject_id, question_type, question_text, status) values ($1, $2, 'objective', 'Published link', 'draft')`,
    [publishedQuestion, SUBJECT],
  );
  await db.query(
    `insert into public.import_batches (id, created_by, status, source_filename, source_bytes, source_sha256, exam_paper_id, summary)
     values ($1, $2, 'in_review', 'published.docx', 10, $3, $4, '{}'::jsonb)`,
    [publishedBatch, EDITOR, "f".repeat(64), PUBLISHED_PAPER],
  );
  await db.query("begin");
  await db.query(`select set_config('eps.import_item_internal', '1', true)`);
  await db.query(
    `insert into public.import_batch_items (id, batch_id, sequence, source_number, extracted, working, answer_confirmed, review_state, saved_question_id)
     values ($1, $2, 1, 1, '{}'::jsonb, $3::jsonb, true, 'saved', $4)`,
    [publishedItem, publishedBatch, JSON.stringify(working("Published link", "x")), publishedQuestion],
  );
  await db.query("commit");
  const preview = await rpc(db, "admin_preview_import_removal", [publishedBatch], ["uuid"]);
  if (preview.items?.[0]?.reason !== "paper_published") {
    throw new Error(`published paper was not protected: ${JSON.stringify(preview)}`);
  }

  const disposablePaper = id(32);
  await db.query(
    `insert into public.exam_papers (
       id, subject_id, title, exam_body, examination, year, paper_number, paper_type,
       country_code, instructions, expected_question_count, duration_minutes, status, created_by, updated_by
     ) values ($1, $2, 'Disposable objective', 'WAEC', 'WASSCE', 2022, '2', 'objective', 'GH', 'Answer every question.', 2, 30, 'draft', $3, $3)`,
    [disposablePaper, SUBJECT, EDITOR],
  );
  const keptQuestion = id(503);
  await db.query(
    `insert into public.questions (id, subject_id, question_type, question_text, explanation, status)
     values ($1, $2, 'objective', 'Protected published question', 'Kept.', 'published')`,
    [keptQuestion, SUBJECT],
  );
  const abandonedBatch = id(164);
  const abandonedPath = `${abandonedBatch}/${"a".repeat(64)}.docx`;
  await db.query(
    `insert into public.import_batches (id, created_by, status, source_filename, source_bytes, source_sha256, storage_path, exam_paper_id, summary)
     values ($1, $2, 'abandoned', 'abandoned-disposable.docx', 20, $3, $4, $5, '{}'::jsonb)`,
    [abandonedBatch, EDITOR, "a".repeat(64), abandonedPath, disposablePaper],
  );
  const abandonedDraft = id(504);
  await db.query(
    `insert into public.questions (id, subject_id, question_type, question_text, explanation, status)
     values ($1, $2, 'objective', 'Unused abandoned draft', 'Draft.', 'draft')`,
    [abandonedDraft, SUBJECT],
  );
  await db.query("begin");
  await db.query(`select set_config('eps.import_item_internal', '1', true)`);
  await db.query(
    `insert into public.import_batch_items (id, batch_id, sequence, source_number, extracted, working, answer_confirmed, review_state, saved_question_id)
     values ($1, $2, 1, 1, '{}'::jsonb, $3::jsonb, true, 'saved', $4),
            ($5, $2, 2, 2, '{}'::jsonb, $3::jsonb, true, 'saved', $6)`,
    [id(292), abandonedBatch, JSON.stringify(working("Unused abandoned draft", "Draft.")), abandonedDraft, id(293), keptQuestion],
  );
  await db.query("commit");
  const samplePath = path.join(__dirname, "sample.docx");
  const { sampleDocxBytes } = await import("./sample-docx.mjs");
  fs.writeFileSync(samplePath, sampleDocxBytes());
  fs.mkdirSync(path.join(__dirname, "storage", abandonedBatch), { recursive: true });
  fs.writeFileSync(path.join(__dirname, "storage", abandonedPath), Buffer.from("abandoned-import"));

  console.log(`HARNESS_READY ${url}`);
  console.log(`DISPOSABLE_PAPER ${disposablePaper}`);
  const nextBin = path.join(root, "node_modules", "next", "dist", "bin", "next");
  const child = spawn(process.execPath, [nextBin, "dev", "-p", "3010"], {
    cwd: root,
    env: { ...process.env, EPS_IMPORT_HARNESS_URL: url, EPS_IMPORT_HARNESS_TRACE: "1" },
    stdio: "inherit",
  });
  const stop = async () => {
    child.kill();
    await db.end();
    await postgres.stop();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  child.on("exit", async () => {
    await db.end();
    await postgres.stop();
  });
}

main().catch(async (error) => {
  console.error(error);
  process.exit(1);
});
