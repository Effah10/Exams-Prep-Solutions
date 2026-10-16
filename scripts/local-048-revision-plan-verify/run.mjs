/**
 * Isolated database proof for the first revision-plan slice (migration 048).
 * Replays every local migration on disposable Postgres. No remote database, no AI calls.
 *
 *   node scripts/local-048-revision-plan-verify/run.mjs
 *
 * These checks are database integration against synthetic fixtures, not a live browser journey.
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
const port = 55468;
const pg = createRequire(path.join(deps, "package.json"))("pg");

const STUDENT = "48000000-0000-4000-8000-000000000001";
const OTHER = "48000000-0000-4000-8000-000000000002";
const MATHS = "22222222-2222-4222-8222-222222222222";
const ENGLISH = "11111111-1111-4111-8111-111111111111";
const PLAN = "55555555-5555-4555-8555-555555555555";
const TOPIC_WEAK = "48000000-0000-4000-8000-000000000020";
const TOPIC_OK = "48000000-0000-4000-8000-000000000021";
const EVIDENCE_Q = "48000000-0000-4000-8000-000000000030";

const results = [];
function check(name, condition, detail = "") {
  results.push(Boolean(condition));
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${!condition && detail ? ` — ${detail}` : ""}`);
}

function dbConfig(database = "eps_048") {
  return { host: "127.0.0.1", port, user: "postgres", password: "postgres", database };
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
    return { ok: false, code: error.code, error: error.message, detail: error.detail };
  }
}

async function rpc(db, userId, fn, args = [], casts = []) {
  const placeholders = args.map((_, index) => `$${index + 1}${casts[index] ? `::${casts[index]}` : ""}`).join(", ");
  return as(db, userId, `select public.${fn}(${placeholders}) as value`, args).then((out) =>
    out.ok ? { ok: true, data: out.rows[0].value } : out,
  );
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

async function seedQuestion(db, id, subjectId, topicId, text) {
  await db.query(
    `insert into public.questions (id, subject_id, topic_id, question_type, status, question_text, version)
     values ($1, $2, $3, 'objective', 'published', $4, 1)`,
    [id, subjectId, topicId, text],
  );
  await db.query(
    `insert into public.question_options (question_id, option_label, option_text, is_correct, display_order)
     values ($1, 'A', 'Correct', true, 0), ($1, 'B', 'Wrong', false, 1)`,
    [id],
  );
}

async function seedScoredTopic(db, studentId, subjectId, topicId, topicName, correct, scored) {
  for (let i = 0; i < scored; i++) {
    const attemptId = randomUUID();
    const aqId = randomUUID();
    const optionId = randomUUID();
    await db.query(
      `insert into public.exam_attempts (
         id, student_id, subject_id, mode, learning_mode, status, submitted_at, practice_setup
       ) values (
         $1, $2, $3, 'practice', 'learn', 'submitted', clock_timestamp(),
         jsonb_build_object('questionType', 'objective', 'topicId', $4::text, 'untimed', true)
       )`,
      [attemptId, studentId, subjectId, topicId],
    );
    await db.query(
      `insert into public.attempt_questions (
         id, attempt_id, question_id, display_order, question_snapshot, maximum_marks
       ) values ($1, $2, $3, 1, $4::jsonb, 1)`,
      [
        aqId,
        attemptId,
        EVIDENCE_Q,
        JSON.stringify({
          questionId: EVIDENCE_Q,
          version: 1,
          questionType: "objective",
          questionText: "Evidence Q?",
          topicId,
          topicName,
          options: [{ id: optionId, label: "A", text: "One", displayOrder: 0 }],
        }),
      ],
    );
    await db.query(
      `insert into public.attempt_answers (
         attempt_question_id, student_id, selection_snapshot, is_correct, checked_at, selection_revision
       ) values ($1, $2, $3::jsonb, $4, clock_timestamp(), 1)`,
      [aqId, studentId, JSON.stringify({ optionId, label: "A", text: "One" }), i < correct],
    );
  }
}

async function main() {
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  const entry = path.join(deps, "node_modules", "embedded-postgres", "dist", "index.js");
  if (!fs.existsSync(entry)) {
    throw new Error("embedded-postgres missing. Run npm install in scripts/local-016-ticket-reads-verify");
  }
  const mod = await import(pathToFileURL(entry).href);
  const EmbeddedPostgres = mod.default ?? mod;
  const postgres = new EmbeddedPostgres({ databaseDir: dataDir, user: "postgres", password: "postgres", port, persistent: false });
  await postgres.initialise();
  await postgres.start();
  const admin = new pg.Client(dbConfig("postgres"));
  await admin.connect();
  await admin.query("create database eps_048 with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'");
  await admin.end();
  const db = new pg.Client(dbConfig());
  await db.connect();
  const peer = new pg.Client(dbConfig());
  await peer.connect();

  try {
    await replay(db);
    for (const [id, email, name] of [
      [STUDENT, "student048@test", "Ama Mensah"],
      [OTHER, "other048@test", "Kofi Other"],
    ]) {
      await db.query("insert into auth.users (id, email) values ($1, $2)", [id, email]);
      await db.query(
        "update public.profiles set full_name = $2, role = 'student', is_active = true, country_code = 'GH' where id = $1",
        [id, name],
      );
    }

    await db.query(
      `insert into public.topics (id, subject_id, name, slug, is_active)
       values ($1, $3, 'Algebra', 'algebra-048', true), ($2, $3, 'Geometry', 'geometry-048', true)`,
      [TOPIC_WEAK, TOPIC_OK, MATHS],
    );

    await db.query(
      `insert into public.subscriptions (student_id, plan_id, status, source, starts_at, expires_at)
       values ($1, $2, 'trial', 'trial', clock_timestamp() - interval '1 day', clock_timestamp() + interval '30 days')`,
      [STUDENT, PLAN],
    );

    await seedQuestion(db, EVIDENCE_Q, MATHS, TOPIC_WEAK, "Evidence placeholder");
    for (let i = 0; i < 12; i++) {
      await seedQuestion(db, randomUUID(), MATHS, TOPIC_WEAK, `Weak pool Q${i}`);
    }
    for (let i = 0; i < 8; i++) {
      await seedQuestion(db, randomUUID(), MATHS, null, `General maths Q${i}`);
    }
    for (let i = 0; i < 6; i++) {
      await seedQuestion(db, randomUUID(), ENGLISH, null, `General english Q${i}`);
    }

    // Privileges / RLS: authenticated may SELECT own rows only; no writes.
    const priv = await as(
      db,
      STUDENT,
      `select
         has_table_privilege('authenticated', 'public.student_revision_plans', 'SELECT') as plans_select,
         has_table_privilege('authenticated', 'public.student_revision_plans', 'INSERT') as plans_insert,
         has_table_privilege('authenticated', 'public.student_revision_plans', 'UPDATE') as plans_update,
         has_table_privilege('authenticated', 'public.student_revision_plans', 'DELETE') as plans_delete,
         has_table_privilege('authenticated', 'public.student_revision_plan_activities', 'SELECT') as acts_select,
         has_table_privilege('authenticated', 'public.student_revision_plan_activities', 'INSERT') as acts_insert,
         has_table_privilege('authenticated', 'public.student_revision_plan_activities', 'UPDATE') as acts_update,
         has_table_privilege('authenticated', 'public.student_revision_plan_activities', 'DELETE') as acts_delete`,
    );
    const p = priv.rows?.[0];
    check(
      "authenticated has SELECT-only on revision plan tables",
      priv.ok &&
        p.plans_select &&
        p.acts_select &&
        !p.plans_insert &&
        !p.plans_update &&
        !p.plans_delete &&
        !p.acts_insert &&
        !p.acts_update &&
        !p.acts_delete,
      JSON.stringify(p),
    );

    // New student / insufficient evidence → general practice only.
    let plan = await rpc(db, STUDENT, "student_revision_plan");
    check("new student can open a plan", plan.ok, plan.error);
    check(
      "insufficient evidence does not invent weak topics",
      plan.ok && (plan.data.activities ?? []).every((a) => a.kind === "general_subject"),
      JSON.stringify(plan.data?.activities),
    );
    check(
      "general activities omit topic ids",
      plan.ok && (plan.data.activities ?? []).every((a) => a.topicId == null),
    );
    check(
      "plan payload never exposes answer keys",
      plan.ok && !JSON.stringify(plan.data).toLowerCase().includes("correctoption"),
    );
    check("entitlement flag is true with an active trial", plan.ok && plan.data.entitled === true);

    const firstPlanId = plan.data.planId;
    const again = await rpc(db, STUDENT, "student_revision_plan");
    check("repeated get does not create another plan", again.ok && again.data.planId === firstPlanId);

    const directInsert = await as(
      db,
      STUDENT,
      `insert into public.student_revision_plan_activities (
         plan_id, student_id, position, kind, subject_id, recommended_count, status
       ) values ($1, $2, 1, 'general_subject', $3, 5, 'ready')`,
      [firstPlanId, STUDENT, MATHS],
    );
    check("authenticated cannot INSERT activities directly", !directInsert.ok, directInsert.error);

    // Genuine weak topic evidence.
    await seedScoredTopic(db, STUDENT, MATHS, TOPIC_WEAK, "Algebra", 4, 10);
    await seedScoredTopic(db, STUDENT, MATHS, TOPIC_OK, "Geometry", 8, 10);

    const refreshed = await rpc(db, STUDENT, "student_revision_plan_refresh");
    check("refresh after weak evidence succeeds", refreshed.ok, refreshed.error);
    const weak = (refreshed.data?.activities ?? []).find((a) => a.kind === "weak_topic" && a.topicId === TOPIC_WEAK);
    check(
      "weak topic is recommended with factual counts",
      Boolean(weak) && weak.evidenceCorrect === 4 && weak.evidenceScored === 10 && Number(weak.evidenceAccuracy) === 40,
      JSON.stringify(weak),
    );
    check(
      "strong topic is not labelled weak",
      !(refreshed.data?.activities ?? []).some((a) => a.topicId === TOPIC_OK),
    );
    check(
      "recommended count fits the pool",
      Boolean(weak) && weak.recommendedCount === 10 && weak.availableCount >= 10,
      JSON.stringify(weak),
    );

    // Mismatched client_request_id: unrelated completed attempt must not complete the activity.
    const foreignRequest = randomUUID();
    const foreignAttempt = randomUUID();
    await db.query(
      `insert into public.exam_attempts (
         id, student_id, subject_id, mode, learning_mode, status, submitted_at, client_request_id, practice_setup
       ) values (
         $1, $2, $3, 'practice', 'learn', 'submitted', clock_timestamp(), $4,
         jsonb_build_object('questionType', 'objective', 'untimed', true, 'topicId', null)
       )`,
      [foreignAttempt, STUDENT, ENGLISH, foreignRequest],
    );
    const mismatched = await rpc(db, STUDENT, "student_revision_plan_start", [weak.id, foreignRequest], ["uuid", "uuid"]);
    check(
      "mismatched request id is rejected",
      !mismatched.ok && String(mismatched.error).includes("REVISION_REQUEST_MISMATCH"),
      mismatched.error,
    );
    const weakRow = (
      await db.query("select status, attempt_id from public.student_revision_plan_activities where id = $1", [weak.id])
    ).rows[0];
    check(
      "unrelated completed attempt never completes the activity",
      weakRow?.status === "ready" && weakRow?.attempt_id == null,
      JSON.stringify(weakRow),
    );

    // Start / resume / cross-student.
    const activityId = weak.id;
    const requestId = randomUUID();
    const started = await rpc(db, STUDENT, "student_revision_plan_start", [activityId, requestId], ["uuid", "uuid"]);
    check("start creates a Learn attempt", started.ok && started.data.action === "started" && started.data.attemptId, started.error);
    const attemptId = started.data?.attemptId;
    const attempt = (
      await db.query("select mode, learning_mode, status, subject_id from public.exam_attempts where id = $1", [attemptId])
    ).rows[0];
    check(
      "linked attempt is Learn practice",
      attempt?.mode === "practice" && attempt?.learning_mode === "learn" && attempt?.status === "in_progress",
    );

    const duplicate = await rpc(db, STUDENT, "student_revision_plan_start", [activityId, requestId], ["uuid", "uuid"]);
    check(
      "repeated start with the same request resumes the same attempt",
      duplicate.ok && duplicate.data.attemptId === attemptId && duplicate.data.action === "resume",
      duplicate.error ?? JSON.stringify(duplicate.data),
    );

    const otherRequest = await rpc(db, STUDENT, "student_revision_plan_start", [activityId, randomUUID()], ["uuid", "uuid"]);
    check(
      "different request id against an open linked attempt is rejected",
      !otherRequest.ok && String(otherRequest.error).includes("REVISION_REQUEST_MISMATCH"),
      otherRequest.error,
    );

    const otherStart = await rpc(db, OTHER, "student_revision_plan_start", [activityId, randomUUID()], ["uuid", "uuid"]);
    check(
      "another student cannot start this activity",
      !otherStart.ok && (otherStart.code === "42501" || String(otherStart.error).includes("REVISION_FORBIDDEN")),
      otherStart.error,
    );

    // Concurrent start versus refresh: hold the plan row as owner (authenticated has SELECT only),
    // so a peer start that locks plan-first must hit the bounded lock_timeout as REVISION_BUSY.
    await peer.query("begin");
    await peer.query("select set_config('lock_timeout', '3s', true)");
    await peer.query("select 1 from public.student_revision_plans where id = $1 for update", [firstPlanId]);
    const busy = await rpc(db, STUDENT, "student_revision_plan_start", [activityId, requestId], ["uuid", "uuid"]);
    check(
      "concurrent start versus held plan lock returns REVISION_BUSY",
      !busy.ok && String(busy.error).includes("REVISION_BUSY"),
      busy.error,
    );
    await peer.query("rollback");

    const midRefresh = await rpc(db, STUDENT, "student_revision_plan_refresh");
    const stillOpen = (midRefresh.data?.activities ?? []).find((a) => a.id === activityId);
    check(
      "refresh preserves an in-progress activity",
      stillOpen?.status === "in_progress" && stillOpen.attemptId === attemptId,
      JSON.stringify(stillOpen),
    );

    // Expired entitlement blocks resume of an open linked attempt.
    await db.query("update public.subscriptions set expires_at = clock_timestamp() - interval '1 day' where student_id = $1", [STUDENT]);
    const expiredResume = await rpc(db, STUDENT, "student_revision_plan_start", [activityId, requestId], ["uuid", "uuid"]);
    check(
      "expired access cannot resume an open activity",
      !expiredResume.ok && String(expiredResume.error).includes("REVISION_NOT_ENTITLED"),
      expiredResume.error,
    );
    await db.query("update public.subscriptions set expires_at = clock_timestamp() + interval '30 days' where student_id = $1", [STUDENT]);

    const beforeSubmit = await rpc(db, STUDENT, "student_revision_plan");
    check(
      "starting alone does not complete the activity",
      (beforeSubmit.data?.activities ?? []).some((a) => a.id === activityId && a.status === "in_progress"),
    );

    await db.query(
      `update public.exam_attempts
       set status = 'submitted', submitted_at = clock_timestamp(), updated_at = clock_timestamp()
       where id = $1`,
      [attemptId],
    );
    const afterSubmit = await rpc(db, STUDENT, "student_revision_plan");
    check(
      "submitted attempt marks the activity complete",
      (afterSubmit.data?.completed ?? []).some((a) => a.id === activityId),
      JSON.stringify(afterSubmit.data?.completed),
    );
    check("completed activities are preserved on the plan", (afterSubmit.data?.completed ?? []).length >= 1);

    // Ordinary reload must not endlessly re-open the completed weak topic.
    check(
      "ordinary reload does not re-recommend a completed weak topic",
      !(afterSubmit.data?.activities ?? []).some((a) => a.topicId === TOPIC_WEAK && a.status === "ready"),
      JSON.stringify(afterSubmit.data?.activities),
    );

    // Explicit refresh may recommend the still-weak topic again.
    const reRecommend = await rpc(db, STUDENT, "student_revision_plan_refresh");
    const againWeak = (reRecommend.data?.activities ?? []).find(
      (a) => a.kind === "weak_topic" && a.topicId === TOPIC_WEAK && a.status === "ready" && a.id !== activityId,
    );
    check(
      "explicit refresh can recommend a still-weak topic again",
      Boolean(againWeak),
      JSON.stringify(reRecommend.data?.activities),
    );
    check(
      "completed history remains after re-recommendation",
      (reRecommend.data?.completed ?? []).some((a) => a.id === activityId),
    );

    // Durable unavailable status (UPDATE must commit; do not RAISE after UPDATE).
    await db.query("update public.topics set is_active = false where id = $1", [TOPIC_WEAK]);
    const unavailableStart = await rpc(db, STUDENT, "student_revision_plan_start", [againWeak.id, randomUUID()], ["uuid", "uuid"]);
    check(
      "unavailable start returns a structured unavailable payload",
      unavailableStart.ok &&
        unavailableStart.data?.status === "unavailable" &&
        unavailableStart.data?.code === "content_unavailable" &&
        (unavailableStart.data?.plan?.activities ?? []).some((a) => a.id === againWeak.id && a.status === "unavailable"),
      JSON.stringify(unavailableStart.data ?? unavailableStart.error),
    );
    const unavailableRow = (
      await db.query("select status from public.student_revision_plan_activities where id = $1", [againWeak.id])
    ).rows[0];
    check("unavailable status persists after the start call", unavailableRow?.status === "unavailable", JSON.stringify(unavailableRow));

    // Expired entitlement blocks a fresh start on a ready general activity.
    await db.query("update public.topics set is_active = true where id = $1", [TOPIC_WEAK]);
    const refillReady = await rpc(db, STUDENT, "student_revision_plan_refresh");
    const ready = (refillReady.data?.activities ?? []).find((a) => a.status === "ready");
    await db.query("update public.subscriptions set expires_at = clock_timestamp() - interval '1 day' where student_id = $1", [STUDENT]);
    if (ready) {
      const denied = await rpc(db, STUDENT, "student_revision_plan_start", [ready.id, randomUUID()], ["uuid", "uuid"]);
      check(
        "expired access cannot start a new activity",
        !denied.ok && String(denied.error).includes("REVISION_NOT_ENTITLED"),
        denied.error,
      );
    } else {
      check("expired access cannot start a new activity", false, "no ready activity to probe");
    }
    await db.query("update public.subscriptions set expires_at = clock_timestamp() + interval '30 days' where student_id = $1", [STUDENT]);

    await db.query("update public.topics set is_active = false where id = $1", [TOPIC_WEAK]);
    const refill = await rpc(db, STUDENT, "student_revision_plan_refresh");
    check(
      "inactive topic is not newly recommended",
      refill.ok && !(refill.data?.activities ?? []).some((a) => a.topicId === TOPIC_WEAK && a.status === "ready"),
      JSON.stringify(refill.data?.activities),
    );

    const passed = results.filter(Boolean).length;
    console.log(`\n${passed}/${results.length} checks passed (isolated Postgres fixtures)`);
    if (passed !== results.length) process.exitCode = 1;
  } finally {
    await peer.end().catch(() => {});
    await db.end().catch(() => {});
    await postgres.stop().catch(() => {});
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
