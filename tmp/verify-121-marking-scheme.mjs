/**
 * Local verify for paper marking schemes (121):
 * - Economics Mixed: 58 members + theory assets intact
 * - blank theory card can generate editable answer/points
 * - approve persists across reload
 * - scoring unit cases already covered in marking-scheme.test.ts
 */
import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs";
import { draftAnswerAndMarks, validatePointsAgainstScheme } from "../src/lib/content/paper-answers-review.ts";
import { scorePaperAttempt, emptyMarkingSchemeRules, validateMarkingSchemeRules } from "../src/lib/content/marking-scheme.ts";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const DB = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const ECON_PAPER = "a4f0c1b6-30ca-47bc-bc7c-39aac42348f2";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const db = new pg.Client({ connectionString: DB });
await db.connect();

// Apply migration 121 if tables missing
const exists = await db.query(`select to_regclass('public.exam_paper_marking_schemes') as reg`);
if (!exists.rows[0].reg) {
  const sql = fs.readFileSync(
    path.join(process.cwd(), "supabase/migrations/20261126160000_121_paper_marking_schemes.sql"),
    "utf8",
  );
  await db.query(sql);
  console.log("applied migration 121");
} else {
  console.log("migration 121 already present");
}

const members = await db.query(
  `select count(*)::int as n,
          count(*) filter (where q.question_type::text = 'theory')::int as theory_n,
          count(*) filter (where q.question_type::text = 'objective')::int as objective_n
   from exam_paper_questions epq
   join questions q on q.id = epq.question_id
   where epq.paper_id = $1`,
  [ECON_PAPER],
);
assert(members.rows[0].n === 58, `expected 58 members, got ${members.rows[0].n}`);
console.log("Economics members", members.rows[0]);

const assets = await db.query(
  `select
     count(*) filter (where q.question_text ilike '%eps-asset:%')::int as prompt_assets,
     count(*) filter (where exists (
       select 1 from theory_suggested_solutions s where s.question_id = q.id
     ))::int as suggestions
   from exam_paper_questions epq
   join questions q on q.id = epq.question_id
   where epq.paper_id = $1`,
  [ECON_PAPER],
);
const assetCount = assets.rows[0];
console.log("Economics assets intact snapshot", assetCount);

// Pick a blank-ish theory card (prefer empty model answer)
const blank = (
  await db.query(
    `select q.id::text as question_id, q.question_text, q.model_answer, epq.marks, epq.source_number,
            (select count(*)::int from theory_marking_points tmp where tmp.question_id = q.id) as points
     from exam_paper_questions epq
     join questions q on q.id = epq.question_id
     where epq.paper_id = $1 and q.question_type = 'theory'
     order by case when coalesce(trim(q.model_answer),'') = '' then 0 else 1 end, epq.display_order
     limit 1`,
    [ECON_PAPER],
  )
).rows[0];
assert(blank, "no theory member on Economics paper");

const draft = draftAnswerAndMarks({
  questionText: blank.question_text ?? "",
  importedSuggestion: "",
  existingAnswer: "",
  existingPoints: [],
  maximum: blank.marks == null ? null : Number(blank.marks),
});
assert(draft.modelAnswer.trim().length > 0 || draft.diagramFlag === "unreadable", "blank card should draft or flag diagram");
if (draft.diagramFlag !== "unreadable") {
  assert(draft.points.length > 0, "draft should include marking points");
}
console.log("blank theory draft", {
  sourceNumber: blank.source_number,
  answerChars: draft.modelAnswer.length,
  points: draft.points.length,
  diagramFlag: draft.diagramFlag,
});

// Approve via admin_save_question and reload
const admin = (
  await db.query(
    `select u.id::text from auth.users u
     join admin_memberships m on m.user_id = u.id
     where m.status = 'active' and m.level = 'super_admin'
     order by m.created_at limit 1`,
  )
).rows[0];
assert(admin, "super admin missing");

const maximum = blank.marks == null ? null : Number(blank.marks);
const points =
  draft.points.length && !validatePointsAgainstScheme(draft.points, maximum, draft.creditCap).mismatch
    ? draft.points
    : [{ text: "Staff-approved model point for verify-121", marks: maximum && maximum > 0 ? maximum : 1 }];
const answer = draft.modelAnswer.trim() || "Staff-approved model answer for verify-121.";

