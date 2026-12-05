/**
 * Local ACL verify for attempt_marking_score_breakdown / student_attempt_score_breakdown.
 * Two students: own released result OK; cross-read denied; unreleased hidden.
 * Also confirms frozen weighted marking still saves 62% then 65%.
 * No push / no hosted SQL.
 */
import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const DB = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function asUser(db, userId, fn) {
  await db.query("begin");
  try {
    await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId]);
    await db.query(`select set_config('request.jwt.claim.role', 'authenticated', true)`);
    await db.query(
      `select set_config('request.jwt.claims', $1, true)`,
      [JSON.stringify({ sub: userId, role: "authenticated" })],
    );
    await db.query(`set local role authenticated`);
    const result = await fn(db);
    await db.query("commit");
    return { ok: true, result };
  } catch (error) {
    await db.query("rollback");
    return { ok: false, code: error.code, message: String(error.message || error) };
  }
}

const db = new pg.Client({ connectionString: DB });
await db.connect();

const migrationPath = path.join(process.cwd(), "supabase/migrations/20261126190000_123_attempt_breakdown_acl.sql");
await db.query(fs.readFileSync(migrationPath, "utf8"));
console.log("applied/ensured 123_attempt_breakdown_acl");

// Privilege: authenticated must not execute the internal breakdown fn.
const priv = (
  await db.query(
    `select
       has_function_privilege('authenticated', 'public.attempt_marking_score_breakdown(uuid, numeric, numeric)', 'execute') as auth_exec,
       has_function_privilege('service_role', 'public.attempt_marking_score_breakdown(uuid, numeric, numeric)', 'execute') as service_exec,
       has_function_privilege('authenticated', 'public.student_attempt_score_breakdown(uuid)', 'execute') as student_rpc_exec`,
  )
).rows[0];
assert(priv.auth_exec === false, "authenticated must not execute attempt_marking_score_breakdown");
assert(priv.service_exec === true, "service_role should execute attempt_marking_score_breakdown");
assert(priv.student_rpc_exec === true, "authenticated should execute student_attempt_score_breakdown");
console.log("privileges OK", priv);

const admin = (
  await db.query(
    `select u.id::text from auth.users u
     join admin_memberships m on m.user_id = u.id
     where m.status = 'active' and m.level = 'super_admin'
     order by m.created_at limit 1`,
  )
).rows[0];
assert(admin, "super admin missing");

const students = (
  await db.query(
    `select p.id::text
     from profiles p
     where coalesce(p.is_active, true) = true
       and not exists (
         select 1 from admin_memberships m where m.user_id = p.id and m.status = 'active'
       )
     order by p.created_at
     limit 2`,
  )
).rows;
assert(students.length >= 2, `need two local student accounts, found ${students.length}`);
const studentA = students[0].id;
const studentB = students[1].id;
console.log("students", { studentA, studentB });

const subject = (await db.query(`select id::text from subjects where is_active order by name limit 1`)).rows[0];
assert(subject, "subject missing");
const topic = (
  await db.query(`select id::text from topics where subject_id = $1 and is_active limit 1`, [subject.id])
).rows[0];

const stamp = Date.now().toString(36);
const title = `ACL Mixed Weights ${stamp}`;

const paper = (
  await db.query(
    `insert into exam_papers (
       subject_id, title, year, paper_type, duration_minutes, expected_question_count,
       question_selection_rule, question_selection_config, questions_confirmed, status, created_by
     ) values (
       $1, $2, 2026, 'theory', 120, 4, 'answer_all', '{}'::jsonb, true, 'published', $3::uuid
     ) returning id::text`,
    [subject.id, title, admin.id],
  )
).rows[0];

const scheme40 = {
  version: 1,
  source: "practice",
  rules: {
    weighting: {
      mode: "components",
      components: [
        { key: "objective", label: "Objective", weightPercent: 40, questionKinds: ["objective"] },
        { key: "theory", label: "Theory", weightPercent: 60, questionKinds: ["theory"] },
      ],
    },
  },
};
const scheme50 = {
  version: 2,
  source: "practice",
  rules: {
    weighting: {
      mode: "components",
      components: [
        { key: "objective", label: "Objective", weightPercent: 50, questionKinds: ["objective"] },
        { key: "theory", label: "Theory", weightPercent: 50, questionKinds: ["theory"] },
      ],
    },
  },
};

await db.query(
  `insert into exam_paper_marking_schemes (
     paper_id, version, status, source, rules, approved_at, approved_by, created_by
   ) values ($1::uuid, 1, 'approved', 'practice', $2::jsonb, now(), $3::uuid, $3::uuid)`,
  [paper.id, JSON.stringify(scheme40.rules), admin.id],
);

