/**
 * Isolated local verification for migration 011.
 * Starts embedded Postgres (no Docker / no live project), applies migrations,
 * seeds fixtures, runs RPC + RLS checks, prints PASS/FAIL.
 *
 * Usage (from repo root):
 *   node scripts/local-011-verify/run.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const migrationsDir = path.join(repoRoot, "supabase", "migrations");
const dataDir = path.join(__dirname, ".pgdata");
const port = 55432;

const STUDENT_A = "a1111111-1111-4111-8111-111111111111";
const STUDENT_B = "b2222222-2222-4222-8222-222222222222";
const SUBJECT = "11111111-1111-4111-8111-111111111111";

const results = [];

function assert(name, cond, detail = "") {
  if (cond) {
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } else {
    results.push({ name, ok: false, detail });
    console.error(`FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function execSql(client, sql, label) {
  try {
    await client.query(sql);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`${label}: ${msg}`);
  }
}

async function readSql(rel) {
  return fs.readFileSync(path.join(__dirname, rel), "utf8");
}

function listMigrations() {
  return fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
}

async function asStudent(client, studentId, fn) {
  await client.query("begin");
  try {
    await client.query(`select set_config('request.jwt.claim.sub', $1, true)`, [studentId]);
    await client.query(`select set_config('request.jwt.claim.role', 'authenticated', true)`);
    await client.query(`set local role authenticated`);
    const out = await fn();
    await client.query("commit");
    return out;
  } catch (e) {
    await client.query("rollback");
    throw e;
  }
}

async function main() {
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });

  const postgres = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: "postgres",
    password: "postgres",
    port,
    persistent: false,
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
  });

  console.log("Starting embedded Postgres on port", port);
  await postgres.initialise();
  await postgres.start();

  // Ensure UTF8 DB (Windows default cluster locale can be WIN1252).
  const admin = new pg.Client({
    host: "127.0.0.1",
    port,
    user: "postgres",
    password: "postgres",
    database: "postgres",
  });
  await admin.connect();
  await admin.query(`
    select pg_terminate_backend(pid)
    from pg_stat_activity
    where datname = 'eps_011_verify' and pid <> pg_backend_pid()
  `).catch(() => {});
  await admin.query(`drop database if exists eps_011_verify`);
  await admin.query(`
    create database eps_011_verify
      with encoding 'UTF8'
      template template0
      lc_collate 'C'
      lc_ctype 'C'
  `);
  await admin.end();

  const client = new pg.Client({
    host: "127.0.0.1",
    port,
    user: "postgres",
    password: "postgres",
    database: "eps_011_verify",
  });
  await client.connect();
  await client.query(`set client_encoding to 'UTF8'`);

  try {
    console.log("Applying auth stub…");
    await execSql(client, await readSql("auth_stub.sql"), "auth_stub");

    for (const file of listMigrations()) {
      console.log("Migration", file);
      const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
      await execSql(client, sql, file);
    }

    const seedSql = fs.readFileSync(path.join(repoRoot, "supabase", "seed.sql"), "utf8");
    console.log("Applying supabase/seed.sql…");
    await execSql(client, seedSql, "seed.sql");

    console.log("Applying isolated practice seed…");
    await execSql(client, await readSql("seed_isolated.sql"), "seed_isolated");

    // ------------------------------------------------------------------
    // 1) Start practice
    // ------------------------------------------------------------------
    const req1 = "f6666666-6666-4666-8666-666666666661";
    let startPayload;
    await asStudent(client, STUDENT_A, async () => {
      const { rows } = await client.query(
        `select public.student_start_objective_practice($1::uuid, null, 2, $2::uuid) as payload`,
        [SUBJECT, req1],
      );
      startPayload = rows[0].payload;
    });
    assert("start returns attempt", Boolean(startPayload?.attemptId));
    assert("start actualCount matches questions", startPayload?.practiceSetup?.actualCount === startPayload?.questions?.length);
    assert("start hides keys", !startPayload?.review && !startPayload?.questions?.[0]?.correctOptionId);

    const attemptId = startPayload.attemptId;
    const aq0 = startPayload.questions[0];
    const aq1 = startPayload.questions[1];
    const optA = aq0.question.options[0].id;
    const optB = aq0.question.options[1].id;

    // ------------------------------------------------------------------
    // 2) Save / clear / delayed stale save
    // ------------------------------------------------------------------
    let save1;
    await asStudent(client, STUDENT_A, async () => {
      const { rows } = await client.query(
        `select public.student_save_objective_answer($1::uuid,$2::uuid,$3::uuid,1) as payload`,
        [attemptId, aq0.attemptQuestionId, optA],
      );
      save1 = rows[0].payload;
    });
    assert("save accepted rev 1", save1?.ignoredStale === false && save1?.selection?.optionId === optA);

    // Snapshot-only: selected_option_id must be null
    const { rows: ansRows } = await client.query(
      `select selected_option_id, selection_snapshot, selection_revision, answered_at
       from public.attempt_answers where attempt_question_id = $1`,
      [aq0.attemptQuestionId],
    );
    assert(
      "snapshot-only selected_option_id is null",
      ansRows[0]?.selected_option_id === null,
      JSON.stringify(ansRows[0]),
    );
    assert("answered_at set after save", ansRows[0]?.answered_at != null);

    let clear1;
    await asStudent(client, STUDENT_A, async () => {
      const { rows } = await client.query(
        `select public.student_clear_objective_answer($1::uuid,$2::uuid,2) as payload`,
        [attemptId, aq0.attemptQuestionId],
      );
      clear1 = rows[0].payload;
    });
    assert("clear keeps row / null selection", clear1?.selection === null && clear1?.selectionRevision === 2);

    const { rows: cleared } = await client.query(
      `select selection_snapshot, selection_revision, answered_at
       from public.attempt_answers where attempt_question_id = $1`,
      [aq0.attemptQuestionId],
    );
    assert("cleared answered_at is null", cleared[0]?.answered_at === null);
    assert("cleared revision preserved", Number(cleared[0]?.selection_revision) === 2);

    const { rows: dashCount } = await client.query(
      `select count(*)::int as n from public.attempt_answers
       where student_id = $1 and answered_at is not null`,
      [STUDENT_A],
    );
    assert("cleared rows do not inflate answered count", dashCount[0].n === 0, `count=${dashCount[0].n}`);

    let stale;
    await asStudent(client, STUDENT_A, async () => {
      const { rows } = await client.query(
        `select public.student_save_objective_answer($1::uuid,$2::uuid,$3::uuid,1) as payload`,
        [attemptId, aq0.attemptQuestionId, optB],
      );
      stale = rows[0].payload;
    });
    assert(
      "delayed save after clear ignored",
      stale?.ignoredStale === true && stale?.selection === null && Number(stale?.selectionRevision) === 2,
      JSON.stringify(stale),
    );

    // ------------------------------------------------------------------
    // 3) Same revision two choices (multi-tab)
    // ------------------------------------------------------------------
    await asStudent(client, STUDENT_A, async () => {
      await client.query(
        `select public.student_save_objective_answer($1::uuid,$2::uuid,$3::uuid,3) as payload`,
        [attemptId, aq0.attemptQuestionId, optA],
      );
    });
    let tabConflict;
    await asStudent(client, STUDENT_A, async () => {
      const { rows } = await client.query(
        `select public.student_save_objective_answer($1::uuid,$2::uuid,$3::uuid,3) as payload`,
        [attemptId, aq0.attemptQuestionId, optB],
      );
      tabConflict = rows[0].payload;
    });
    assert(
      "same revision different choice ignoredStale",
      tabConflict?.ignoredStale === true && tabConflict?.selection?.optionId === optA,
      JSON.stringify(tabConflict),
    );

    // Save second question so submit has mixed answers
    const opt1 = aq1.question.options.find((o) => o.label)?.id ?? aq1.question.options[0].id;
    await asStudent(client, STUDENT_A, async () => {
      await client.query(
        `select public.student_save_objective_answer($1::uuid,$2::uuid,$3::uuid,1)`,
        [attemptId, aq1.attemptQuestionId, opt1],
      );
    });

    // ------------------------------------------------------------------
    // 4) Resume (no keys)
    // ------------------------------------------------------------------
    let resume;
    await asStudent(client, STUDENT_A, async () => {
      const { rows } = await client.query(`select public.student_get_objective_practice($1::uuid) as payload`, [
        attemptId,
      ]);
      resume = rows[0].payload;
    });
    assert("resume in_progress", resume?.status === "in_progress");
    assert("resume hides review/keys", !resume?.review);

    // ------------------------------------------------------------------
    // 5) RLS: direct writes + pre-submit keys
    // ------------------------------------------------------------------
    let rlsUpdateBlocked = false;
    try {
      await asStudent(client, STUDENT_A, async () => {
        await client.query(`update public.exam_attempts set objective_score = 999 where id = $1`, [attemptId]);
      });
    } catch {
      rlsUpdateBlocked = true;
    }
    // Even if UPDATE "succeeds" with 0 rows due to no UPDATE privilege, check privilege
    const { rows: priv } = await client.query(
      `select has_table_privilege('authenticated', 'public.exam_attempts', 'UPDATE') as can_update`,
    );
    assert("authenticated cannot UPDATE exam_attempts", priv[0].can_update === false || rlsUpdateBlocked);

    let keyRows = 0;
    await asStudent(client, STUDENT_A, async () => {
      const { rows } = await client.query(
        `select count(*)::int as n from public.attempt_answer_keys ak
         join public.attempt_questions aq on aq.id = ak.attempt_question_id
         where aq.attempt_id = $1`,
        [attemptId],
      );
      keyRows = rows[0].n;
    });
    assert("pre-submit keys hidden by RLS", keyRows === 0, `visible=${keyRows}`);

    // ------------------------------------------------------------------
    // 6) Cross-student
    // ------------------------------------------------------------------
    let crossBlocked = false;
    try {
      await asStudent(client, STUDENT_B, async () => {
        await client.query(`select public.student_get_objective_practice($1::uuid)`, [attemptId]);
      });
    } catch (e) {
      crossBlocked = String(e.message).includes("PRACTICE_NOT_FOUND") || String(e.message).includes("P0002");
    }
    assert("cross-student get rejected", crossBlocked, "expected PRACTICE_NOT_FOUND");

    // ------------------------------------------------------------------
    // 7) Duplicate start
    // ------------------------------------------------------------------
    let dup;
    await asStudent(client, STUDENT_A, async () => {
      const { rows } = await client.query(
        `select public.student_start_objective_practice($1::uuid, null, 2, $2::uuid) as payload`,
        [SUBJECT, req1],
      );
      dup = rows[0].payload;
    });
    assert("duplicate start returns same attempt", dup?.attemptId === attemptId);

    // ------------------------------------------------------------------
    // 8) Submit + refreshed results
    // ------------------------------------------------------------------
    let submitA;
    let submitB;
    await asStudent(client, STUDENT_A, async () => {
      const { rows } = await client.query(`select public.student_submit_objective_practice($1::uuid) as payload`, [
        attemptId,
      ]);
      submitA = rows[0].payload;
    });
    await asStudent(client, STUDENT_A, async () => {
      const { rows } = await client.query(`select public.student_submit_objective_practice($1::uuid) as payload`, [
        attemptId,
      ]);
      submitB = rows[0].payload;
    });
    assert("submit marks attempt", submitA?.status === "submitted");
    assert(
      "duplicate submit stable scores",
      submitA?.objectiveScore === submitB?.objectiveScore &&
        submitA?.percentage === submitB?.percentage &&
        JSON.stringify(submitA?.counts) === JSON.stringify(submitB?.counts),
      `${JSON.stringify(submitA?.counts)} vs ${JSON.stringify(submitB?.counts)}`,
    );
    assert("results expose review after submit", Array.isArray(submitA?.review) && submitA.review.length === 2);

    // ------------------------------------------------------------------
    // 9) Incompatible attempt type
    // ------------------------------------------------------------------
    const { rows: mockIns } = await client.query(
      `insert into public.exam_attempts (student_id, exam_id, subject_id, mode, status, practice_setup)
       values ($1, null, $2, 'mock', 'in_progress', null)
       returning id`,
      [STUDENT_A, SUBJECT],
    );
    let incompatible = false;
    try {
      await asStudent(client, STUDENT_A, async () => {
        await client.query(`select public.student_get_objective_practice($1::uuid)`, [mockIns[0].id]);
      });
    } catch (e) {
      incompatible = String(e.message).includes("PRACTICE_INCOMPATIBLE_ATTEMPT");
    }
    assert("mock attempt rejected", incompatible);

    // ------------------------------------------------------------------
    // 10) Missing key → submit rejected, not finalised
    // ------------------------------------------------------------------
    const req2 = "f6666666-6666-4666-8666-666666666662";
    let attempt2;
    await asStudent(client, STUDENT_A, async () => {
      const { rows } = await client.query(
        `select public.student_start_objective_practice($1::uuid, null, 2, $2::uuid) as payload`,
        [SUBJECT, req2],
      );
      attempt2 = rows[0].payload.attemptId;
    });
    await client.query(
      `delete from public.attempt_answer_keys ak
       using public.attempt_questions aq
       where ak.attempt_question_id = aq.id and aq.attempt_id = $1`,
      [attempt2],
    );
    let missingKeyBlocked = false;
    try {
      await asStudent(client, STUDENT_A, async () => {
        await client.query(`select public.student_submit_objective_practice($1::uuid)`, [attempt2]);
      });
    } catch (e) {
      missingKeyBlocked = String(e.message).includes("PRACTICE_ATTEMPT_INCONSISTENT");
    }
    const { rows: st2 } = await client.query(`select status from public.exam_attempts where id = $1`, [attempt2]);
    assert("missing keys reject submit", missingKeyBlocked);
    assert("missing keys do not finalise", st2[0].status === "in_progress", st2[0].status);

    // ------------------------------------------------------------------
    // 11) Concurrent option edit during capture (lock + consistency)
    // ------------------------------------------------------------------
    // Corrupt a live question to 2 correct options; start must exclude or fail cleanly.
    await client.query(
      `update public.question_options set is_correct = true
       where question_id = 'd4444444-4444-4444-8444-444444444443'`,
    );
    const availRows = await asStudent(client, STUDENT_A, async () => {
      const r = await client.query(
        `select public.student_objective_practice_availability($1::uuid, null) as payload`,
        [SUBJECT],
      );
      return r.rows;
    });
    assert(
      "invalid correct-count excluded from availability",
      Number(availRows[0].payload.availableCount) === 2,
      JSON.stringify(availRows[0]?.payload),
    );

    // Restore and mutate option text while holding locks is covered by FOR UPDATE in start;
    // assert start snapshot options match key ids for a fresh attempt.
    await client.query(
      `update public.question_options set is_correct = (option_label = 'B')
       where question_id = 'd4444444-4444-4444-8444-444444444443'`,
    );
    const req3 = "f6666666-6666-4666-8666-666666666663";
    let start3;
    await asStudent(client, STUDENT_A, async () => {
      const { rows } = await client.query(
        `select public.student_start_objective_practice($1::uuid, null, 3, $2::uuid) as payload`,
        [SUBJECT, req3],
      );
      start3 = rows[0].payload;
    });
    const keysOk = await client.query(
      `select aq.question_snapshot -> 'options' as options, ak.answer_key_snapshot ->> 'correctOptionId' as correct
       from public.attempt_questions aq
       join public.attempt_answer_keys ak on ak.attempt_question_id = aq.id
       where aq.attempt_id = $1`,
      [start3.attemptId],
    );
    let snapConsistent = keysOk.rows.every((row) =>
      (row.options || []).some((o) => o.id === row.correct),
    );
    assert("snapshot correctOptionId in frozen options", snapConsistent);
    assert(
      "actualCount equals captured",
      start3.practiceSetup.actualCount === start3.questions.length,
      `${start3.practiceSetup.actualCount} vs ${start3.questions.length}`,
    );
  } finally {
    await client.end().catch(() => {});
    await postgres.stop().catch(() => {});
  }

  const failed = results.filter((r) => !r.ok);
  console.log("\n=== Summary ===");
  console.log(`Passed: ${results.length - failed.length}/${results.length}`);
  if (failed.length) {
    for (const f of failed) console.error(` - ${f.name}: ${f.detail || ""}`);
    process.exitCode = 1;
  } else {
    console.log("All checks passed on isolated embedded Postgres.");
  }
}

main().catch((err) => {
  console.error("Verification aborted:", err);
  process.exitCode = 1;
});
