/**
 * Persistent isolated Postgres for the objective session save checks.
 * Replays every repository migration once into scripts/local-objective-session-verify/.pgdata and seeds one entitled
 * student, an odd-length objective Past Paper and a Mock/Learn question pool. The live Supabase project is never touched.
 * Reuses the dependencies installed for scripts/local-016-ticket-reads-verify.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(__dirname, "..", "..");
const depsDir = path.join(repoRoot, "scripts", "local-016-ticket-reads-verify");
export const pg = createRequire(path.join(depsDir, "package.json"))("pg");

export const DB_PORT = Number(process.env.EPS_OBJ_DB_PORT ?? 55491);
export const DB_NAME = "eps_objective_session";
const dataDir = path.join(__dirname, ".pgdata");
const seededMarker = path.join(dataDir, "eps-seeded.json");

export const ID = {
  student: "a5555555-5555-4555-8555-555555555555",
  editor: "e5555555-5555-4555-8555-555555555555",
  maths: "22222222-2222-4222-8222-222222222222",
  trialPlan: "55555555-5555-4555-8555-555555555555",
  topic: "75000000-0000-4000-8000-000000000001",
  paper: "e5555555-0000-4000-8000-000000000001",
};
export const STUDENT_NAME = "Ama Mensah";
export const q = (n) => `85000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const opt = (n, letter) => `95000000-0000-4000-8000-${String(n).padStart(10, "0")}${letter.charCodeAt(0).toString(16)}`;
/** Correct letter per question number. */
export const CORRECT = { 1: "B", 2: "A", 3: "C", 4: "D", 5: "A", 6: "B", 7: "C", 8: "D", 9: "A" };
/** Past Paper: five questions (odd count) with non-sequential original numbers. */
export const PAPER_QUESTIONS = [
  [1, 3],
  [2, 7],
  [3, 8],
  [4, 12],
  [5, 15],
];

export async function connect(database = DB_NAME) {
  const client = new pg.Client({ host: "127.0.0.1", port: DB_PORT, user: "postgres", password: "postgres", database });
  await client.connect();
  return client;
}

export async function asUser(client, userId, sql, params = [], role = "authenticated") {
  await client.query("begin");
  try {
    await client.query("select set_config('request.jwt.claim.sub', $1, true)", [userId ?? ""]);
    await client.query("select set_config('request.jwt.claim.role', $1, true)", [role]);
    await client.query(`set local role ${role}`);
    const { rows } = await client.query(sql, params);
    await client.query("commit");
    return { ok: true, rows };
  } catch (error) {
    await client.query("rollback").catch(() => {});
    return { ok: false, code: error.code, error: error.message, detail: error.detail ?? null, hint: error.hint ?? null };
  }
}

export async function rpc(client, userId, fn, args) {
  const placeholders = args.map((_, index) => `$${index + 1}`).join(", ");
  const out = await asUser(client, userId, `select public.${fn}(${placeholders}) as r`, args);
  return out.ok ? { ok: true, data: out.rows[0].r } : out;
}

async function replayMigrations(client) {
  await client.query(fs.readFileSync(path.join(repoRoot, "scripts", "local-011-verify", "auth_stub.sql"), "utf8"));
  await client.query(`
    alter table auth.users add column if not exists raw_app_meta_data jsonb not null default '{}'::jsonb;
    alter table auth.users add column if not exists last_sign_in_at timestamptz;
    alter table auth.users add column if not exists email_confirmed_at timestamptz;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  `);
  const migrationsDir = path.join(repoRoot, "supabase", "migrations");
  const storageStub = path.join(repoRoot, "scripts", "local-013-grants-verify", "storage_stub.sql");
  for (const file of fs.readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort()) {
    if (file.includes("_013_")) await client.query(fs.readFileSync(storageStub, "utf8"));
    try {
      await client.query(fs.readFileSync(path.join(migrationsDir, file), "utf8"));
    } catch (error) {
      throw new Error(`${file}: ${error.message}`);
    }
  }
}

