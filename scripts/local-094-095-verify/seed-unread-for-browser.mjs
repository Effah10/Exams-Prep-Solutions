/**
 * Seed exactly 2 unread released results for sec-student-a, plus one delayed theory.
 * Returns attempt IDs for browser badge verification.
 */
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();

const student = (
  await db.query(`select id::text from public.profiles where full_name = 'Security Student A' limit 1`)
).rows[0]?.id;
const paper = (
  await db.query(
    `select id::text, subject_id::text from public.exam_papers where status='published' order by created_at desc nulls last limit 1`,
  )
).rows[0];
if (!student || !paper) throw new Error("missing student or paper");

// Clear prior views for a clean badge count on this student.
await db.query(`delete from public.student_result_views where student_id=$1`, [student]);
await db.query(
  `delete from public.exam_attempts where student_id=$1 and paper_snapshot->>'title' like '095-badge-%'`,
  [student],
);

const a = randomUUID();
const b = randomUUID();
const theory = randomUUID();
await db.query(
  `insert into public.exam_attempts (
     id, student_id, subject_id, mode, learning_mode, status, started_at, submitted_at, submission_reason,
     exam_paper_id, practice_setup, paper_snapshot, time_used_seconds, objective_score, maximum_score, percentage
   ) values
   ($1,$4,$5,'practice','past_paper','submitted', now()-interval '3 hours', now()-interval '2 hours','student',
    $6, jsonb_build_object('questionType','objective'), jsonb_build_object('title','095-badge-a','year',2098,'paperType','objective'), 100, 8,10,80),
   ($2,$4,$5,'practice','past_paper','submitted', now()-interval '4 hours', now()-interval '3 hours','student',
    $6, jsonb_build_object('questionType','objective'), jsonb_build_object('title','095-badge-b','year',2098,'paperType','objective'), 100, 7,10,70),
   ($3,$4,$5,'practice','past_paper','submitted', now()-interval '1 hour', now()-interval '30 minutes','student',
    $6, jsonb_build_object('questionType','theory'), jsonb_build_object('title','095-badge-theory','year',2098,'paperType','theory'), 100, null,null,null)`,
  [a, b, theory, student, paper.subject_id, paper.id],
);
await db.query(
  `insert into public.theory_assessments (attempt_id, status, revision)
   values ($1,'in_progress',1)
   on conflict (attempt_id) do update set status='in_progress', awarded_total=null, percentage=null, assessed_at=null`,
  [theory],
);

const count = await db.query(`
  select count(*)::int as n
  from public.exam_attempts ea
  left join public.student_result_views v on v.student_id=ea.student_id and v.attempt_id=ea.id
  where ea.student_id=$1
    and ea.learning_mode in ('past_paper','mock')
    and ea.status in ('submitted','auto_submitted')
    and v.viewed_at is null
    and public.student_result_is_released(ea)
`, [student]);

console.log(JSON.stringify({ student, paper, attempts: { a, b, theory }, unreadReleased: count.rows[0].n }, null, 2));
await db.end();
