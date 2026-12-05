/**
 * Local ACL verify for theory_paper_* helpers after 127.
 * Direct authenticated calls denied; student_attempt_score_breakdown keeps ownership
 * and release gates. 40/60 fixture with theory 60/80 saves 77%.
 * No push / hosted SQL.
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

const migrationPath = path.join(
  process.cwd(),
  "supabase/migrations/20261128121000_127_scheme_sections_theory_maximum.sql",
);
await db.query(fs.readFileSync(migrationPath, "utf8"));
await db
  .query(
    `insert into supabase_migrations.schema_migrations (version) values ('20261128121000') on conflict do nothing`,
  )
  .catch(() => null);
console.log("applied/ensured 127");

const priv = (
  await db.query(
    `select
       has_function_privilege('authenticated', 'public.theory_paper_structure_issue(uuid)', 'execute') as auth_issue,
       has_function_privilege('authenticated', 'public.theory_paper_structure_maximum(uuid)', 'execute') as auth_max,
       has_function_privilege('authenticated', 'public.theory_paper_awarded_total(uuid)', 'execute') as auth_awarded,
       has_function_privilege('service_role', 'public.theory_paper_structure_issue(uuid)', 'execute') as svc_issue,
       has_function_privilege('service_role', 'public.theory_paper_structure_maximum(uuid)', 'execute') as svc_max,
       has_function_privilege('service_role', 'public.theory_paper_awarded_total(uuid)', 'execute') as svc_awarded,
       has_function_privilege('authenticated', 'public.student_attempt_score_breakdown(uuid)', 'execute') as student_rpc`,
  )
).rows[0];
assert(priv.auth_issue === false, "authenticated must not execute theory_paper_structure_issue");
assert(priv.auth_max === false, "authenticated must not execute theory_paper_structure_maximum");
assert(priv.auth_awarded === false, "authenticated must not execute theory_paper_awarded_total");
assert(priv.svc_issue && priv.svc_max && priv.svc_awarded, "service_role must execute theory helpers");
assert(priv.student_rpc === true, "authenticated should execute student_attempt_score_breakdown");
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
let topic = (
  await db.query(`select id::text from topics where subject_id = $1 and is_active limit 1`, [subject.id])
).rows[0];
if (!topic) {
  topic = (
    await db.query(
      `insert into topics (subject_id, name, slug, is_active)
       values ($1, 'Verify 127 Topic', 'verify-127-topic', true)
       on conflict (subject_id, slug) do update set is_active = true
       returning id::text`,
      [subject.id],
    )
  ).rows[0];
}

const stamp = Date.now().toString(36);
const title = `ACL 40/60 SeventySeven ${stamp}`;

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

const scheme4060 = {
  version: 1,
  source: "practice",
  verified: false,
  rules: {
    selection: { mode: "answer_all" },
    defaultMarksPerQuestion: null,
    questionExceptions: [],
    weighting: {
      mode: "components",
      components: [
        { key: "objective", label: "Objective", weightPercent: 40, questionKinds: ["objective"] },
        { key: "theory", label: "Theory", weightPercent: 60, questionKinds: ["theory"] },
      ],
    },
  },
};

await db.query(
  `insert into exam_paper_marking_schemes (
     paper_id, version, status, source, verified, rules, approved_at, approved_by, created_by
   ) values ($1::uuid, 1, 'approved', 'practice', false, $2::jsonb, now(), $3::uuid, $3::uuid)`,
  [paper.id, JSON.stringify(scheme4060.rules), admin.id],
);

const theoryIds = [];
for (let i = 1; i <= 4; i++) {
  const q = (
    await db.query(
      `insert into questions (
         subject_id, topic_id, question_type, difficulty, year, source, question_text,
         model_answer, explanation, status
       ) values (
         $1, $2, 'theory', 'medium', 2026, 'verify-127', $3, $4, 'verify', 'published'
       ) returning id::text`,
      [subject.id, topic.id, `(${i}) ACL 77 explain ${i}.`, `Model ${i}.`],
    )
  ).rows[0];
  theoryIds.push(q.id);
  await db.query(
    `insert into theory_marking_points (question_id, point_text, marks, display_order)
     values ($1, $2, 10, 1), ($1, $3, 10, 2)`,
    [q.id, `Point A ${i}`, `Point B ${i}`],
  );
  await db.query(
    `insert into exam_paper_questions (paper_id, question_id, display_order, source_number, marks)
     values ($1::uuid, $2::uuid, $3, $3, 20)`,
    [paper.id, q.id, i],
  );
}

async function seedAttempt(studentId, theoryMarksEach) {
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
    markingScheme: scheme4060,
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
       values ($1, $2::uuid, 'verify-127', $3::uuid, now())
       on conflict (attempt_question_id) do update set updated_at = now()`,
      [row.id, attempt.id, admin.id],
    );
    await db.query(`delete from theory_assessment_marks where attempt_question_id = $1`, [row.id]);
    await db.query(
      `insert into theory_assessment_marks (attempt_question_id, node_key, marks_awarded, updated_by, updated_at)
       values ($1, $2, $3, $4::uuid, now())`,
      [row.id, nodeKey, theoryMarksEach, admin.id],
    );
  }
  return attempt.id;
}

async function markReleased(attemptId, theoryAwarded, theoryMax) {
  const breakdown = (
    await db.query(`select public.attempt_marking_score_breakdown($1::uuid, $2::numeric, $3::numeric) as b`, [
      attemptId,
      theoryAwarded,
      theoryMax,
    ])
  ).rows[0].b;
  await db.query(
    `update theory_assessments
     set status = 'marked',
         awarded_total = $2,
         maximum_total = $3,
         percentage = ($4::jsonb->>'percentage')::numeric,
         score_breakdown = $4::jsonb,
         assessed_by = $5::uuid,
         assessed_at = now(),
         revision = revision + 1,
         updated_at = now()
     where attempt_id = $1`,
    [attemptId, theoryAwarded, theoryMax, JSON.stringify(breakdown), admin.id],
  );
  await db.query(`update exam_attempts set percentage = ($2::jsonb->>'percentage')::numeric where id = $1`, [
    attemptId,
    JSON.stringify(breakdown),
  ]);
  return breakdown;
}

const attemptA = await seedAttempt(studentA, 15);
console.log("attempt A (unreleased)", attemptA);

// Trusted path can still read helpers as postgres owner.
const trustedMax = (
  await db.query(`select public.theory_paper_structure_maximum($1::uuid) as m`, [attemptA])
).rows[0].m;
const trustedAwarded = (
  await db.query(`select public.theory_paper_awarded_total($1::uuid) as a`, [attemptA])
).rows[0].a;
assert(Number(trustedMax) === 80, `trusted max expected 80 got ${trustedMax}`);
assert(Number(trustedAwarded) === 60, `trusted awarded expected 60 got ${trustedAwarded}`);
console.log("trusted helpers OK", { trustedMax, trustedAwarded });

for (const [label, sql] of [
  ["structure_issue", `select public.theory_paper_structure_issue($1::uuid) as v`],
  ["structure_maximum", `select public.theory_paper_structure_maximum($1::uuid) as v`],
  ["awarded_total", `select public.theory_paper_awarded_total($1::uuid) as v`],
]) {
  const denied = await asUser(db, studentA, async (client) => {
    const { rows } = await client.query(sql, [attemptA]);
    return rows[0]?.v;
  });
  assert(denied.ok === false, `authenticated must fail calling ${label}`);
  console.log(`direct ${label} denied:`, denied.message.split("\n")[0]);
}

const unreleasedOwn = await asUser(db, studentA, async (client) => {
  const { rows } = await client.query(`select public.student_attempt_score_breakdown($1::uuid) as b`, [
    attemptA,
  ]);
  return rows[0]?.b;
});
assert(unreleasedOwn.ok === true, `own unreleased rpc failed: ${unreleasedOwn.message}`);
assert(unreleasedOwn.result == null, "unreleased theory score must stay hidden");
console.log("unreleased own → null OK");

const crossUnreleased = await asUser(db, studentB, async (client) => {
  const { rows } = await client.query(`select public.student_attempt_score_breakdown($1::uuid) as b`, [
    attemptA,
  ]);
  return rows[0]?.b;
});
assert(crossUnreleased.ok === false, "student B must not read student A attempt");
assert(
  /PRACTICE_NOT_FOUND/i.test(crossUnreleased.message),
  `expected PRACTICE_NOT_FOUND got ${crossUnreleased.message}`,
);
console.log("cross unreleased denied OK");

// 40/60 with theory 60/80 → 32 + 45 = 77%
const b77 = await markReleased(attemptA, 60, 80);
assert(Number(b77.percentage) === 77, `expected 77 got ${b77.percentage}`);
assert(Number(b77.rawPercentage) === 76.92, `raw expected 76.92 got ${b77.rawPercentage}`);
assert(Number(b77.components?.[0]?.contribution) === 32, "objective contribution 32");
assert(Number(b77.components?.[1]?.contribution) === 45, "theory contribution 45");
assert(Number(b77.components?.[1]?.attainable) === 80, "theory attainable 80");
assert(Number(b77.earned) === 100, "raw earned 100");
console.log("authorised marking saved 77%", b77.components);

const releasedOwn = await asUser(db, studentA, async (client) => {
  const { rows } = await client.query(`select public.student_attempt_score_breakdown($1::uuid) as b`, [
    attemptA,
  ]);
  return rows[0]?.b;
});
assert(releasedOwn.ok === true, `own released failed: ${releasedOwn.message}`);
assert(Number(releasedOwn.result?.percentage) === 77, "own released must show 77");
assert(releasedOwn.result?.components?.length === 2, "own released component lines");
console.log("student A sees own 77% OK");

const crossReleased = await asUser(db, studentB, async (client) => {
  const { rows } = await client.query(`select public.student_attempt_score_breakdown($1::uuid) as b`, [
    attemptA,
  ]);
  return rows[0]?.b;
});
assert(crossReleased.ok === false, "student B must not read A released breakdown");
assert(/PRACTICE_NOT_FOUND/i.test(crossReleased.message), "cross released must be PRACTICE_NOT_FOUND");
console.log("cross released denied OK");

// Second student: own released result only
const attemptB = await seedAttempt(studentB, 15);
const b77b = await markReleased(attemptB, 60, 80);
assert(Number(b77b.percentage) === 77, `B expected 77 got ${b77b.percentage}`);

const bSeesOwn = await asUser(db, studentB, async (client) => {
  const { rows } = await client.query(`select public.student_attempt_score_breakdown($1::uuid) as b`, [
    attemptB,
  ]);
  return rows[0]?.b;
});
assert(bSeesOwn.ok === true && Number(bSeesOwn.result?.percentage) === 77, "B must see own 77");

const aCannotSeeB = await asUser(db, studentA, async (client) => {
  const { rows } = await client.query(`select public.student_attempt_score_breakdown($1::uuid) as b`, [
    attemptB,
  ]);
  return rows[0]?.b;
});
assert(aCannotSeeB.ok === false && /PRACTICE_NOT_FOUND/i.test(aCannotSeeB.message), "A must not see B");

console.log(
  JSON.stringify({
    ok: true,
    paperId: paper.id,
    attemptA: { id: attemptA, percentage: 77 },
    attemptB: { id: attemptB, percentage: 77 },
    helpersInternal: true,
  }),
);

await db.end();
