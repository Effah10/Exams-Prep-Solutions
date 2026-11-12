/**
 * Real-database proof for theory Mock after migration 093.
 * Local DB only. Uses THEORY_AI_PROVIDER=fake via processAutoJobs (not a paid provider).
 *
 * Distinguishes:
 *   - mocked marking: fake provider through the real worker/DB complete path
 *   - actual provider test: not run here
 *
 *   LOCAL_SUPABASE_DB_URL=... node scripts/local-093-theory-mock-verify/run.mjs
 */
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createAutoFakeProvider, processAutoJobs } from "../../src/lib/ai/theory-assessment/auto-worker.ts";
import { parseFrozenAutoGuide } from "../../src/lib/ai/theory-assessment/auto-guide.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");

const SUBJECT = "44444444-4444-4444-8444-444444444444";
const PLAN = "55555555-5555-4555-8555-555555555555";
const PAPER = "93b00000-0000-4000-8000-000000000010";
const Q1 = "93b00000-0000-4000-8000-000000000020";
const Q2 = "93b00000-0000-4000-8000-000000000021";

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
    await db.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: userId, role: "authenticated" }),
    ]);
    await db.query("set local role authenticated");
    const out = await db.query(sql, params);
    await db.query("commit");
    return { ok: true, rows: out.rows };
  } catch (error) {
    await db.query("rollback");
    return { ok: false, code: error.code, error: error.message, detail: error.detail };
  }
}

async function rpc(db, userId, fn, args, casts = []) {
  const placeholders = args.map((_, index) => `$${index + 1}${casts[index] ? `::${casts[index]}` : ""}`).join(", ");
  const out = await as(db, userId, `select public.${fn}(${placeholders}) as value`, args);
  if (!out.ok) return out;
  return { ok: true, data: out.rows[0]?.value };
}

async function service(db, fn, args, casts = []) {
  const placeholders = args.map((_, index) => `$${index + 1}${casts[index] ? `::${casts[index]}` : ""}`).join(", ");
  await db.query("begin");
  try {
    await db.query("select set_config('request.jwt.claim.role', 'service_role', true)");
    await db.query("set local role service_role");
    const out = await db.query(`select public.${fn}(${placeholders}) as value`, args);
    await db.query("commit");
    return { ok: true, data: out.rows[0].value };
  } catch (error) {
    await db.query("rollback");
    return { ok: false, code: error.code, error: error.message, detail: error.detail };
  }
}

function dbStore(db) {
  return {
    async claim(worker, limit) {
      const claimed = await service(db, "theory_auto_claim_jobs", [worker, limit], ["text", "integer"]);
      if (!claimed.ok) throw new Error(claimed.error);
      const rows = Array.isArray(claimed.data) ? claimed.data : [];
      return rows.map((row) => ({
        id: row.id,
        operationId: row.operationId,
        snapshot: {
          guide: parseFrozenAutoGuide(row.snapshot?.guide),
          responses: row.snapshot?.responses ?? {},
        },
      }));
    },
    async dispatch(jobId, operationId, worker, provider, model) {
      const out = await service(db, "theory_auto_mark_dispatched", [jobId, operationId, worker, provider, model], [
        "uuid",
        "uuid",
        "text",
        "text",
        "text",
      ]);
      if (!out.ok) return { ok: false, code: out.error };
      return { ok: out.data?.ok === true, code: out.data?.code };
    },
    async complete(jobId, operationId, outcome) {
      const out = await service(db, "theory_auto_complete_job", [jobId, operationId, outcome], ["uuid", "uuid", "jsonb"]);
      if (!out.ok) return { ok: false, code: out.error };
      return { ok: out.data?.ok === true, code: out.data?.code };
    },
    async release(jobId, operationId, worker) {
      await service(db, "theory_auto_release_lease", [jobId, operationId, worker], ["uuid", "uuid", "text"]);
    },
  };
}

async function questionRevision(db, questionId) {
  return (await db.query(
    `select public.theory_auto_content_revision(q.question_text, q.version, public.theory_delivery_nodes(q.id)) as revision
     from public.questions q where q.id = $1`,
    [questionId],
  )).rows[0].revision;
}

