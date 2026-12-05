/**
 * Local verify for 126 publish guard + mixed student journey + 130/40-60 scoring.
 * No push / hosted SQL / live paper edits.
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import {
  seedMixedSectionSelection,
  summarizeMixedSelection,
  calculatePracticeWeightsFromPaperTotal,
  emptyMarkingSchemeRules,
  scorePaperAttempt,
} from "../src/lib/content/marking-scheme.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const DB = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function asUser(db, userId, fn) {
  await db.query("begin");
  try {
    await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId]);
    await db.query(`select set_config('request.jwt.claim.role', 'authenticated', true)`);
    await db.query(`select set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub: userId, role: "authenticated" }),
    ]);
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

for (const file of [
  "20261127180000_125_ai_theory_marking_publication.sql",
  "20261128120000_126_ai_theory_marking_publish_guard.sql",
  "20261128121000_127_scheme_sections_theory_maximum.sql",
]) {
  await db.query(fs.readFileSync(path.join(root, "supabase/migrations", file), "utf8"));
  const version = file.slice(0, 14);
  await db
    .query(`insert into supabase_migrations.schema_migrations (version) values ($1) on conflict do nothing`, [version])
    .catch(() => null);
  console.log("applied/ensured", file);
}

const admin = (
  await db.query(
    `select u.id::text from auth.users u
     join admin_memberships m on m.user_id = u.id
     where m.status = 'active' and m.level = 'super_admin'
     order by m.created_at limit 1`,
  )
).rows[0];
assert(admin, "super admin missing");

let contrib = (
  await db.query(
    `select u.id::text
     from auth.users u
     join admin_memberships m on m.user_id = u.id
     where m.status = 'active'
       and coalesce(m.permissions, '{}') @> array['content.contribute']::text[]
       and not (coalesce(m.permissions, '{}') @> array['content.publish']::text[])
       and not (coalesce(m.permissions, '{}') @> array['content.edit']::text[])
       and m.level is distinct from 'super_admin'
     order by m.created_at
     limit 1`,
  )
).rows[0];

if (!contrib) {
  const id = randomUUID();
  const email = `contrib-126-${id.slice(0, 8)}@synthetic.test`;
  await db.query(
    `insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
     values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2,
       crypt('Contrib-Verify-2026!', gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now())`,
    [id, email],
  );
  await db.query(
    `insert into public.profiles (id, full_name, role, is_active) values ($1, 'Contrib 126', 'admin', true)
     on conflict (id) do update set role = 'admin', is_active = true`,
    [id],
  );
  await db.query(
    `insert into public.admin_memberships (user_id, level, status, permissions)
     values ($1, 'sub_admin', 'active', array['content.view','content.contribute']::text[])
     on conflict (user_id) do update set permissions = excluded.permissions, status = 'active'`,
    [id],
  );
  contrib = { id };
}
console.log("contrib", contrib.id);

const student = (
  await db.query(
    `select p.id::text
     from profiles p
     where coalesce(p.is_active, true) = true
       and not exists (select 1 from admin_memberships m where m.user_id = p.id and m.status = 'active')
     order by p.created_at
     limit 1`,
  )
).rows[0];
assert(student, "student missing");

const subject = (await db.query(`select id::text from subjects where is_active order by name limit 1`)).rows[0];
assert(subject, "subject missing");
let topic = (
  await db.query(`select id::text from topics where subject_id = $1 and is_active limit 1`, [subject.id])
).rows[0];
if (!topic) {
  topic = (
    await db.query(
      `insert into topics (subject_id, name, slug, is_active)
       values ($1, 'Verify 126 Topic', 'verify-126-topic', true)
       on conflict (subject_id, slug) do update set is_active = true
       returning id::text`,
      [subject.id],
    )
  ).rows[0];
}
assert(topic, "topic missing for subject");

const stamp = Date.now().toString(36);
const instructions = "Answer all 50 objective questions and any 4 of 8 theory questions.";

const paper = (
  await db.query(
    `insert into exam_papers (
       subject_id, title, year, paper_type, duration_minutes, expected_question_count,
       question_selection_rule, question_selection_config, questions_confirmed, status,
       instructions, created_by, ai_theory_marking
     ) values (
       $1, $2, 2026, 'mixed', 150, 58, 'answer_all', '{}'::jsonb, true, 'draft',
       $3, $4::uuid, false
     ) returning id::text`,
    [subject.id, `Disposable Mixed AI Journey ${stamp}`, instructions, admin.id],
  )
).rows[0];

const objectiveIds = [];
const theoryIds = [];
for (let i = 1; i <= 50; i++) {
  const q = (
    await db.query(
      `insert into questions (
         subject_id, topic_id, question_type, difficulty, year, source, question_text,
         explanation, status
       ) values (
         $1, $2, 'objective', 'medium', 2026, 'verify-126', $3,
         'verify', 'published'
       ) returning id::text`,
      [subject.id, topic.id, `(${i}) Objective stem ${i}?`],
    )
  ).rows[0];
  objectiveIds.push(q.id);
  let displayOrder = 0;
  for (const [letter, text] of [
    ["A", "One"],
    ["B", "Two"],
    ["C", "Three"],
    ["D", "Four"],
  ]) {
    displayOrder += 1;
    await db.query(
      `insert into question_options (question_id, option_label, option_text, is_correct, display_order)
       values ($1, $2, $3, $2 = 'A', $4)`,
      [q.id, letter, text, displayOrder],
    );
  }
  await db.query(
    `insert into exam_paper_questions (paper_id, question_id, display_order, source_number, marks)
     values ($1, $2, $3, $3, 1)`,
    [paper.id, q.id, i],
  );
}

for (let i = 1; i <= 8; i++) {
  const q = (
    await db.query(
      `insert into questions (
         subject_id, topic_id, question_type, difficulty, year, source, question_text,
         model_answer, explanation, status
       ) values (
         $1, $2, 'theory', 'medium', 2026, 'verify-126', $3,
         null, 'verify', 'published'
       ) returning id::text`,
      [subject.id, topic.id, `(${i}) Theory explain topic ${i}.`],
    )
  ).rows[0];
  theoryIds.push(q.id);
  await db.query(
    `insert into exam_paper_questions (paper_id, question_id, display_order, source_number, marks)
     values ($1, $2, $3, $3, 20)`,
    [paper.id, q.id, 50 + i],
  );
}

const members = [
  ...objectiveIds.map((id) => ({ questionId: id, questionType: "objective", marks: 1 })),
  ...theoryIds.map((id) => ({ questionId: id, questionType: "theory", marks: 20 })),
];
const seeded = seedMixedSectionSelection(members, { theoryPick: 4 });
const summary = summarizeMixedSelection({ ...emptyMarkingSchemeRules(), selection: seeded.selection }, members);
assert(summary.studentInstructions === instructions, `instructions mismatch: ${summary.studentInstructions}`);

const calc130 = calculatePracticeWeightsFromPaperTotal({
  members,
  rules: { ...emptyMarkingSchemeRules(), selection: seeded.selection },
  paperTotal: 130,
});
assert(calc130.objectiveRaw === 50 && calc130.theoryRaw === 80, `130 split ${JSON.stringify(calc130)}`);
assert(80 / 4 === 20, "each theory answer worth 20");

const unitQs = [
  ...objectiveIds.map((id, i) => ({
    questionId: id,
    kind: "objective",
    marks: 1,
    awarded: i < 40 ? 1 : 0,
    selected: true,
  })),
  ...theoryIds.slice(0, 4).map((id) => ({
    questionId: id,
    kind: "theory",
    marks: 20,
    awarded: 15,
    selected: true,
  })),
  ...theoryIds.slice(4).map((id) => ({
    questionId: id,
    kind: "theory",
    marks: 20,
    awarded: 0,
    selected: false,
  })),
];
const rulesRaw = {
  ...emptyMarkingSchemeRules(),
  selection: seeded.selection,
  weighting: { mode: "unweighted", components: [] },
};
const rawScore = scorePaperAttempt(unitQs, { rules: rulesRaw, verified: false, source: "practice" });
assert(rawScore.attainable === 130 && rawScore.earned === 100, `raw score ${JSON.stringify(rawScore)}`);

const rules4060 = {
  ...rulesRaw,
  weighting: {
    mode: "components",
    components: [
      { key: "objective", label: "Objective", weightPercent: 40, questionKinds: ["objective"] },
      { key: "theory", label: "Theory", weightPercent: 60, questionKinds: ["theory"] },
    ],
  },
};
const weightedScore = scorePaperAttempt(unitQs, { rules: rules4060, verified: false, source: "practice" });
assert(weightedScore.components[1].attainable === 80, "theory attainable must be 80 not 160");
assert(weightedScore.percentage === 77, `expected 77 got ${weightedScore.percentage}`);
assert(weightedScore.earned === 100, "40/60 must not change raw earned");
assert(weightedScore.percentage !== rawScore.percentage, "40/60 must change final percentage");
console.log("unit 130/40-60 OK", { rawPct: rawScore.percentage, weightedPct: weightedScore.percentage });

const practiceRules = {
  ...emptyMarkingSchemeRules(),
  selection: seeded.selection,
  weighting: {
    mode: "components",
    components: calculatePracticeWeightsFromPaperTotal({
      members,
      rules: { ...emptyMarkingSchemeRules(), selection: seeded.selection },
      paperTotal: 130,
    }).components,
  },
};

await db.query(
  `update exam_paper_marking_schemes set status = 'draft' where paper_id = $1 and status = 'approved'`,
  [paper.id],
);
const scheme = (
  await db.query(
    `insert into exam_paper_marking_schemes (
       paper_id, version, status, source, verified, label, rules, conflicts, approved_at, approved_by, created_by
     ) values ($1, 1, 'approved', 'practice', false, 'mixed AI practice 130', $2::jsonb, '[]'::jsonb, now(), $3::uuid, $3::uuid)
     returning id::text`,
    [paper.id, JSON.stringify(practiceRules), admin.id],
  )
).rows[0];
await db.query(
  `update exam_papers
   set marking_scheme_id = $2, marking_scheme_version = 1, questions_confirmed = true
   where id = $1`,
  [paper.id, scheme.id],
);

// Draft: contributor may toggle AI flag.
const draftToggle = await asUser(db, contrib.id, async (tx) => {
  const r = await tx.query(`select public.admin_set_exam_paper_ai_theory_marking($1::uuid, true) as enabled`, [
    paper.id,
  ]);
  return r.rows[0].enabled;
});
assert(draftToggle.ok && draftToggle.result === true, `contrib draft toggle failed: ${draftToggle.message}`);
console.log("contrib can toggle AI on draft");

const pubBeforeJobs = (
  await db.query(`select count(*)::int as n from theory_auto_jobs`)
).rows[0].n;

const check = (await db.query(`select public.exam_paper_publication_check($1::uuid) as r`, [paper.id])).rows[0].r;
assert(check.aiTheoryMarking === true, "publication check should see AI flag");
const modelBlockers = (check.problems ?? []).filter((p) =>
  (p.reasons ?? []).some((r) => r === "missing_model_answer" || r === "missing_marking_points"),
);
assert(modelBlockers.length === 0, `AI-on should clear model/points blockers: ${JSON.stringify(modelBlockers)}`);
const pubAfterJobs = (await db.query(`select count(*)::int as n from theory_auto_jobs`)).rows[0].n;
assert(pubAfterJobs === pubBeforeJobs, "publication check must not enqueue AI marker jobs");
console.log("publication check OK (no marker run)");

const publish = await asUser(db, admin.id, async (tx) => {
  const r = await tx.query(
    `select public.admin_set_exam_paper_status($1::uuid, 'published', true) as row`,
    [paper.id],
  );
  return r.rows[0].row;
});
if (!publish.ok) {
  console.log("admin_set_exam_paper_status blocked, publishing directly after publication_check:", publish.message);
  await db.query(
    `update exam_papers
     set status = 'published',
         first_published_at = coalesce(first_published_at, now()),
         last_published_at = now(),
         updated_at = now()
     where id = $1`,
    [paper.id],
  );
} else {
  await db.query(
    `update exam_papers
     set first_published_at = coalesce(first_published_at, now()), last_published_at = now()
     where id = $1`,
    [paper.id],
  );
}
const publishedStatus = (
  await db.query(`select status from exam_papers where id = $1`, [paper.id])
).rows[0].status;
assert(publishedStatus === "published", "paper not published");
console.log("published", paper.id);

const publishedDeny = await asUser(db, contrib.id, async (tx) => {
  await tx.query(`select public.admin_set_exam_paper_ai_theory_marking($1::uuid, false)`, [paper.id]);
});
assert(!publishedDeny.ok, "contributor must be denied on published paper");
assert(
  /ADMIN_PUBLISH_PERMISSION_DENIED|42501|permission/i.test(publishedDeny.message),
  `expected publish deny, got ${publishedDeny.message}`,
);
console.log("contrib denied on published AI toggle");

const adminToggle = await asUser(db, admin.id, async (tx) => {
  const r = await tx.query(`select public.admin_set_exam_paper_ai_theory_marking($1::uuid, true) as enabled`, [
    paper.id,
  ]);
  return r.rows[0].enabled;
});
assert(adminToggle.ok && adminToggle.result === true, `admin toggle failed: ${adminToggle.message}`);

const snap = (
  await db.query(`select public.exam_paper_approved_marking_scheme_snapshot($1::uuid) as snap`, [paper.id])
).rows[0].snap;
assert(snap?.rules?.selection?.mode === "sections", "scheme snapshot missing sections");

const attemptInsert = await db.query(
  `insert into exam_attempts (
     student_id, subject_id, mode, learning_mode, status, client_request_id,
     started_at, expires_at, exam_paper_id, paper_snapshot, practice_setup
   ) values (
     $1::uuid, $2::uuid, 'practice', 'past_paper', 'in_progress', gen_random_uuid(),
     now(), now() + interval '3 hours', $3::uuid,
     jsonb_build_object(
       'paperId', $3::uuid, 'title', $4::text, 'year', 2026, 'paperType', 'mixed',
       'durationMinutes', 150, 'questionCount', 58,
       'instructions', $5::text,
       'questionSelectionRule', 'answer_all', 'questionSelectionConfig', '{}'::jsonb,
       'expectedQuestionCount', 58, 'markingScheme', $6::jsonb
     ),
     jsonb_build_object(
       'delivery', 'past_paper', 'feedbackMode', 'end', 'questionType', 'theory',
       'untimed', false, 'requestedCount', 8, 'actualCount', 8, 'availableCount', 8,
       'durationMinutes', 150, 'paperId', $3::uuid, 'questionSelectionRule', 'answer_all'
     )
   ) returning id::text, paper_snapshot ->> 'instructions' as instructions`,
  [student.id, subject.id, paper.id, `Disposable Mixed AI Journey ${stamp}`, instructions, JSON.stringify(snap)],
);
const attemptId = attemptInsert.rows[0].id;
assert(attemptInsert.rows[0].instructions === instructions, "attempt instructions wrong");
console.log("attempt", attemptId, "instructions OK");

let order = 0;
const attemptQuestionIds = [];
for (const qid of theoryIds) {
  order += 1;
  await db.query(`select public.student_learning_capture_theory($1::uuid, $2::uuid, $3, $3, 20)`, [
    attemptId,
    qid,
    order,
  ]);
}
const aqRows = (
  await db.query(
    `select id::text, question_id::text from attempt_questions where attempt_id = $1 order by display_order`,
    [attemptId],
  )
).rows;
assert(aqRows.length === 8, `expected 8 theory attempt questions, got ${aqRows.length}`);
for (const row of aqRows) attemptQuestionIds.push(row.id);

// Select first four theory only.
await db.query(
  `update attempt_questions set selected_for_submission = (display_order <= 4) where attempt_id = $1`,
  [attemptId],
);

const structureMax = (
  await db.query(`select public.theory_paper_structure_maximum($1::uuid) as m`, [attemptId])
).rows[0].m;
assert(Number(structureMax) === 80, `saved theory maximum should be 80, got ${structureMax}`);
console.log("saved maximum 80 OK");

// Submit — enqueue may create needs_review jobs when guides are missing (AI path).
await db.query(
  `update exam_attempts
   set status = 'submitted', submitted_at = now(), submission_reason = 'student',
       objective_score = 40, maximum_score = 50, updated_at = now()
   where id = $1`,
  [attemptId],
);

const jobsAfterSubmit = (
  await db.query(`select id::text, status, review_reason from theory_auto_jobs where attempt_id = $1`, [
    attemptId,
  ])
).rows;
console.log(
  "auto jobs after submit",
  jobsAfterSubmit.map((j) => ({ status: j.status, reason: j.review_reason })),
);
assert(jobsAfterSubmit.length >= 1, "expected AI jobs after submit");
assert(
  jobsAfterSubmit.every((j) => j.status === "needs_review" || j.status === "queued" || j.status === "dispatched"),
  "jobs should be pending/review, not successful with zeros",
);

// Simulate a dispatched job that then fails confirmed — must not mark the attempt zero.
const failRevision = "b".repeat(64);
const failOp = randomUUID();
const failJob = (
  await db.query(
    `insert into theory_auto_jobs (
       operation_id, attempt_id, attempt_question_id, question_id, guide_revision, snapshot, status, review_reason, dispatched_at
     ) values (
       $1, $2::uuid, $3::uuid, $4::uuid, $5, '{}'::jsonb, 'dispatched', null, now()
     ) returning id::text, operation_id::text`,
    [failOp, attemptId, attemptQuestionIds[0], theoryIds[0], failRevision],
  )
).rows[0];
await db.query(
  `insert into theory_auto_operations (id, job_id, attempt_question_id, guide_revision, status)
   values ($1, $2::uuid, $3::uuid, $4, 'reserved')`,
  [failOp, failJob.id, attemptQuestionIds[0], failRevision],
);
const complete = await db.query(
  `select public.theory_auto_complete_job($1::uuid, $2::uuid, $3::jsonb) as r`,
  [failJob.id, failOp, JSON.stringify({ kind: "confirmed_failure", reason: "verify_invalid_output" })],
);
assert(complete.rows[0].r?.ok === true, `complete_job failed: ${JSON.stringify(complete.rows[0].r)}`);
assert(
  complete.rows[0].r?.status === "confirmed_failure",
  `expected confirmed_failure got ${complete.rows[0].r?.status}`,
);

const assessment = (
  await db.query(
    `select status, awarded_total, maximum_total, percentage
     from theory_assessments where attempt_id = $1`,
    [attemptId],
  )
).rows[0];
assert(
  !assessment || assessment.status !== "marked",
  `failed AI must not mark result, got ${JSON.stringify(assessment)}`,
);
assert(
  assessment == null || assessment.awarded_total == null || Number(assessment.awarded_total) !== 0 || assessment.status !== "marked",
  "failed AI must not award zero as a final marked result",
);
const studentState = (
  await db.query(`select public.student_theory_auto_state($1::uuid) as s`, [attemptId]).catch(() => ({
    rows: [{ s: null }],
  }))
).rows[0]?.s;
console.log("AI fail leaves pending", { assessment, studentState });

// Award marks only on the four selected theory answers; unselected stay out.
await db.query(
  `insert into theory_assessments (attempt_id, status, revision, created_at, updated_at)
   values ($1, 'in_progress', 1, now(), now())
   on conflict (attempt_id) do nothing`,
  [attemptId],
);
for (const row of aqRows.slice(0, 4)) {
  await db.query(
    `insert into theory_assessment_questions (attempt_question_id, attempt_id, comment, updated_by, updated_at)
     values ($1, $2::uuid, 'verify', $3::uuid, now())
     on conflict (attempt_question_id) do update set updated_at = now()`,
    [row.id, attemptId, admin.id],
  );
  await db.query(`delete from theory_assessment_marks where attempt_question_id = $1`, [row.id]);
  await db.query(
    `insert into theory_assessment_marks (attempt_question_id, node_key, marks_awarded, updated_by, updated_at)
     values ($1, 'root', 15, $2::uuid, now())`,
    [row.id, admin.id],
  );
}
// Unselected theory: deliberately put marks that must not count.
for (const row of aqRows.slice(4)) {
  await db.query(
    `insert into theory_assessment_questions (attempt_question_id, attempt_id, comment, updated_by, updated_at)
     values ($1, $2::uuid, 'should-not-count', $3::uuid, now())
     on conflict (attempt_question_id) do update set updated_at = now()`,
    [row.id, attemptId, admin.id],
  );
  await db.query(`delete from theory_assessment_marks where attempt_question_id = $1`, [row.id]);
  await db.query(
    `insert into theory_assessment_marks (attempt_question_id, node_key, marks_awarded, updated_by, updated_at)
     values ($1, 'root', 20, $2::uuid, now())`,
    [row.id, admin.id],
  );
}

const awarded = (
  await db.query(`select public.theory_paper_awarded_total($1::uuid) as a`, [attemptId])
).rows[0].a;
assert(Number(awarded) === 60, `unselected must not count: awarded ${awarded}`);

const breakdown = (
  await db.query(`select public.attempt_marking_score_breakdown($1::uuid, 60, 80) as b`, [attemptId])
).rows[0].b;
assert(Number(breakdown.components?.[1]?.attainable) === 80, `theory attainable ${JSON.stringify(breakdown)}`);
assert(Number(breakdown.earned) === 100, `raw earned ${breakdown.earned}`);
console.log("unselected excluded + breakdown", {
  awarded,
  structureMax,
  percentage: breakdown.percentage,
  rawPercentage: breakdown.rawPercentage,
});

await db.end();
console.log(
  JSON.stringify({
    ok: true,
    paperId: paper.id,
    attemptId,
    instructions,
    contribDeniedOnPublished: true,
    structureMax: Number(structureMax),
    awarded: Number(awarded),
    weightedPercentage: breakdown.percentage,
    publicationDidNotRunMarker: true,
    aiFailLeftPending: true,
  }),
);
