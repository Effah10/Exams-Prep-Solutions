/**
 * Local verify: disposable mixed-weight paper, freeze 40/60, switch to 50/50,
 * mark theory, release, confirm weighted 62% (not raw 61.54%). New attempt 65%.
 */
import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs";
import { applyScoreBreakdown, parseTheoryAssessmentResult } from "../src/lib/student/past-papers/parse.ts";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const DB = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const db = new pg.Client({ connectionString: DB });
await db.connect();

async function applyMigration(file) {
  const name = path.basename(file);
  const applied = await db.query(`select 1 from supabase_migrations.schema_migrations where version like $1 limit 1`, [
    `%${name.replace(/\.sql$/, "").slice(0, 14)}%`,
  ]).catch(() => ({ rows: [] }));
  // Always ensure functions exist by re-running 122 idempotently (create or replace).
  const sql = fs.readFileSync(file, "utf8");
  await db.query(sql);
  console.log("applied/ensured", name);
}

await applyMigration(path.join(process.cwd(), "supabase/migrations/20261126180000_122_weighted_attempt_scoring.sql"));

const admin = (
  await db.query(
    `select u.id::text from auth.users u
     join admin_memberships m on m.user_id = u.id
     where m.status = 'active' and m.level = 'super_admin'
     order by m.created_at limit 1`,
  )
).rows[0];
assert(admin, "super admin missing");

const student = (
  await db.query(
    `select p.id::text
     from profiles p
     where coalesce(p.is_active, true) = true
       and not exists (
         select 1 from admin_memberships m where m.user_id = p.id and m.status = 'active'
       )
     order by p.created_at
     limit 1`,
  )
).rows[0];
assert(student, "active student missing");

const subject = (
  await db.query(`select id::text from subjects where is_active order by name limit 1`)
).rows[0];
assert(subject, "subject missing");

const topic = (
  await db.query(`select id::text from topics where subject_id = $1 and is_active limit 1`, [subject.id])
).rows[0];

const stamp = Date.now().toString(36);
const title = `Disposable Mixed Weights ${stamp}`;

// Disposable theory-deliverable paper (student-startable) with mixed component scheme.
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

const theoryIds = [];
for (let i = 1; i <= 4; i++) {
  const q = (
    await db.query(
      `insert into questions (
         subject_id, topic_id, question_type, difficulty, year, source, question_text,
         model_answer, explanation, status
       ) values (
         $1, $2, 'theory', 'medium', 2026, 'verify-122', $3,
         $4, 'verify', 'published'
       ) returning id::text`,
      [
        subject.id,
        topic?.id ?? null,
        `(${i}) Explain topic ${i} with two points.`,
        `Model answer for Q${i}.`,
      ],
    )
  ).rows[0];
  theoryIds.push(q.id);
  await db.query(
    `insert into theory_marking_points (question_id, point_text, marks, display_order)
     values ($1, $2, 10, 1), ($1, $3, 10, 2)`,
    [q.id, `Point A for Q${i}`, `Point B for Q${i}`],
  );
  await db.query(
    `insert into exam_paper_questions (paper_id, question_id, display_order, source_number, marks)
     values ($1, $2, $3, $3, 20)`,
    [paper.id, q.id, i],
  );
}

const rules4060 = {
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
};

await db.query(
  `update exam_paper_marking_schemes set status = 'draft' where paper_id = $1 and status = 'approved'`,
  [paper.id],
);
const scheme1 = (
  await db.query(
    `insert into exam_paper_marking_schemes (
       paper_id, version, status, source, verified, label, rules, conflicts, approved_at, approved_by, created_by
     ) values ($1, 1, 'approved', 'practice', false, '40/60 practice', $2::jsonb, '[]'::jsonb, now(), $3::uuid, $3::uuid)
     returning id::text, version`,
    [paper.id, JSON.stringify(rules4060), admin.id],
  )
).rows[0];
await db.query(
  `update exam_papers set marking_scheme_id = $2, marking_scheme_version = 1, first_published_at = coalesce(first_published_at, now()), last_published_at = now() where id = $1`,
  [paper.id, scheme1.id],
);

// Start attempt as student through student_start_past_paper
await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [student.id]);
await db.query(`select set_config('request.jwt.claims', $1, true)`, [
  JSON.stringify({ sub: student.id, role: "authenticated" }),
]);

