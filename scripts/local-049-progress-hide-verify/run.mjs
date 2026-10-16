/**
 * Isolated proof that hiding a Progress attempt is a display preference only.
 * Replays local migrations on disposable Postgres. No remote database.
 *
 *   node scripts/local-049-progress-hide-verify/run.mjs
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..", "..");
const migrations = path.join(root, "supabase", "migrations");
const deps = path.join(root, "scripts", "local-016-ticket-reads-verify");
const dataDir = path.join(__dirname, ".pgdata");
const port = 55469;
const pg = createRequire(path.join(deps, "package.json"))("pg");

const STUDENT = "49000000-0000-4000-8000-000000000001";
const OTHER = "49000000-0000-4000-8000-000000000002";
const MATHS = "22222222-2222-4222-8222-222222222222";

const results = [];
function check(name, condition, detail = "") {
  results.push(Boolean(condition));
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${!condition && detail ? ` — ${detail}` : ""}`);
}

async function as(db, userId, sql, params = []) {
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
    return { ok: false, code: error.code, error: error.message };
  }
}

async function rpc(db, userId, fn, args = [], casts = []) {
  const placeholders = args.map((_, index) => `$${index + 1}${casts[index] ? `::${casts[index]}` : ""}`).join(", ");
  const out = await as(db, userId, `select public.${fn}(${placeholders}) as value`, args);
  return out.ok ? { ok: true, data: out.rows[0].value } : out;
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
    try {
      await db.query(fs.readFileSync(path.join(migrations, file), "utf8"));
    } catch (error) {
      throw new Error(`${file}: ${error.message}`);
    }
  }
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
  await admin.query("create database eps_049 with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'");
  await admin.end();
  const db = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_049" });
  await db.connect();

  try {
    await replay(db);
    for (const [id, email, name] of [
      [STUDENT, "student049@test", "Ama Mensah"],
      [OTHER, "other049@test", "Kofi Other"],
    ]) {
      await db.query("insert into auth.users (id, email) values ($1, $2)", [id, email]);
      await db.query("update public.profiles set full_name = $2, role = 'student', is_active = true, country_code = 'GH' where id = $1", [id, name]);
    }

    const ids = [];
    for (let i = 0; i < 6; i++) {
      const id = randomUUID();
      ids.push(id);
      await db.query(
        `insert into public.exam_attempts (
           id, student_id, subject_id, mode, learning_mode, status, submitted_at, practice_setup
         ) values (
           $1, $2, $3, 'practice', 'learn', 'submitted', clock_timestamp() - ($4::int * interval '1 minute'),
           jsonb_build_object('questionType', 'objective', 'untimed', true)
         )`,
        [id, STUDENT, MATHS, String(i)],
      );
    }

    const priv = await as(
      db,
      STUDENT,
      `select
         has_table_privilege('authenticated', 'public.student_progress_hidden_attempts', 'SELECT') as can_select,
         has_table_privilege('authenticated', 'public.student_progress_hidden_attempts', 'INSERT') as can_insert,
         has_table_privilege('authenticated', 'public.student_progress_hidden_attempts', 'UPDATE') as can_update,
         has_table_privilege('authenticated', 'public.student_progress_hidden_attempts', 'DELETE') as can_delete`,
    );
    const p = priv.rows?.[0];
    check("authenticated can only select hidden-attempt rows", priv.ok && p.can_select && !p.can_insert && !p.can_update && !p.can_delete, JSON.stringify(p));

    const before = await rpc(db, STUDENT, "student_progress_summary");
    const visible = await rpc(db, STUDENT, "student_progress_history", ["all", null, 5, 0, false], ["text", "uuid", "integer", "integer", "boolean"]);
    check("history page size is five", visible.ok && visible.data.limit === 5 && visible.data.items.length === 5 && visible.data.total === 6, JSON.stringify(visible.data?.total));

    const target = ids[0];
    const denied = await rpc(db, OTHER, "student_set_progress_history_hidden", [target, true], ["uuid", "boolean"]);
    check("another student cannot hide this attempt", !denied.ok && String(denied.error).includes("PROGRESS_FORBIDDEN"), denied.error);

    const hidden = await rpc(db, STUDENT, "student_set_progress_history_hidden", [target, true], ["uuid", "boolean"]);
    check("owner can hide an attempt", hidden.ok && hidden.data.hidden === true, hidden.error);

    const stillThere = (await db.query("select status from public.exam_attempts where id = $1", [target])).rows[0];
    check("hiding does not delete the attempt", stillThere?.status === "submitted");

    const afterVisible = await rpc(db, STUDENT, "student_progress_history", ["all", null, 5, 0, false], ["text", "uuid", "integer", "integer", "boolean"]);
    check(
      "hidden attempt leaves the visible page and the total",
      afterVisible.ok && afterVisible.data.total === 5 && !afterVisible.data.items.some((item) => item.id === target),
      JSON.stringify(afterVisible.data?.total),
    );
    const hiddenList = await rpc(db, STUDENT, "student_progress_history", ["all", null, 5, 0, true], ["text", "uuid", "integer", "integer", "boolean"]);
    check("hidden view lists that attempt", hiddenList.ok && hiddenList.data.total === 1 && hiddenList.data.items[0]?.id === target);

    const after = await rpc(db, STUDENT, "student_progress_summary");
    check("progress summary is unchanged by hiding", before.ok && after.ok && JSON.stringify(before.data) === JSON.stringify(after.data));

    const restored = await rpc(db, STUDENT, "student_set_progress_history_hidden", [target, false], ["uuid", "boolean"]);
    const back = await rpc(db, STUDENT, "student_progress_history", ["all", null, 5, 0, false], ["text", "uuid", "integer", "integer", "boolean"]);
    check("restore returns the attempt to visible history", restored.ok && back.ok && back.data.total === 6, restored.error);

    const direct = await as(
      db,
      STUDENT,
      "insert into public.student_progress_hidden_attempts (student_id, attempt_id) values ($1, $2)",
      [STUDENT, target],
    );
    check("authenticated cannot insert a hide row directly", !direct.ok, direct.error);

    const passed = results.filter(Boolean).length;
    console.log(`\n${passed}/${results.length} checks passed (isolated Postgres fixtures)`);
    if (passed !== results.length) process.exitCode = 1;
  } finally {
    await db.end().catch(() => {});
    await postgres.stop().catch(() => {});
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