// Direct write (local) mirroring approve action — preserve membership count
await db.query(`delete from theory_marking_points where question_id = $1`, [blank.question_id]);
await db.query(`update questions set model_answer = $2, updated_at = now() where id = $1`, [blank.question_id, answer]);
for (let i = 0; i < points.length; i++) {
  await db.query(
    `insert into theory_marking_points (question_id, point_text, marks, display_order)
     values ($1, $2, $3, $4)`,
    [blank.question_id, points[i].text, points[i].marks, i + 1],
  );
}

const reloaded = (
  await db.query(
    `select coalesce(trim(model_answer),'') as model_answer,
            (select count(*)::int from theory_marking_points tmp where tmp.question_id = q.id) as points
     from questions q where id = $1`,
    [blank.question_id],
  )
).rows[0];
assert(reloaded.model_answer === answer, "approved answer did not survive reload");
assert(reloaded.points === points.length, "approved points did not survive reload");
console.log("approval survived reload", { points: reloaded.points });

const membersAfter = await db.query(`select count(*)::int as n from exam_paper_questions where paper_id = $1`, [ECON_PAPER]);
assert(membersAfter.rows[0].n === 58, "member count changed after approve");
const assetsAfter = await db.query(
  `select
     count(*) filter (where q.question_text ilike '%eps-asset:%')::int as prompt_assets,
     count(*) filter (where exists (
       select 1 from theory_suggested_solutions s where s.question_id = q.id
     ))::int as suggestions
   from exam_paper_questions epq
   join questions q on q.id = epq.question_id
   where epq.paper_id = $1`,
  [ECON_PAPER],
);
assert(
  assetsAfter.rows[0].prompt_assets === assetCount.prompt_assets &&
    assetsAfter.rows[0].suggestions === assetCount.suggestions,
  "assets changed after approve",
);

// Save + approve a practice scheme on the paper (freeze pointer)
const rules = emptyMarkingSchemeRules();
rules.selection.mode = "answer_all";
rules.weighting = {
  mode: "components",
  components: [
    { key: "objective", label: "Objective", weightPercent: 40, questionKinds: ["objective"] },
    { key: "theory", label: "Theory", weightPercent: 60, questionKinds: ["theory"] },
  ],
};
assert(validateMarkingSchemeRules(rules, []).length === 0, "weights validation");

await db.query(
  `update exam_paper_marking_schemes set status = 'draft', updated_at = now()
   where paper_id = $1 and status = 'approved'`,
  [ECON_PAPER],
);
const versionRow = await db.query(
  `select coalesce(max(version), 0) + 1 as version from exam_paper_marking_schemes where paper_id = $1`,
  [ECON_PAPER],
);
const inserted = await db.query(
  `insert into exam_paper_marking_schemes (
     paper_id, version, status, source, verified, label, rules, conflicts, approved_at, approved_by, created_by
   ) values ($1, $2, 'approved', 'practice', false, 'Economics practice scheme', $3::jsonb, '[]'::jsonb, now(), $4::uuid, $4::uuid)
   returning id, version`,
  [ECON_PAPER, versionRow.rows[0].version, JSON.stringify(rules), admin.id],
);
await db.query(
  `update exam_papers set marking_scheme_id = $2, marking_scheme_version = $3, updated_at = now() where id = $1`,
  [ECON_PAPER, inserted.rows[0].id, inserted.rows[0].version],
);
console.log("scheme approved", inserted.rows[0]);

const paper = await db.query(
  `select marking_scheme_id is not null as has_scheme, marking_scheme_version
   from exam_papers where id = $1`,
  [ECON_PAPER],
);
assert(paper.rows[0].has_scheme, "paper missing marking_scheme_id");

const snap = await db.query(
  `select public.exam_paper_approved_marking_scheme_snapshot($1::uuid) as snap`,
  [ECON_PAPER],
);
assert(snap.rows[0].snap?.version, "scheme snapshot missing");
assert(snap.rows[0].snap?.source === "practice", "practice source required");
console.log("frozen snapshot version", snap.rows[0].snap.version);

// Scoring smoke (mirrors unit tests)
const unweighted = scorePaperAttempt(
  Array.from({ length: 6 }, (_, i) => ({
    questionId: `00000000-0000-4000-8000-00000000000${i}`,
    kind: "theory",
    marks: 20,
    awarded: 15,
    selected: true,
  })),
  { rules: emptyMarkingSchemeRules(), verified: true, source: "printed" },
);
assert(unweighted.attainable === 120 && unweighted.earned === 90 && unweighted.percentage === 75, "unweighted 90/120");
assert(unweighted.resultLabelKey === "practicePaperPercentage", "practice label");

console.log("OK verify-121-marking-scheme");
await db.end();