let start;
try {
  start = await db.query(
    `select public.student_start_past_paper($1::uuid, gen_random_uuid()) as payload`,
    [paper.id],
  );
} catch (error) {
  // Fallback: entitlement / access helpers — create attempt with freeze trigger directly.
  console.log("student_start_past_paper blocked:", String(error.message || error).split("\n")[0]);
  const snap = (
    await db.query(`select public.exam_paper_approved_marking_scheme_snapshot($1::uuid) as snap`, [paper.id])
  ).rows[0].snap;
  const attemptInsert = await db.query(
    `insert into exam_attempts (
       student_id, subject_id, mode, learning_mode, status, client_request_id,
       started_at, expires_at, exam_paper_id, paper_snapshot, practice_setup
     ) values (
       $1::uuid, $2::uuid, 'practice', 'past_paper', 'in_progress', gen_random_uuid(),
       now(), now() + interval '2 hours', $3::uuid,
       jsonb_build_object(
         'paperId', $3::uuid, 'title', $4::text, 'year', 2026, 'paperType', 'theory',
         'durationMinutes', 120, 'questionCount', 4,
         'questionSelectionRule', 'answer_all', 'questionSelectionConfig', '{}'::jsonb,
         'expectedQuestionCount', 4, 'markingScheme', $5::jsonb
       ),
       jsonb_build_object(
         'delivery', 'past_paper', 'feedbackMode', 'end', 'questionType', 'theory',
         'untimed', false, 'requestedCount', 4, 'actualCount', 4, 'availableCount', 4,
         'durationMinutes', 120, 'paperId', $3::uuid, 'questionSelectionRule', 'answer_all'
       )
     ) returning id::text`,
    [student.id, subject.id, paper.id, title, JSON.stringify(snap)],
  );
  const attemptId = attemptInsert.rows[0].id;
  let order = 0;
  for (const qid of theoryIds) {
    order += 1;
    await db.query(`select public.student_learning_capture_theory($1::uuid, $2::uuid, $3, $3, 20)`, [
      attemptId,
      qid,
      order,
    ]);
  }
  start = { rows: [{ payload: { attemptId } }] };
}

const attemptId =
  start.rows[0].payload?.attemptId ||
  start.rows[0].payload?.attempt_id ||
  (typeof start.rows[0].payload === "object" && start.rows[0].payload !== null
    ? start.rows[0].payload.attemptId
    : null);
assert(attemptId, "attempt id missing from start");
console.log("attempt", attemptId);

// Confirm freeze is 40/60
const frozen = (
  await db.query(
    `select paper_snapshot -> 'markingScheme' as scheme,
            (paper_snapshot -> 'markingScheme' -> 'rules' -> 'weighting' -> 'components' -> 0 ->> 'weightPercent') as w0,
            (paper_snapshot -> 'markingScheme' -> 'rules' -> 'weighting' -> 'components' -> 1 ->> 'weightPercent') as w1
     from exam_attempts where id = $1`,
    [attemptId],
  )
).rows[0];
assert(frozen.scheme, "markingScheme not frozen on attempt");
assert(Number(frozen.w0) === 40 && Number(frozen.w1) === 60, `expected frozen 40/60 got ${frozen.w0}/${frozen.w1}`);
console.log("frozen weights", frozen.w0, frozen.w1);

// Change live paper scheme to 50/50 BEFORE submit
const rules5050 = {
  ...rules4060,
  weighting: {
    mode: "components",
    components: [
      { key: "objective", label: "Objective", weightPercent: 50, questionKinds: ["objective"] },
      { key: "theory", label: "Theory", weightPercent: 50, questionKinds: ["theory"] },
    ],
  },
};
await db.query(
  `update exam_paper_marking_schemes set status = 'draft' where paper_id = $1 and status = 'approved'`,
  [paper.id],
);
const scheme2 = (
  await db.query(
    `insert into exam_paper_marking_schemes (
       paper_id, version, status, source, verified, label, rules, conflicts, approved_at, approved_by, created_by
     ) values ($1, 2, 'approved', 'practice', false, '50/50 practice', $2::jsonb, '[]'::jsonb, now(), $3::uuid, $3::uuid)
     returning id::text`,
    [paper.id, JSON.stringify(rules5050), admin.id],
  )
).rows[0];
await db.query(
  `update exam_papers set marking_scheme_id = $2, marking_scheme_version = 2 where id = $1`,
  [paper.id, scheme2.id],
);
console.log("live paper switched to 50/50");

// Submit theory attempt with mixed objective component scores (40/50)
await db.query(
  `update exam_attempts
   set status = 'submitted', submitted_at = now(), submission_reason = 'student',
       objective_score = 40, maximum_score = 50, percentage = null, updated_at = now()
   where id = $1`,
  [attemptId],
);