async function seed(db) {
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values
      ('${ID.student}', 'ama@example.test', '{"full_name":"${STUDENT_NAME}"}'),
      ('${ID.editor}', 'editor@example.test', '{}')`);
  await db.query(`update public.profiles set role = 'student', is_active = true, country_code = 'GH', full_name = $2 where id = $1`, [ID.student, STUDENT_NAME]);
  await db.query(`update public.profiles set role = 'admin', is_active = true where id = $1`, [ID.editor]);
  await db.query(
    `insert into public.subscriptions (student_id, plan_id, status, source, starts_at, expires_at)
     values ($1, $2, 'trial', 'trial', now() - interval '1 day', now() + interval '365 days')`,
    [ID.student, ID.trialPlan],
  );
  await db.query(`insert into public.topics (id, subject_id, name, slug, is_active) values ($1, $2, 'Number (session verify)', 'number-session-verify', true)`, [ID.topic, ID.maths]);

  await db.query("begin");
  await db.query("select set_config('request.jwt.claim.role', 'service_role', true)");
  await db.query("set local role service_role");
  await db.query("select public.admin_bootstrap_membership($1, 'super_admin')", [ID.editor]);
  await db.query("commit");

  for (let n = 1; n <= 9; n += 1) {
    const longText =
      n === 2
        ? ` ${"A long passage that the student must read carefully before answering, repeated so the card needs natural scrolling. ".repeat(8)}`
        : "";
    await db.query(
      `insert into public.questions (id, subject_id, topic_id, question_type, question_text, explanation, status, version)
       values ($1, $2, $3, 'objective', $4, $5, 'published', 1)`,
      [q(n), ID.maths, ID.topic, `SESSION-Q${n}: what is ${n} + ${n}?${longText}`, `EXPLAIN-SESSION-Q${n}`],
    );
    for (const [index, letter] of ["A", "B", "C", "D"].entries()) {
      await db.query(
        `insert into public.question_options (id, question_id, option_label, option_text, is_correct, display_order) values ($1, $2, $3, $4, $5, $6)`,
        [opt(n, letter), q(n), letter, `Option ${letter} for Q${n}`, CORRECT[n] === letter, index],
      );
    }
  }

  await db.query(
    `insert into public.exam_papers (id, subject_id, title, exam_body, examination, year, paper_number,
       paper_type, expected_question_count, duration_minutes, status, created_by, updated_by)
     values ($1, $2, 'Session verification paper', 'WAEC', 'WASSCE', 2024, '1', 'objective', $3, 60, 'draft', $4, $4)`,
    [ID.paper, ID.maths, PAPER_QUESTIONS.length, ID.editor],
  );
  for (const [index, [n, sourceNumber]] of PAPER_QUESTIONS.entries()) {
    await db.query(`insert into public.exam_paper_questions (paper_id, question_id, display_order, source_number) values ($1, $2, $3, $4)`, [
      ID.paper,
      q(n),
      index + 1,
      sourceNumber,
    ]);
  }
  const published = await rpc(db, ID.editor, "admin_publish_exam_paper", [ID.paper, false]);
  if (!published.ok) throw new Error(`could not publish the Past Paper fixture: ${published.error}`);
}

/** Starts the persistent cluster, creating and seeding it on first use. Pass reset to rebuild from scratch. */
export async function startDatabase({ reset = false } = {}) {
  if (reset) fs.rmSync(dataDir, { recursive: true, force: true });
  const pidFile = path.join(dataDir, "postmaster.pid");
  if (fs.existsSync(pidFile)) {
    const pid = Number(fs.readFileSync(pidFile, "utf8").split(/\r?\n/)[0]);
    let alive = false;
    try {
      process.kill(pid, 0);
      alive = true;
    } catch {
      alive = false;
    }
    if (!alive) fs.rmSync(pidFile);
  }
  const fresh = !fs.existsSync(path.join(dataDir, "PG_VERSION"));
  const entry = path.join(depsDir, "node_modules", "embedded-postgres", "dist", "index.js");
  const mod = await import(pathToFileURL(entry).href);
  const EmbeddedPostgres = mod.default ?? mod;
  const postgres = new EmbeddedPostgres({ databaseDir: dataDir, user: "postgres", password: "postgres", port: DB_PORT, persistent: true });
  if (fresh) await postgres.initialise();
  await postgres.start();

  if (!fs.existsSync(seededMarker)) {
    const admin = await connect("postgres");
    await admin.query(`drop database if exists ${DB_NAME}`);
    await admin.query(`create database ${DB_NAME} with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'`);
    await admin.end();
    const db = await connect();
    const started = Date.now();
    await replayMigrations(db);
    await seed(db);
    await db.end();
    fs.writeFileSync(seededMarker, JSON.stringify({ seededAt: new Date().toISOString(), ms: Date.now() - started }));
    console.log(`Seeded ${DB_NAME} in ${Date.now() - started} ms`);
  }
  return postgres;
}