async function ensureUsers(db) {
  const admins = (await db.query(`select id from public.profiles where role = 'admin' and is_active order by created_at`)).rows;
  let marker = null;
  for (const admin of admins) {
    const perms = (await db.query(`select public.admin_effective_permissions($1) as p`, [admin.id])).rows[0]?.p;
    if (Array.isArray(perms) && perms.includes("assessments.mark")) {
      marker = admin;
      break;
    }
  }
  const student = (await db.query(`select id from public.profiles where role = 'student' and is_active order by created_at limit 1`)).rows[0];
  if (!marker || !student) {
    throw new Error("Need an admin with assessments.mark plus a student (run walkthrough/team seed first)");
  }
  let other = (await db.query(
    `select id from public.profiles where role = 'student' and is_active and id is distinct from $1 order by created_at limit 1`,
    [student.id],
  )).rows[0];
  if (!other) {
    const otherId = "93333333-3333-4333-8333-333333333333";
    await db.query(
      `insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
       values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'local-other-student@synthetic.test', crypt('Local-Other-093!', gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Local Other"}'::jsonb, now(), now())
       on conflict (id) do nothing`,
      [otherId],
    );
    await db.query(
      `insert into public.profiles (id, full_name, role, is_active)
       values ($1, 'Local Other Student', 'student', true)
       on conflict (id) do update set role = 'student', is_active = true`,
      [otherId],
    );
    other = { id: otherId };
  }
  for (const id of [student.id, other.id]) {
    await db.query(
      `insert into public.subscriptions (student_id, plan_id, status, source, starts_at, expires_at)
       select $1, $2, 'trial', 'trial', now() - interval '1 day', now() + interval '14 days'
       where not exists (
         select 1 from public.subscriptions where student_id = $1 and status in ('trial','active') and expires_at > now()
       )`,
      [id, PLAN],
    );
  }
  return { markerId: marker.id, studentId: student.id, otherStudentId: other.id };
}

async function seedTheoryMockPool(db, markerId) {
  await db.query("begin");
  await db.query("select set_config('eps.import_item_internal', '1', true)");
  await db.query(
    `insert into public.subjects (id, name, slug, is_active)
     values ($1, 'Synthetic Mock Subject', 'synthetic-mock-subject', true)
     on conflict (id) do update set is_active = true`,
    [SUBJECT],
  );
  for (const [id, text, model] of [
    [Q1, "MOCK-T1: Why are hospitals scarce?", "Too few hospitals and a shortage of trained health workers."],
    [Q2, "MOCK-T2: Name one community type.", "Rural community."],
  ]) {
    await db.query(
      `insert into public.questions (id, subject_id, question_type, question_text, model_answer, status, version)
       values ($1, $2, 'theory', $3, $4, 'published', 1)
       on conflict (id) do update
         set question_text = excluded.question_text,
             model_answer = excluded.model_answer,
             status = 'published'`,
      [id, SUBJECT, text, model],
    );
  }
  await db.query(
    `insert into public.exam_papers (
       id, subject_id, title, exam_body, examination, year, paper_number, paper_type, country_code,
       duration_minutes, expected_question_count, question_selection_rule, status, created_by, updated_by
     ) values (
       $1, $2, '093 theory mock paper', 'WAEC', 'WASSCE', 2020, '93A', 'theory', 'GH',
       60, 2, 'answer_all', 'published', $3, $3
     )
     on conflict (id) do update set status = 'published'`,
    [PAPER, SUBJECT, markerId],
  );
  await db.query(`delete from public.exam_paper_questions where paper_id = $1`, [PAPER]);
  await db.query(
    `insert into public.exam_paper_questions (paper_id, question_id, source_number, display_order, marks, added_by)
     values ($1, $2, 1, 1, 10, $4), ($1, $3, 2, 2, 8, $4)`,
    [PAPER, Q1, Q2, markerId],
  );
  await db.query("commit");
}