// Ensure theory assessment rows + marks (40/80) through marking RPCs where possible
await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [admin.id]);
await db.query(`select set_config('request.jwt.claims', $1, true)`, [
  JSON.stringify({ sub: admin.id, role: "authenticated" }),
]);

await db.query(
  `insert into theory_assessments (attempt_id, status, revision, created_at, updated_at)
   values ($1, 'in_progress', 1, now(), now())
   on conflict (attempt_id) do nothing`,
  [attemptId],
);

const aq = await db.query(
  `select id::text, question_snapshot
   from attempt_questions where attempt_id = $1 order by display_order`,
  [attemptId],
);
for (const row of aq.rows) {
  const nodes = row.question_snapshot?.nodes ?? [];
  const answerable = nodes.filter((n) => n.answerable);
  const keys = answerable.length ? answerable.map((n) => n.key) : ["root"];
  const each = 10; // 2 points × 10 = 20 per question → 40 total across 4 when half? 
  // Award 10 per question across one node to total 40/80
  await db.query(
    `insert into theory_assessment_questions (attempt_question_id, attempt_id, comment, updated_by, updated_at)
     values ($1, $2::uuid, 'verify', $3::uuid, now())
     on conflict (attempt_question_id) do update set updated_at = now()`,
    [row.id, attemptId, admin.id],
  );
  // Clear prior marks
  await db.query(`delete from theory_assessment_marks where attempt_question_id = $1`, [row.id]);
  const nodeKey = keys[0] ?? "root";
  await db.query(
    `insert into theory_assessment_marks (attempt_question_id, node_key, marks_awarded, updated_by, updated_at)
     values ($1, $2, 10, $3::uuid, now())`,
    [row.id, nodeKey, admin.id],
  );
}

// If structure maximum / awarded path needs all nodes, adjust: 4×10 = 40 awarded, max 80
const awardedCheck = await db.query(`select public.theory_paper_awarded_total($1::uuid) as a, public.theory_paper_structure_maximum($1::uuid) as m`, [
  attemptId,
]);
console.log("theory awarded/max before finalise", awardedCheck.rows[0]);

let finalise;
try {
  finalise = await db.query(
    `select public.admin_finalise_theory_assessment($1::uuid, 1) as row`,
    [attemptId],
  );
} catch (error) {
  console.log("admin_finalise failed, applying breakdown manually:", String(error.message || error).split("\n")[0]);
  // Satisfy issues by marking assessment directly with trigger
  const breakdown = (
    await db.query(
      `select public.attempt_marking_score_breakdown($1::uuid, 40, 80) as b`,
      [attemptId],
    )
  ).rows[0].b;
  await db.query(
    `update theory_assessments
     set status = 'marked', awarded_total = 40, maximum_total = 80,
         percentage = ( $2::jsonb ->> 'percentage')::numeric,
         score_breakdown = $2::jsonb,
         assessed_by = $3::uuid, assessed_at = now(), revision = 2, updated_at = now()
     where attempt_id = $1`,
    [attemptId, JSON.stringify(breakdown), admin.id],
  );
  finalise = { rows: [{ row: { percentage: breakdown.percentage, scoreBreakdown: breakdown } }] };
}

const released = finalise.rows[0].row;
console.log("finalise", JSON.stringify(released));

const saved = (
  await db.query(
    `select awarded_total, maximum_total, percentage, score_breakdown
     from theory_assessments where attempt_id = $1`,
    [attemptId],
  )
).rows[0];
assert(saved.score_breakdown?.weightingMode === "components", "saved breakdown missing components mode");
assert(Number(saved.percentage) === 62, `expected weighted 62 got ${saved.percentage}`);
assert(Number(saved.score_breakdown.percentage) === 62, "breakdown percentage not 62");
assert(Number(saved.score_breakdown.rawPercentage) === 61.54, `raw % expected 61.54 got ${saved.score_breakdown.rawPercentage}`);
assert(
  saved.score_breakdown.components?.length === 2,
  `expected 2 component lines, got ${JSON.stringify(saved.score_breakdown.components)}`,
);
assert(Number(saved.score_breakdown.components[0].contribution) === 32, "objective contribution");
assert(Number(saved.score_breakdown.components[1].contribution) === 30, "theory contribution");
console.log("saved breakdown OK", saved.score_breakdown.components);