const theoryIds = [];
for (let i = 1; i <= 4; i++) {
  const q = (
    await db.query(
      `insert into questions (
         subject_id, topic_id, question_type, difficulty, year, source, question_text,
         model_answer, explanation, status
       ) values (
         $1, $2, 'theory', 'medium', 2026, 'verify-123', $3, $4, 'verify', 'published'
       ) returning id::text`,
      [subject.id, topic?.id ?? null, `(${i}) ACL explain ${i}.`, `Model ${i}.`],
    )
  ).rows[0];
  theoryIds.push(q.id);
  await db.query(
    `insert into exam_paper_questions (paper_id, question_id, display_order, source_number, marks)
     values ($1::uuid, $2::uuid, $3, $3, 20)`,
    [paper.id, q.id, i],
  );
}

async function seedAttempt(studentId, scheme, clientRequestTag) {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [studentId]);
  await db.query(`select set_config('request.jwt.claim.role', 'authenticated', false)`);
  await db.query(
    `select set_config('request.jwt.claims', $1, false)`,
    [JSON.stringify({ sub: studentId, role: "authenticated" })],
  );

  const snap = {
    paperId: paper.id,
    title,
    year: 2026,
    paperType: "theory",
    durationMinutes: 120,
    questionCount: 4,
    questionSelectionRule: "answer_all",
    questionSelectionConfig: {},
    expectedQuestionCount: 4,
    markingScheme: scheme,
  };
  const attempt = (
    await db.query(
      `insert into exam_attempts (
         student_id, subject_id, mode, learning_mode, status, client_request_id,
         started_at, expires_at, submitted_at, submission_reason, exam_paper_id, paper_snapshot, practice_setup,
         objective_score, maximum_score
       ) values (
         $1::uuid, $2::uuid, 'practice', 'past_paper', 'submitted', gen_random_uuid(),
         now(), now() + interval '2 hours', now(), 'student', $3::uuid,
         $4::jsonb,
         jsonb_build_object('delivery','past_paper','feedbackMode','end','questionType','theory','paperId',$3::uuid),
         40, 50
       ) returning id::text`,
      [studentId, subject.id, paper.id, JSON.stringify(snap)],
    )
  ).rows[0];

  let order = 0;
  for (const qid of theoryIds) {
    order += 1;
    await db.query(`select public.student_learning_capture_theory($1::uuid, $2::uuid, $3, $3, 20)`, [
      attempt.id,
      qid,
      order,
    ]);
  }

  await db.query(
    `insert into theory_assessments (attempt_id, status, revision, created_at, updated_at)
     values ($1::uuid, 'in_progress', 1, now(), now())
     on conflict (attempt_id) do nothing`,
    [attempt.id],
  );

  const aq = await db.query(
    `select id::text, question_snapshot from attempt_questions where attempt_id = $1 order by display_order`,
    [attempt.id],
  );
  for (const row of aq.rows) {
    const nodes = row.question_snapshot?.nodes ?? [];
    const keys = nodes.filter((n) => n.answerable).map((n) => n.key);
    const nodeKey = keys[0] ?? "root";
    await db.query(
      `insert into theory_assessment_questions (attempt_question_id, attempt_id, comment, updated_by, updated_at)
       values ($1, $2::uuid, $3, $4::uuid, now())
       on conflict (attempt_question_id) do update set updated_at = now()`,
      [row.id, attempt.id, clientRequestTag, admin.id],
    );
    await db.query(`delete from theory_assessment_marks where attempt_question_id = $1`, [row.id]);
    await db.query(
      `insert into theory_assessment_marks (attempt_question_id, node_key, marks_awarded, updated_by, updated_at)
       values ($1, $2, 10, $3::uuid, now())`,
      [row.id, nodeKey, admin.id],
    );
  }
  return attempt.id;
}

async function markReleased(attemptId) {
  // Internal trusted path (postgres owner) may still call the breakdown helper.
  const breakdown = (
    await db.query(`select public.attempt_marking_score_breakdown($1::uuid, 40, 80) as b`, [attemptId])
  ).rows[0].b;
  await db.query(
    `update theory_assessments
     set status = 'marked',
         awarded_total = 40,
         maximum_total = 80,
         percentage = ($2::jsonb->>'percentage')::numeric,
         score_breakdown = $2::jsonb,
         assessed_by = $3::uuid,
         assessed_at = now(),
         revision = revision + 1,
         updated_at = now()
     where attempt_id = $1`,
    [attemptId, JSON.stringify(breakdown), admin.id],
  );
  await db.query(`update exam_attempts set percentage = ($2::jsonb->>'percentage')::numeric where id = $1`, [
    attemptId,
    JSON.stringify(breakdown),
  ]);
  return breakdown;
}

