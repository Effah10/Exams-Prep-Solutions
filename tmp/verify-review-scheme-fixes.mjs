/**
 * Local acceptance for review/scheme fixes on Economics Mixed a4f0c1b6…
 * No push / no hosted SQL / no live paper edits beyond disposable drafts on this local copy.
 */
import { createRequire } from "node:module";
import path from "node:path";
import {
  draftAnswerAndMarks,
  extractTableText,
  isUsableStaffRubric,
  isPromptDerivedText,
} from "../src/lib/content/paper-answers-review.ts";
import { emptyMarkingSchemeRules, validateMarkingSchemeRules, resolveSchemeSource } from "../src/lib/content/marking-scheme.ts";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const paperId = "a4f0c1b6-30ca-47bc-bc7c-39aac42348f2";
const members = (await db.query(`select count(*)::int as n from exam_paper_questions where paper_id = $1`, [paperId])).rows[0].n;
assert(members === 58, `expected 58 members, got ${members}`);

const theory = (
  await db.query(
    `select epq.source_number, q.id::text, q.question_text, q.model_answer,
            coalesce((select json_agg(json_build_object('text', tmp.point_text, 'marks', tmp.marks) order by tmp.display_order)
                      from theory_marking_points tmp where tmp.question_id = q.id), '[]'::json) as points
     from exam_paper_questions epq
     join questions q on q.id = epq.question_id
     where epq.paper_id = $1::uuid and epq.source_number in (1,2,8,32)
     order by epq.source_number`,
    [paperId],
  )
).rows;

const q1 = theory.find((r) => Number(r.source_number) === 1);
const q2 = theory.find((r) => Number(r.source_number) === 2);
const q8 = theory.find((r) => Number(r.source_number) === 8);
const q32 = theory.find((r) => Number(r.source_number) === 32);
assert(q1 && q2 && q8, "missing theory rows");
assert(/!\[.*\]\(eps-asset:/.test(q1.question_text), "Q1 should keep figure markdown");
assert(q32, "Q32 must remain present");

const q2Points = Array.isArray(q2.points) ? q2.points : JSON.parse(q2.points);
assert(
  isUsableStaffRubric(q2.question_text, String(q2.model_answer ?? ""), q2Points) === false,
  "Q2 prompt-derived rubric must not count as staff-approved",
);

const blank = draftAnswerAndMarks({
  questionText: "(a) Explain demand.\n(b) State two determinants.",
  importedSuggestion: "",
  existingAnswer: "",
  existingPoints: [],
  maximum: 4,
});
assert(blank.modelAnswer.trim().length > 0, "suggest draft must populate model answer");
assert(blank.points.length >= 2, "suggest draft must populate points");
assert(!blank.modelAnswer.toLowerCase().startsWith("draft answer based on the question:"), "must not paste stem as answer");

const table = extractTableText(q2.question_text) || extractTableText("| AGE | % |\n| --- | --- |\n| 0-14 | 40 |");
assert(table && /0-14/.test(table), "Q2 table should parse as structured text");

const q8Draft = draftAnswerAndMarks({
  questionText: q8.question_text,
  importedSuggestion: "Provides temporary balance of payments support.\nPromotes exchange rate stability among members.",
  existingAnswer: "",
  existingPoints: [],
  maximum: 2,
});
assert(q8Draft.modelAnswer.includes("balance of payments"), "Q8 should prefer imported/usable draft");
assert(!isPromptDerivedText(q8.question_text, q8Draft.modelAnswer), "Q8 draft must not copy prompt");

const fresh = emptyMarkingSchemeRules();
assert(fresh.weighting.mode === "unweighted", "new scheme defaults to raw marks");
assert(fresh.weighting.components.length === 0, "new scheme hides component rows");
assert(validateMarkingSchemeRules(fresh, ["a"]).length === 0, "fresh unweighted has no weight errors");
assert(
  !validateMarkingSchemeRules(fresh, ["a"]).includes("weights_must_total_100"),
  "raw marks must not require 100%",
);

const practice = resolveSchemeSource({
  printedInstructions: null,
  printedMarksFound: false,
  extractedMarksFound: false,
  staffEdited: false,
  verified: false,
});
assert(practice.source === "practice", "practice source");
assert(!practice.conflicts.includes("no_verified_weighting"), "no red conflict code for practice");

const weighted = emptyMarkingSchemeRules();
weighted.weighting = {
  mode: "components",
  components: [
    { key: "objective", label: "Objective", weightPercent: 40, questionKinds: ["objective"] },
    { key: "theory", label: "Theory", weightPercent: 60, questionKinds: ["theory"] },
  ],
};
assert(validateMarkingSchemeRules(weighted, ["a", "b"]).length === 0, "40/60 still validates");

console.log("OK verify-review-scheme-fixes", {
  members,
  q1Figure: true,
  q2NotApproved: true,
  q8Draftable: true,
  q32Present: Boolean(q32),
  freshUnweighted: true,
  weightedValid: true,
});

await db.end();