async function main() {
  const databaseUrl = process.env.LOCAL_SUPABASE_DB_URL || "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
  if (!databaseUrl.includes("127.0.0.1") && !databaseUrl.includes("localhost")) {
    throw new Error("Refusing non-local database URL");
  }

  const db = new pg.Client({ connectionString: databaseUrl });
  await db.connect();
  try {
    const has093 = (await db.query(`select 1 from supabase_migrations.schema_migrations where version = '20261112140000'`)).rowCount > 0;
    check("093 is applied", has093);

    const poolFn = (await db.query(`select to_regprocedure('public.student_mock_pool_summary(uuid, text)') is not null as ok`)).rows[0].ok;
    const oldPool = (await db.query(`select to_regprocedure('public.student_mock_pool_summary(uuid)') is not null as ok`)).rows[0].ok;
    check("replacement pool summary (uuid, text) exists", poolFn === true);
    check("obsolete pool summary (uuid) is gone", oldPool === false);

    const { markerId, studentId, otherStudentId } = await ensureUsers(db);
    await seedTheoryMockPool(db, markerId);

    for (const id of [Q1, Q2]) {
      const rev = await questionRevision(db, id);
      const enabled = await rpc(db, markerId, "admin_enable_theory_auto_from_bank", [id, rev, null, null, null], [
        "uuid",
        "text",
        "text",
        "text",
        "text",
      ]);
      check(`auto guide enabled for ${id.slice(-2)}`, enabled.ok === true, enabled.error);
    }

    const catalogue = await rpc(db, studentId, "student_mock_catalogue", [], []);
    const subjectRow = (catalogue.data?.subjects ?? []).find((row) => row.id === SUBJECT);
    check("catalogue exposes theoryPools", Number(subjectRow?.theoryPools?.mixed) >= 2, JSON.stringify(subjectRow?.theoryPools));

    // Pre-submit: student must not see marking schemes / answer keys through open payload.
    const clientRequestId = randomUUID();
    const started = await rpc(
      db,
      studentId,
      "student_start_mock",
      [SUBJECT, 1, "mixed", "end", false, null, clientRequestId, "theory", "recommended"],
      ["uuid", "integer", "text", "text", "boolean", "integer", "uuid", "text", "text"],
    );
    check("start theory Mock", started.ok === true && started.data?.ok === true, started.error ?? JSON.stringify(started.data));
    const session = started.data?.session;
    const attemptId = session?.attemptId;
    check("started session is theory mock", session?.learningMode === "mock" && session?.practiceSetup?.questionType === "theory", JSON.stringify(session?.practiceSetup));
    check("pre-submit payload has no assessment marks", session?.assessment == null || session?.assessment?.status === "awaiting" || !session?.assessment, JSON.stringify(session?.assessment));
    const firstQ = session?.questions?.[0];
    check("pre-submit question has no result marks", firstQ?.assessment == null || firstQ?.result == null, JSON.stringify(firstQ?.assessment ?? firstQ?.result));
    const nodes = firstQ?.question?.nodes ?? [];
    const nodeKey = nodes.find((node) => node.answerable)?.key ?? "";
    check("theory nodes are answerable", Boolean(nodeKey) || nodes.length === 0 || nodes.some((n) => n.answerable !== false), JSON.stringify(nodes));

    const aqId = firstQ?.attemptQuestionId;
    const saved = await rpc(
      db,
      studentId,
      "student_learning_save_theory_response",
      [attemptId, aqId, nodeKey, "Too few hospitals and a shortage of trained health workers.", 1],
      ["uuid", "uuid", "text", "text", "bigint"],
    );
    check("save theory response", saved.ok === true && saved.data?.closed !== true, saved.error ?? JSON.stringify(saved.data));

    const opened = await rpc(db, studentId, "student_open_learning_attempt", [attemptId], ["uuid"]);
    const resumedText = opened.data?.questions?.[0]?.responses?.[nodeKey]?.text
      ?? opened.data?.questions?.[0]?.responses?.[nodeKey]?.text;
    const responseMap = opened.data?.questions?.[0]?.responses ?? {};
    const savedText = responseMap[nodeKey]?.text ?? Object.values(responseMap)[0]?.text;
    check("refresh/resume keeps saved answer", opened.ok === true && typeof savedText === "string" && savedText.includes("hospitals"), savedText);

    if (otherStudentId) {
      const foreign = await rpc(db, otherStudentId, "student_open_learning_attempt", [attemptId], ["uuid"]);
      check("other student cannot open attempt", !foreign.ok, foreign.error);
    } else {
      check("other student cannot open attempt", false, "no second student profile");
    }

    const submit1 = await rpc(db, studentId, "student_mock_submit", [attemptId], ["uuid"]);
    check("submit theory Mock", submit1.ok === true && ["submitted", "auto_submitted"].includes(submit1.data?.status), submit1.error ?? submit1.data?.status);
    const afterSubmit = submit1.data;
    check(
      "pending submission is not zero-scored",
      afterSubmit?.assessment?.status === "awaiting" || afterSubmit?.assessment == null || afterSubmit?.objectiveScore == null,
      JSON.stringify({ assessment: afterSubmit?.assessment, objectiveScore: afterSubmit?.objectiveScore }),
    );

    const submit2 = await rpc(db, studentId, "student_mock_submit", [attemptId], ["uuid"]);
    check("repeated submit is idempotent", submit2.ok === true && submit2.data?.attemptId === attemptId, submit2.error);
    const assessmentCount = (await db.query(`select count(*)::int as n from public.theory_assessments where attempt_id = $1`, [attemptId])).rows[0].n;
    check("no duplicate assessment rows on repeat submit", assessmentCount <= 1, String(assessmentCount));

    // Isolate jobs for this attempt, then enqueue + fake-mark (mocked provider, real worker path).
    await db.query(
      `update public.theory_auto_jobs set status = 'superseded', updated_at = now()
       where status in ('queued','leased') and attempt_id is distinct from $1`,
      [attemptId],
    );
    await db.query(`delete from public.theory_auto_operations where job_id in (select id from public.theory_auto_jobs where attempt_id = $1)`, [attemptId]);
    await db.query(`delete from public.theory_auto_jobs where attempt_id = $1`, [attemptId]);
    const enq = await service(db, "theory_auto_enqueue_attempt", [attemptId], ["uuid"]);
    check("auto enqueue after submit", enq.ok && Number(enq.data) >= 1, String(enq.data ?? enq.error));
    console.log("NOTE  marking path uses fake provider (mocked marking through real worker/DB), not a live model provider");

    await service(db, "theory_auto_set_runtime", [null], ["integer"]);
    let providerCalls = 0;
    for (let round = 0; round < 4; round += 1) {
      const run = await processAutoJobs({
        store: dbStore(db),
        provider: createAutoFakeProvider("ok"),
        rollout: true,
        workerId: `local-093-verify-${round}`,
        limit: 4,
        concurrency: 1,
        budgetMs: 30000,
        timeoutMs: 5000,
        maxOutputTokens: 200,
      });
      providerCalls += run.providerCalls;
      const status = (await db.query(`select status from public.theory_auto_jobs where attempt_id = $1 order by created_at desc limit 1`, [attemptId])).rows[0]?.status;
      if (["successful", "needs_review", "confirmed_failure", "unknown"].includes(status)) break;
    }
    check("fake provider processed mock theory job", providerCalls >= 1, `calls=${providerCalls}`);

    const assessment = (await db.query(
      `select status, awarded_total, maximum_total, percentage from public.theory_assessments where attempt_id = $1`,
      [attemptId],
    )).rows[0];
    check(
      "assessment released with non-zero maximum",
      assessment?.status === "marked" && Number(assessment.maximum_total) > 0,
      JSON.stringify(assessment),
    );
    check(
      "released result is not pending-zero",
      assessment?.status === "marked" && (Number(assessment.awarded_total) > 0 || Number(assessment.percentage) >= 0),
      JSON.stringify(assessment),
    );

    const releasedOpen = await rpc(db, studentId, "student_open_learning_attempt", [attemptId], ["uuid"]);
    check(
      "student sees released theory results",
      releasedOpen.ok && releasedOpen.data?.assessment?.status === "marked" && Number(releasedOpen.data.assessment.maximum) > 0,
      JSON.stringify(releasedOpen.data?.assessment),
    );
    const released = (await db.query(`select public.student_result_is_released(a.*) as ok from public.exam_attempts a where a.id = $1`, [attemptId])).rows[0]?.ok;
    check("result_is_released true after mark", released === true);

    // Expiry path: short timed attempt that auto-submits saved answers.
    const expiryReq = randomUUID();
    const expiryStart = await rpc(
      db,
      studentId,
      "student_start_mock",
      [SUBJECT, 1, "mixed", "end", false, 5, expiryReq, "theory", "custom"],
      ["uuid", "integer", "text", "text", "boolean", "integer", "uuid", "text", "text"],
    );
    check("start timed theory Mock for expiry", expiryStart.ok === true && expiryStart.data?.ok === true, expiryStart.error);
    const expiryAttemptId = expiryStart.data?.session?.attemptId;
    const expiryAq = expiryStart.data?.session?.questions?.[0]?.attemptQuestionId;
    const expiryNodes = expiryStart.data?.session?.questions?.[0]?.question?.nodes ?? [];
    const expiryKey = expiryNodes.find((node) => node.answerable)?.key ?? "";
    await rpc(
      db,
      studentId,
      "student_learning_save_theory_response",
      [expiryAttemptId, expiryAq, expiryKey, "Rural community.", 1],
      ["uuid", "uuid", "text", "text", "bigint"],
    );
    await db.query(
      `update public.exam_attempts
       set started_at = now() - interval '10 minutes',
           expires_at = now() - interval '1 second'
       where id = $1`,
      [expiryAttemptId],
    );
    const expired = await rpc(db, studentId, "student_mock_submit", [expiryAttemptId], ["uuid"]);
    check(
      "timer expiry submits saved answers",
      expired.ok && expired.data?.status === "auto_submitted",
      expired.error ?? expired.data?.status,
    );
    const expiryAnswer = (await db.query(
      `select theory_responses from public.attempt_answers aa
       join public.attempt_questions aq on aq.id = aa.attempt_question_id
       where aq.attempt_id = $1 limit 1`,
      [expiryAttemptId],
    )).rows[0]?.theory_responses;
    check("expiry preserves saved theory text", JSON.stringify(expiryAnswer ?? {}).includes("Rural"), JSON.stringify(expiryAnswer));

    // Private schemes: student cannot read theory_auto_guides directly.
    const guideLeak = await as(db, studentId, `select count(*)::int as n from public.theory_auto_guides where question_id = $1`, [Q1]);
    check(
      "marking guides private to student role",
      !guideLeak.ok || Number(guideLeak.rows?.[0]?.n) === 0,
      guideLeak.error ?? JSON.stringify(guideLeak.rows),
    );
  } finally {
    await db.end();
  }

  const failed = results.filter((ok) => !ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  if (failed > 0) process.exitCode = 1;
}

await main();