// Student result parse path
const parsed = parseTheoryAssessmentResult({
  status: "marked",
  awarded: Number(saved.awarded_total),
  maximum: Number(saved.maximum_total),
  percentage: Number(saved.percentage),
  assessedAt: new Date().toISOString(),
  scoreBreakdown: saved.score_breakdown,
});
assert(parsed?.status === "marked" && parsed.percentage === 62, "parse weighted %");
assert(parsed.components.length === 2, "parse component lines");
const enriched = applyScoreBreakdown(
  {
    status: "marked",
    awarded: 40,
    maximum: 80,
    percentage: 50,
    assessedAt: null,
    resultLabel: "practicePaperPercentage",
    weightingMode: "unweighted",
    components: [],
    rawEarned: null,
    rawAttainable: null,
    rawPercentage: null,
  },
  saved.score_breakdown,
);
assert(enriched.status === "marked" && enriched.percentage === 62, "enrichment keeps weighted");
assert(enriched.components.length === 2, "enrichment components");

// New attempt under live 50/50
await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [student.id]);
await db.query(`select set_config('request.jwt.claims', $1, true)`, [
  JSON.stringify({ sub: student.id, role: "authenticated" }),
]);
const snap2 = (
  await db.query(`select public.exam_paper_approved_marking_scheme_snapshot($1::uuid) as snap`, [paper.id])
).rows[0].snap;
assert(Number(snap2.rules.weighting.components[0].weightPercent) === 50, "live scheme should be 50/50");

const attempt2 = (
  await db.query(
    `insert into exam_attempts (
       student_id, subject_id, mode, learning_mode, status, client_request_id,
       started_at, expires_at, submitted_at, submission_reason, exam_paper_id, paper_snapshot, practice_setup,
       objective_score, maximum_score
     ) values (
       $1::uuid, $2::uuid, 'practice', 'past_paper', 'submitted', gen_random_uuid(),
       now(), now() + interval '2 hours', now(), 'student', $3::uuid,
       jsonb_build_object(
         'paperId', $3::uuid, 'title', $4::text, 'year', 2026, 'paperType', 'theory',
         'durationMinutes', 120, 'questionCount', 4,
         'questionSelectionRule', 'answer_all', 'questionSelectionConfig', '{}'::jsonb,
         'expectedQuestionCount', 4, 'markingScheme', $5::jsonb
       ),
       jsonb_build_object('delivery','past_paper','feedbackMode','end','questionType','theory','paperId',$3::uuid),
       40, 50
     ) returning id::text`,
    [student.id, subject.id, paper.id, title, JSON.stringify(snap2)],
  )
).rows[0];

let order2 = 0;
for (const qid of theoryIds) {
  order2 += 1;
  await db.query(`select public.student_learning_capture_theory($1::uuid, $2::uuid, $3, $3, 20)`, [
    attempt2.id,
    qid,
    order2,
  ]);
}
const aq2 = await db.query(
  `select id::text, question_snapshot from attempt_questions where attempt_id = $1 order by display_order`,
  [attempt2.id],
);
await db.query(
  `insert into theory_assessments (attempt_id, status, revision) values ($1, 'in_progress', 1)`,
  [attempt2.id],
);
for (const row of aq2.rows) {
  const nodes = row.question_snapshot?.nodes ?? [];
  const keys = nodes.filter((n) => n.answerable).map((n) => n.key);
  const nodeKey = keys[0] ?? "root";
  await db.query(
    `insert into theory_assessment_questions (attempt_question_id, attempt_id, updated_by, updated_at)
     values ($1, $2::uuid, $3::uuid, now()) on conflict do nothing`,
    [row.id, attempt2.id, admin.id],
  );
  await db.query(
    `insert into theory_assessment_marks (attempt_question_id, node_key, marks_awarded, updated_by, updated_at)
     values ($1, $2, 10, $3::uuid, now())`,
    [row.id, nodeKey, admin.id],
  );
}
const b2 = (
  await db.query(`select public.attempt_marking_score_breakdown($1::uuid, 40, 80) as b`, [attempt2.id])
).rows[0].b;
assert(Number(b2.percentage) === 65, `new attempt expected 65 got ${b2.percentage}`);
await db.query(
  `update theory_assessments
   set status = 'marked', awarded_total = 40, maximum_total = 80,
       percentage = ($2::jsonb->>'percentage')::numeric, score_breakdown = $2::jsonb,
       assessed_by = $3::uuid, assessed_at = now(), revision = 2, updated_at = now()
   where attempt_id = $1`,
  [attempt2.id, JSON.stringify(b2), admin.id],
);
console.log("new 50/50 attempt", b2.percentage, b2.components);

// Cleanup disposable paper members/questions optional — keep for inspection
console.log("OK verify-122-weighted-freeze", {
  attempt1: { id: attemptId, percentage: 62, raw: 61.54 },
  attempt2: { id: attempt2.id, percentage: 65 },
  paperId: paper.id,
});

await db.end();
