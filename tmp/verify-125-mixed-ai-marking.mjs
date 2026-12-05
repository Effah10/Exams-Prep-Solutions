/**
 * Local acceptance for mixed selection + AI theory publication + Q1 figure.
 * Disposable checks on Economics Mixed a4f0c1b6… — no push / hosted SQL / live edits.
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  calculatePracticeWeightsFromPaperTotal,
  seedMixedSectionSelection,
  summarizeMixedSelection,
  emptyMarkingSchemeRules,
} from "../src/lib/content/marking-scheme.ts";
import { extractFigures, detectDiagramFlag, meaningfulPoints } from "../src/lib/content/paper-answers-review.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const DB = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const paperId = "a4f0c1b6-30ca-47bc-bc7c-39aac42348f2";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const db = new pg.Client({ connectionString: DB });
await db.connect();

const migration = path.join(root, "supabase/migrations/20261127180000_125_ai_theory_marking_publication.sql");
await db.query(fs.readFileSync(migration, "utf8"));
console.log("applied/ensured 125");
await db
  .query(`insert into supabase_migrations.schema_migrations (version) values ('20261127180000') on conflict do nothing`)
  .catch(() => null);

const members = (
  await db.query(
    `select q.id::text as "questionId", q.question_type as "questionType", epq.marks::float8 as marks,
            epq.source_number, left(q.question_text, 200) as stem
     from exam_paper_questions epq
     join questions q on q.id = epq.question_id
     where epq.paper_id = $1::uuid
     order by epq.display_order`,
    [paperId],
  )
).rows;
assert(members.length === 58, `expected 58 members, got ${members.length}`);
const objective = members.filter((m) => m.questionType === "objective");
const theory = members.filter((m) => m.questionType === "theory");
assert(objective.length === 50, `expected 50 objective, got ${objective.length}`);
assert(theory.length === 8, `expected 8 theory, got ${theory.length}`);

const seeded = seedMixedSectionSelection(members, { theoryPick: 4 });
const summary = summarizeMixedSelection({ ...emptyMarkingSchemeRules(), selection: seeded.selection }, members);
assert(summary.plain.includes("Objective: answer all 50"), summary.plain);
assert(summary.plain.includes("Theory: answer 4 of 8"), summary.plain);

const calc = calculatePracticeWeightsFromPaperTotal({
  members,
  rules: { ...emptyMarkingSchemeRules(), selection: seeded.selection },
  paperTotal: 100,
});
assert(calc.objectivePercent + calc.theoryPercent === 100, "weights must total 100");
assert(calc.objectiveRaw === 50, `objective raw ${calc.objectiveRaw}`);

const theoryTax = (
  await db.query(
    `select q.id::text, q.question_text, epq.source_number
     from exam_paper_questions epq
     join questions q on q.id = epq.question_id
     where epq.paper_id = $1::uuid
       and q.question_type = 'theory'
       and q.question_text ilike '%tax revenues%'
     limit 1`,
    [paperId],
  )
).rows[0];
assert(theoryTax, "Theory tax-revenue diagram question missing");
const q1Figures = extractFigures(theoryTax.question_text);
assert(q1Figures.length >= 1, "Theory Q1 should have a figure");
assert(q1Figures.every((f) => !f.unreadable), "Theory Q1 recovered caption must not be unreadable");
assert(detectDiagramFlag(theoryTax.question_text) === "ok", "Theory Q1 diagram flag should be ok");
assert(/eps-asset:/.test(theoryTax.question_text), "Theory Q1 keeps eps-asset path");

const theoryTable = (
  await db.query(
    `select q.question_text
     from exam_paper_questions epq
     join questions q on q.id = epq.question_id
     where epq.paper_id = $1::uuid
       and q.question_type = 'theory'
       and (q.question_text ilike '%population%' or q.question_text ~ '\\|')
     order by epq.display_order
     limit 1`,
    [paperId],
  )
).rows[0];
assert(theoryTable, "Theory table question missing");
assert(/\|/.test(theoryTable.question_text) || /AGE|population/i.test(theoryTable.question_text), "Q2-style table content");

const q32 = members.find((m) => Number(m.source_number) === 32);
assert(q32, "Q32 must remain present");
assert(/eps-asset:/.test(
  (await db.query(`select question_text from questions where id = $1`, [q32.questionId])).rows[0].question_text,
), "Q32 keeps diagram asset");

assert(meaningfulPoints([{ text: "1", marks: 1 }]).length === 0, "bare 1 is not a criterion");

const admin = (
  await db.query(
    `select u.id::text from auth.users u
     join admin_memberships m on m.user_id = u.id
     where m.status = 'active' and m.level = 'super_admin'
     order by m.created_at limit 1`,
  )
).rows[0];
assert(admin, "admin missing");

const before = (
  await db.query(`select public.exam_paper_publication_check($1::uuid) as r`, [paperId])
).rows[0].r;
const theoryMissingBefore = (before.problems ?? []).filter((p) =>
  (p.reasons ?? []).some((r) => r === "missing_model_answer" || r === "missing_marking_points"),
);

await db.query("begin");
await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [admin.id]);
await db.query(`select set_config('request.jwt.claim.role', 'authenticated', true)`);
await db.query(`select set_config('request.jwt.claims', $1, true)`, [
  JSON.stringify({ sub: admin.id, role: "authenticated" }),
]);
await db.query(`set local role authenticated`);
await db.query(`select public.admin_set_exam_paper_ai_theory_marking($1::uuid, true)`, [paperId]);
await db.query("commit");

const after = (
  await db.query(`select public.exam_paper_publication_check($1::uuid) as r`, [paperId])
).rows[0].r;
assert(after.aiTheoryMarking === true, "aiTheoryMarking flag missing from check");
const theoryMissingAfter = (after.problems ?? []).filter((p) =>
  (p.reasons ?? []).some((r) => r === "missing_model_answer" || r === "missing_marking_points"),
);
assert(
  theoryMissingAfter.length === 0,
  `AI marking on should clear model/points blockers, still have ${theoryMissingAfter.length}`,
);
assert(
  !theoryMissingBefore.length || theoryMissingBefore.length >= theoryMissingAfter.length,
  "AI flag should not increase model/points blockers",
);

await db.query("begin");
await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [admin.id]);
await db.query(`select set_config('request.jwt.claim.role', 'authenticated', true)`);
await db.query(`select set_config('request.jwt.claims', $1, true)`, [
  JSON.stringify({ sub: admin.id, role: "authenticated" }),
]);
await db.query(`set local role authenticated`);
await db.query(`select public.admin_set_exam_paper_ai_theory_marking($1::uuid, false)`, [paperId]);
await db.query("commit");

await db.end();
console.log(
  JSON.stringify({
    ok: true,
    paperId,
    members: 58,
    summary: summary.plain,
    calc: {
      objectivePercent: calc.objectivePercent,
      theoryPercent: calc.theoryPercent,
      objectiveRaw: calc.objectiveRaw,
      theoryRaw: calc.theoryRaw,
    },
    q1Figures: q1Figures.length,
    q1Readable: q1Figures.every((f) => !f.unreadable),
    modelPointsBlockersBefore: theoryMissingBefore.length,
    modelPointsBlockersAfterAiOn: theoryMissingAfter.length,
  }),
);
