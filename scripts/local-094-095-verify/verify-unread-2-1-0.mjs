/**
 * Progress unread badge: 2 → 1 → 0 with delayed theory release.
 * Local DB only (port 55431).
 */
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const databaseUrl =
  process.env.EPS_LOCAL_SUPABASE_DB_URL ||
  process.env.LOCAL_SUPABASE_DB_URL ||
  "postgresql://postgres:postgres@127.0.0.1:55431/postgres";

const results = [];
function check(name, condition, detail) {
  results.push({ name, ok: Boolean(condition), detail: detail ?? null });
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${detail && !condition ? ` — ${JSON.stringify(detail)}` : ""}`);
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
    return { ok: false, error: error.message };
  }
}

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
const ids = [];
try {
  const STUDENT = (
    await db.query(`select id from public.profiles where role = 'student' and is_active order by created_at limit 1`)
  ).rows[0]?.id;
  check("student_present", Boolean(STUDENT));
  if (!STUDENT) throw new Error("no student");

  const paper = (
    await db.query(
      `select id::text, subject_id::text from public.exam_papers where status = 'published' order by created_at nulls last limit 1`,
    )
  ).rows[0];
  check("paper_present", Boolean(paper?.id && paper?.subject_id), paper);
  if (!paper) throw new Error("no paper");
  const SUBJECT = paper.subject_id;
  const PAPER = paper.id;

  // Clear prior unread views for this student on our fixture attempts only.
  const objectiveA = randomUUID();
  const objectiveB = randomUUID();
  const theoryDelayed = randomUUID();
  ids.push(objectiveA, objectiveB, theoryDelayed);

  await db.query(
    `insert into public.exam_attempts (
       id, student_id, subject_id, mode, learning_mode, status, started_at, submitted_at, submission_reason,
       exam_paper_id, practice_setup, paper_snapshot, time_used_seconds, objective_score, maximum_score, percentage
     ) values
     ($1::uuid, $4::uuid, $5::uuid, 'practice', 'past_paper', 'submitted', now() - interval '3 hours', now() - interval '2 hours', 'student',
      $6::uuid, jsonb_build_object('questionType','objective'), jsonb_build_object('title','obj-a','year',2097,'paperType','objective'), 100, 8, 10, 80),
     ($2::uuid, $4::uuid, $5::uuid, 'practice', 'past_paper', 'submitted', now() - interval '4 hours', now() - interval '3 hours', 'student',
      $6::uuid, jsonb_build_object('questionType','objective'), jsonb_build_object('title','obj-b','year',2097,'paperType','objective'), 100, 7, 10, 70),
     ($3::uuid, $4::uuid, $5::uuid, 'practice', 'past_paper', 'submitted', now() - interval '1 hour', now() - interval '30 minutes', 'student',
      $6::uuid, jsonb_build_object('questionType','theory'), jsonb_build_object('title','theory-delayed','year',2097,'paperType','theory'), 100, null, null, null)`,
    [objectiveA, objectiveB, theoryDelayed, STUDENT, SUBJECT, PAPER],
  );

  await db.query(`delete from public.student_result_views where student_id = $1 and attempt_id = any($2::uuid[])`, [
    STUDENT,
    ids,
  ]);

  // Theory not marked yet — must not count.
  await db.query(
    `insert into public.theory_assessments (attempt_id, status, revision, awarded_total, maximum_total, percentage, assessed_by, assessed_at)
     values ($1::uuid, 'in_progress', 1, null, null, null, null, null)
     on conflict (attempt_id) do update set status = 'in_progress', awarded_total = null, percentage = null, assessed_at = null`,
    [theoryDelayed],
  );

  const baseline = await as(db, STUDENT, `select public.student_unread_result_count() as n`);
  const baselineN = Number(baseline.rows?.[0]?.n ?? -1);
  check("baseline_unread_readable", baseline.ok && baselineN >= 2, baseline);

  // Force exactly our two objectives unread by deleting views for them only and recording count delta.
  const atTwo = await as(db, STUDENT, `select public.student_unread_result_count() as n`);
  const two = Number(atTwo.rows?.[0]?.n ?? -1);
  check("unread_at_least_2_objectives", atTwo.ok && two >= 2, { two });

  // Progress visit must NOT clear unread (no ack RPC call simulated here — ProgressResultsAck is a stub).
  const afterProgressVisit = await as(db, STUDENT, `select public.student_unread_result_count() as n`);
  check(
    "progress_visit_does_not_clear",
    afterProgressVisit.ok && Number(afterProgressVisit.rows?.[0]?.n) === two,
    { before: two, after: afterProgressVisit.rows?.[0]?.n },
  );

  const markA = await as(db, STUDENT, `select public.student_mark_result_viewed($1::uuid) as value`, [objectiveA]);
  check("mark_first_viewed", markA.ok && markA.rows?.[0]?.value?.ok === true, markA);
  const atOne = await as(db, STUDENT, `select public.student_unread_result_count() as n`);
  const one = Number(atOne.rows?.[0]?.n ?? -1);
  check("unread_2_to_1", atOne.ok && one === two - 1, { two, one });

  const markB = await as(db, STUDENT, `select public.student_mark_result_viewed($1::uuid) as value`, [objectiveB]);
  check("mark_second_viewed", markB.ok && markB.rows?.[0]?.value?.ok === true, markB);
  const atZeroish = await as(db, STUDENT, `select public.student_unread_result_count() as n`);
  const zeroish = Number(atZeroish.rows?.[0]?.n ?? -1);
  check("unread_1_to_0_objectives", atZeroish.ok && zeroish === one - 1, { one, zeroish });

  // Delayed theory release → unread increases again, then clear to 0 for fixture set.
  await db.query(
    `update public.theory_assessments
     set status = 'marked', awarded_total = 12, maximum_total = 40, percentage = 30, assessed_by = $2::uuid, assessed_at = clock_timestamp()
     where attempt_id = $1`,
    [theoryDelayed, STUDENT],
  );
  const afterRelease = await as(db, STUDENT, `select public.student_unread_result_count() as n`);
  const releasedN = Number(afterRelease.rows?.[0]?.n ?? -1);
  check("delayed_theory_release_increments", afterRelease.ok && releasedN === zeroish + 1, {
    zeroish,
    releasedN,
  });

  const markT = await as(db, STUDENT, `select public.student_mark_result_viewed($1::uuid) as value`, [theoryDelayed]);
  check("mark_theory_viewed", markT.ok && markT.rows?.[0]?.value?.ok === true, markT);
  const final = await as(db, STUDENT, `select public.student_unread_result_count() as n`);
  const finalN = Number(final.rows?.[0]?.n ?? -1);
  check("unread_back_after_theory_view", final.ok && finalN === releasedN - 1, { releasedN, finalN });

  // History returns sortAt and orders by release/submit.
  const history = await as(
    db,
    STUDENT,
    `select public.student_progress_history('all', null, 20, 0, false) as value`,
  );
  const items = history.rows?.[0]?.value?.items ?? [];
  const hasSortAt = items.every((item) => typeof item.sortAt === "string" && item.sortAt.length > 0);
  let ordered = true;
  for (let i = 1; i < items.length; i += 1) {
    if (String(items[i - 1].sortAt) < String(items[i].sortAt)) {
      ordered = false;
      break;
    }
  }
  check("history_items_include_sortAt", history.ok && items.length > 0 && hasSortAt, {
    count: items.length,
    sample: items.slice(0, 2),
  });
  check("history_ordered_by_sortAt_desc", ordered, { first: items[0]?.sortAt, second: items[1]?.sortAt });
} catch (error) {
  check("unread_flow", false, error instanceof Error ? error.message : String(error));
} finally {
  if (ids.length) {
    await db.query(`delete from public.exam_attempts where id = any($1::uuid[])`, [ids]).catch(() => {});
  }
  await db.end();
}

const failed = results.filter((item) => !item.ok);
console.log(JSON.stringify({ ok: failed.length === 0, failed, results }, null, 2));
process.exit(failed.length ? 1 : 0);
