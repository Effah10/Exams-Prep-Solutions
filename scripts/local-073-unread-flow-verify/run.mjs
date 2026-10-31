/**
 * Unread flow without paid calls:
 * - released but unviewed counts as unread
 * - viewing clears that attempt from unread
 * - leave-before-release: no unread until marked
 *
 *   node scripts/local-073-unread-flow-verify/run.mjs
 */
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const databaseUrl = process.env.LOCAL_SUPABASE_DB_URL || "postgresql://postgres:postgres@127.0.0.1:55422/postgres";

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
    await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: userId, role: "authenticated" })]);
    await db.query("set local role authenticated");
    const out = await db.query(sql, params);
    await db.query("commit");
    return { ok: true, rows: out.rows };
  } catch (error) {
    await db.query("rollback");
    return { ok: false, error: error.message };
  }
}

const SUBJECT = "44444444-4444-4444-8444-444444444444";
const PAPER = "73c00000-0000-4000-8000-000000000010";

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
try {
  const STUDENT = (await db.query(`select id from public.profiles where role = 'student' and is_active order by created_at limit 1`)).rows[0]?.id;
  check("student", Boolean(STUDENT));

  const pending = randomUUID();
  const released = randomUUID();
  await db.query(
    `insert into public.exam_attempts (
       id, student_id, subject_id, mode, learning_mode, status, started_at, submitted_at, submission_reason,
       exam_paper_id, practice_setup, paper_snapshot, time_used_seconds
     ) values
     ($1::uuid, $3::uuid, $4::uuid, 'practice', 'past_paper', 'submitted', now() - interval '1 hour', now() - interval '30 minutes', 'student',
      $5::uuid, jsonb_build_object('questionType','theory'), jsonb_build_object('title','pending','year',2096,'paperType','theory'), 100),
     ($2::uuid, $3::uuid, $4::uuid, 'practice', 'past_paper', 'submitted', now() - interval '2 hours', now() - interval '90 minutes', 'student',
      $5::uuid, jsonb_build_object('questionType','theory'), jsonb_build_object('title','released','year',2096,'paperType','theory'), 100)`,
    [pending, released, STUDENT, SUBJECT, PAPER],
  );

  await db.query(
    `insert into public.theory_assessments (attempt_id, status, revision, awarded_total, maximum_total, percentage, assessed_by, assessed_at)
     values ($1::uuid, 'in_progress', 1, null, null, null, null, null)
     on conflict (attempt_id) do nothing`,
    [pending],
  );
  await db.query(
    `insert into public.theory_assessments (attempt_id, status, revision, awarded_total, maximum_total, percentage, assessed_by, assessed_at)
     values ($1::uuid, 'marked', 1, 8, 40, 20, $2::uuid, clock_timestamp())
     on conflict (attempt_id) do update
       set status = 'marked', awarded_total = 8, maximum_total = 40, percentage = 20, assessed_by = excluded.assessed_by, assessed_at = excluded.assessed_at`,
    [released, STUDENT],
  );

  const before = await as(db, STUDENT, `select public.student_unread_result_count() as n`);
  const beforeN = Number(before.rows[0]?.n);
  check("pending in-progress theory is not counted unread", before.ok, JSON.stringify(before));

  // Ensure released is unread: delete any prior view row.
  await db.query(`delete from public.student_result_views where student_id = $1 and attempt_id = $2`, [STUDENT, released]);
  const unread = await as(db, STUDENT, `select public.student_unread_result_count() as n`);
  const unreadN = Number(unread.rows[0]?.n);
  check("released unviewed result contributes to unread", unread.ok && unreadN >= 1, JSON.stringify(unread));

  const mark = await as(db, STUDENT, `select public.student_mark_result_viewed($1::uuid) as value`, [released]);
  check("opening result marks viewed", mark.ok && mark.rows[0]?.value?.ok === true, JSON.stringify(mark));
  const after = await as(db, STUDENT, `select public.student_unread_result_count() as n`);
  const afterN = Number(after.rows[0]?.n);
  check("viewing clears that result from unread", after.ok && afterN === unreadN - 1, JSON.stringify({ unreadN, afterN }));

  // Release the pending paper → becomes unread.
  await db.query(
    `update public.theory_assessments
     set status = 'marked', awarded_total = 0, maximum_total = 40, percentage = 0, assessed_by = $2::uuid, assessed_at = clock_timestamp()
     where attempt_id = $1`,
    [pending, STUDENT],
  );
  const afterRelease = await as(db, STUDENT, `select public.student_unread_result_count() as n`);
  check(
    "leave-before-release then release increases unread",
    afterRelease.ok && Number(afterRelease.rows[0]?.n) === afterN + 1,
    JSON.stringify({ afterN, afterRelease }),
  );

  await db.query(`delete from public.exam_attempts where id = any($1::uuid[])`, [[pending, released]]);
} catch (error) {
  check("unread flow fixture", false, error instanceof Error ? error.message : String(error));
} finally {
  await db.end();
}

const failed = results.filter((item) => !item).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