const attemptA = await seedAttempt(studentA, scheme40, "acl-a");
console.log("attempt A (unreleased)", attemptA);

// Authenticated must not call internal breakdown directly.
const deniedDirect = await asUser(db, studentA, async (client) => {
  const { rows } = await client.query(
    `select public.attempt_marking_score_breakdown($1::uuid, 40, 80) as b`,
    [attemptA],
  );
  return rows[0]?.b;
});
assert(deniedDirect.ok === false, "authenticated must fail calling attempt_marking_score_breakdown");
console.log("direct exec denied:", deniedDirect.message.split("\n")[0]);

// Own unreleased → null (hidden)
const unreleasedOwn = await asUser(db, studentA, async (client) => {
  const { rows } = await client.query(`select public.student_attempt_score_breakdown($1::uuid) as b`, [attemptA]);
  return rows[0]?.b;
});
assert(unreleasedOwn.ok === true, `own unreleased rpc failed: ${unreleasedOwn.message}`);
assert(unreleasedOwn.result == null, "unreleased theory score must stay hidden");
console.log("unreleased own → null OK");

// Other student cannot read unreleased (not found)
const crossUnreleased = await asUser(db, studentB, async (client) => {
  const { rows } = await client.query(`select public.student_attempt_score_breakdown($1::uuid) as b`, [attemptA]);
  return rows[0]?.b;
});
assert(crossUnreleased.ok === false, "student B must not read student A attempt");
assert(/PRACTICE_NOT_FOUND/i.test(crossUnreleased.message), `expected PRACTICE_NOT_FOUND got ${crossUnreleased.message}`);
console.log("cross unreleased denied OK");

// Mark/release A under frozen 40/60 → 62%
const b62 = await markReleased(attemptA);
assert(Number(b62.percentage) === 62, `expected 62 got ${b62.percentage}`);
assert(Number(b62.rawPercentage) === 61.54, `raw expected 61.54 got ${b62.rawPercentage}`);
assert(Number(b62.components?.[0]?.contribution) === 32, "objective 32");
assert(Number(b62.components?.[1]?.contribution) === 30, "theory 30");
console.log("authorised marking saved 62%", b62.components);

const releasedOwn = await asUser(db, studentA, async (client) => {
  const { rows } = await client.query(`select public.student_attempt_score_breakdown($1::uuid) as b`, [attemptA]);
  return rows[0]?.b;
});
assert(releasedOwn.ok === true, `own released failed: ${releasedOwn.message}`);
assert(Number(releasedOwn.result?.percentage) === 62, "own released must show 62");
assert(releasedOwn.result?.components?.length === 2, "own released component lines");
console.log("student A sees own 62% OK");

const crossReleased = await asUser(db, studentB, async (client) => {
  const { rows } = await client.query(`select public.student_attempt_score_breakdown($1::uuid) as b`, [attemptA]);
  return rows[0]?.b;
});
assert(crossReleased.ok === false, "student B must not read A released breakdown");
assert(/PRACTICE_NOT_FOUND/i.test(crossReleased.message), "cross released must be PRACTICE_NOT_FOUND");
console.log("cross released denied OK");

// Student B attempt under 50/50 → 65%
const attemptB = await seedAttempt(studentB, scheme50, "acl-b");
const b65 = await markReleased(attemptB);
assert(Number(b65.percentage) === 65, `expected 65 got ${b65.percentage}`);
console.log("authorised marking saved 65%", b65.components);

const bSeesOwn = await asUser(db, studentB, async (client) => {
  const { rows } = await client.query(`select public.student_attempt_score_breakdown($1::uuid) as b`, [attemptB]);
  return rows[0]?.b;
});
assert(bSeesOwn.ok === true && Number(bSeesOwn.result?.percentage) === 65, "B must see own 65");

const aCannotSeeB = await asUser(db, studentA, async (client) => {
  const { rows } = await client.query(`select public.student_attempt_score_breakdown($1::uuid) as b`, [attemptB]);
  return rows[0]?.b;
});
assert(aCannotSeeB.ok === false && /PRACTICE_NOT_FOUND/i.test(aCannotSeeB.message), "A must not see B");

console.log("OK verify-123-breakdown-acl", {
  paperId: paper.id,
  attemptA: { id: attemptA, percentage: 62 },
  attemptB: { id: attemptB, percentage: 65 },
});

await db.end();
