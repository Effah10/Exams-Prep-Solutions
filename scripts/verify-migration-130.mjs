/**
 * Focused local DB verification for Migration 130 (theory guide repair RPC).
 * Uses disposable local data only — never hosted.
 *
 * Tests:
 * 1) Mixed invalid removal keys (b/i + a/i under parent b) → reject, zero changes
 * 2) Force guide-save failure after structure would otherwise change → original intact
 * 3) Successful Q4(b) collapse with atomic guide save + part_id join asserts
 * 4) Both guide arguments omitted → reject, zero changes
 */
import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const DB = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const migrationSql = fs.readFileSync(
  path.join(process.cwd(), "supabase/migrations/20261203170000_130_theory_guide_repair_rpc.sql"),
  "utf8",
);

const db = new pg.Client({ connectionString: DB });
await db.connect();
await db.query(migrationSql);
console.log("ensured migration 130");

const admin = (
  await db.query(
    `select u.id::text as id
     from auth.users u
     join admin_memberships m on m.user_id = u.id
     where m.status = 'active' and m.level = 'super_admin'
     order by m.created_at
     limit 1`,
  )
).rows[0];
assert(admin, "super admin missing");

const subject = (
  await db.query(
    `select id::text as id from subjects where name ilike '%Social Studies%' order by name limit 1`,
  )
).rows[0];
assert(subject, "Social Studies subject missing");

const topic = (
  await db.query(
    `select id::text as id from topics where subject_id = $1::uuid order by created_at limit 1`,
    [subject.id],
  )
).rows[0];
assert(topic, "topic missing");

async function seedDisposableQ4(suffix) {
  await db.query("begin");
  try {
    await db.query(`select set_config('eps.import_item_internal', '1', true)`);
    const paper = (
      await db.query(
        `insert into exam_papers (
           subject_id, title, year, paper_type, duration_minutes, status,
           question_selection_rule, question_selection_config, expected_question_count, created_by
         ) values (
           $1::uuid, $2, 2093, 'theory', 60, 'draft',
           'answer_any', '{"count":1}'::jsonb, 1, $3::uuid
         ) returning id::text`,
        [subject.id, `Social Studies · Disposable 130 ${suffix}`, admin.id],
      )
    ).rows[0];

    const question = (
      await db.query(
        `insert into questions (
           subject_id, topic_id, question_type, question_text, model_answer, status
         ) values (
           $1::uuid, $2::uuid, 'theory',
           'Answer all parts of this question on self-identity.',
           E'(a)(i) Self-identity is how an individual perceives themselves.\\n(a)(ii) Through cultural affiliation; through moral choices.',
           'draft'
         ) returning id::text, model_answer`,
        [subject.id, topic.id],
      )
    ).rows[0];

    await db.query(
      `insert into exam_paper_questions (paper_id, question_id, display_order, source_number, marks)
       values ($1::uuid, $2::uuid, 1, 4, 12)`,
      [paper.id, question.id],
    );

    const partA = (
      await db.query(
        `insert into theory_question_parts (question_id, stable_key, source_label, prompt, display_order)
         values ($1::uuid, 'a', 'a', '(a)', 1) returning id::text`,
        [question.id],
      )
    ).rows[0];
    const partAi = (
      await db.query(
        `insert into theory_question_parts (question_id, parent_part_id, stable_key, source_label, prompt, display_order, marks)
         values ($1::uuid, $2::uuid, 'a/i', 'i', 'What is self-identity?', 1, 2)
         returning id::text`,
        [question.id, partA.id],
      )
    ).rows[0];
    const partAii = (
      await db.query(
        `insert into theory_question_parts (question_id, parent_part_id, stable_key, source_label, prompt, display_order, marks)
         values ($1::uuid, $2::uuid, 'a/ii', 'ii', 'Highlight two ways the concept self can be expressed in an individual.', 2, 2)
         returning id::text`,
        [question.id, partA.id],
      )
    ).rows[0];

    const partB = (
      await db.query(
        `insert into theory_question_parts (question_id, stable_key, source_label, prompt, display_order)
         values ($1::uuid, 'b', 'b', 'Justify any four reasons that makes it necessary for an individual to know him/herself.', 2)
         returning id::text`,
        [question.id],
      )
    ).rows[0];

    await db.query(
      `insert into theory_question_parts (question_id, parent_part_id, stable_key, source_label, prompt, display_order, marks)
       values
         ($1::uuid, $2::uuid, 'b/i', 'i', '**Discovery and building aware of individual''s weakness:** The individual may not be able to have all the human qualities.', 1, 2),
         ($1::uuid, $2::uuid, 'b/ii', 'ii', '***Discovery and building aware of individual''s strengths:*** the moment an individual is able to discover his/her strength.', 2, 2),
         ($1::uuid, $2::uuid, 'b/iii', 'iii', '***Enabling the individual to relate, interact and communicate well with other people:*** whenever an individual knows himself.', 3, 2),
         ($1::uuid, $2::uuid, 'b/iv', 'iv', '***Enabling the individual to understand and accept him/herself:*** Sometime, individuals try to blame others.', 4, 2),
         ($1::uuid, $2::uuid, 'b/v', 'v', '***It helps the individual to make the right decision:*** Individuals make decisions according to whom they are.', 5, 2)`,
      [question.id, partB.id],
    );

    // Unaffected parts store their part_id up front so repair must preserve those links.
    const pointAi = (
      await db.query(
        `insert into theory_marking_points (question_id, part_id, point_text, marks, display_order)
         values ($1::uuid, $2::uuid, '(a)(i) Self-identity is how an individual perceives themselves in relation to their values and roles.', 2, 1)
         returning id::text, part_id::text`,
        [question.id, partAi.id],
      )
    ).rows[0];
    const pointAii = (
      await db.query(
        `insert into theory_marking_points (question_id, part_id, point_text, marks, display_order)
         values ($1::uuid, $2::uuid, '(a)(ii) Any 2 acceptable: cultural affiliation; moral choices; personality.', 2, 2)
         returning id::text, part_id::text`,
        [question.id, partAii.id],
      )
    ).rows[0];

    await db.query(
      `insert into theory_suggested_solutions (question_id, part_id, stable_key, extracted_content, working_content, provenance)
       select $1::uuid, id, stable_key,
         jsonb_build_object('blocks', jsonb_build_array(jsonb_build_object('text', prompt))),
         jsonb_build_object('blocks', jsonb_build_array(jsonb_build_object('text', prompt))),
         'extracted_suggestion'
       from theory_question_parts
       where question_id = $1::uuid and stable_key in ('b/i', 'b/ii')`,
      [question.id],
    );

    await db.query("commit");
    return {
      paperId: paper.id,
      questionId: question.id,
      parentBId: partB.id,
      partAiId: partAi.id,
      partAiiId: partAii.id,
      pointAiId: pointAi.id,
      pointAiiId: pointAii.id,
      originalModel: question.model_answer,
    };
  } catch (err) {
    await db.query("rollback");
    throw err;
  }
}

async function snapshot(questionId) {
  const parts = (
    await db.query(
      `select stable_key, marks::text, left(prompt, 40) as prompt
       from theory_question_parts where question_id = $1::uuid order by stable_key`,
      [questionId],
    )
  ).rows;
  const points = (
    await db.query(
      `select left(point_text, 60) as point_text, marks::text
       from theory_marking_points where question_id = $1::uuid order by display_order`,
      [questionId],
    )
  ).rows;
  const suggested = (
    await db.query(
      `select count(*)::int as n from theory_suggested_solutions where question_id = $1::uuid`,
      [questionId],
    )
  ).rows[0].n;
  const model = (
    await db.query(`select model_answer from questions where id = $1::uuid`, [questionId])
  ).rows[0].model_answer;
  const bMarks = parts.find((p) => p.stable_key === "b")?.marks ?? null;
  return { parts, points, suggested, model, bMarks, partKeys: parts.map((p) => p.stable_key) };
}

async function markingPointLinks(questionId) {
  const { rows } = await db.query(
    `select tp.stable_key, mp.marks::numeric as marks, mp.id::text as point_id, mp.part_id::text as part_id
     from theory_marking_points mp
     join theory_question_parts tp on tp.id = mp.part_id
     where mp.question_id = $1::uuid
     order by tp.stable_key, mp.display_order`,
    [questionId],
  );
  return rows;
}

async function asAdmin(sql, params = []) {
  await db.query("begin");
  try {
    await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [admin.id]);
    await db.query(`select set_config('request.jwt.claim.role', 'authenticated', true)`);
    const result = await db.query(sql, params);
    await db.query("commit");
    return result;
  } catch (err) {
    await db.query("rollback");
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Test 1: mixed invalid keys (b/i + a/i under parent b) → reject, zero changes
// ---------------------------------------------------------------------------
{
  const seeded = await seedDisposableQ4("reject-mixed");
  const before = await snapshot(seeded.questionId);
  let rejected = false;
  try {
    await asAdmin(
      `select public.admin_collapse_theory_answer_subparts(
         $1::uuid, 'b', array['b/i', 'a/i'], 8::numeric,
         $2::text,
         $3::jsonb
       )`,
      [
        seeded.questionId,
        "should never save",
        JSON.stringify([{ part_key: "b", point_text: "should never save", marks: 8, display_order: 1 }]),
      ],
    );
  } catch (err) {
    rejected = /REPAIR_INVALID_REMOVAL_KEYS/.test(String(err.message || err));
    assert(rejected, `expected REPAIR_INVALID_REMOVAL_KEYS, got: ${err.message || err}`);
  }
  assert(rejected, "test 1 should have rejected");
  const after = await snapshot(seeded.questionId);
  assert(JSON.stringify(after.partKeys) === JSON.stringify(before.partKeys), "test 1 parts changed");
  assert(after.suggested === before.suggested, "test 1 suggested solutions changed");
  assert(JSON.stringify(after.points) === JSON.stringify(before.points), "test 1 marking points changed");
  assert(after.model === before.model, "test 1 model answer changed");
  assert(after.bMarks === before.bMarks, "test 1 parent marks changed");
  console.log("TEST 1 PASS: mixed b/i+a/i rejected with zero changes");
}

// ---------------------------------------------------------------------------
// Test 2: force guide-save failure → original parts/solutions/points/max intact
// ---------------------------------------------------------------------------
{
  const seeded = await seedDisposableQ4("force-guide-fail");
  const before = await snapshot(seeded.questionId);
  let rejected = false;
  try {
    // Valid removal keys, but invalid marking points (marks <= 0) force failure
    // before any child solutions are deleted — transaction must leave original intact.
    await asAdmin(
      `select public.admin_collapse_theory_answer_subparts(
         $1::uuid, 'b', array['b/i','b/ii','b/iii','b/iv','b/v'], 8::numeric,
         $2::text,
         $3::jsonb
       )`,
      [
        seeded.questionId,
        "(b) replacement that must roll back",
        JSON.stringify([{ part_key: "b", point_text: "invalid zero marks", marks: 0, display_order: 1 }]),
      ],
    );
  } catch (err) {
    rejected = /REPAIR_GUIDE_INVALID|marks_check|CHECK/.test(String(err.message || err));
    assert(rejected, `expected guide failure, got: ${err.message || err}`);
  }
  assert(rejected, "test 2 should have failed guide save");
  const after = await snapshot(seeded.questionId);
  assert(JSON.stringify(after.partKeys) === JSON.stringify(before.partKeys), "test 2 parts changed");
  assert(after.partKeys.includes("b/i") && after.partKeys.includes("b/v"), "test 2 children deleted");
  assert(after.suggested === before.suggested, "test 2 suggested solutions changed");
  assert(JSON.stringify(after.points) === JSON.stringify(before.points), "test 2 marking points changed");
  assert(after.model === before.model, "test 2 model answer changed");
  assert(after.bMarks === before.bMarks, "test 2 parent maximum changed");
  console.log("TEST 2 PASS: guide failure rolled back; original intact");
}

// ---------------------------------------------------------------------------
// Test 3: successful Q4(b) collapse + atomic guide save + part_id links
// ---------------------------------------------------------------------------
{
  const seeded = await seedDisposableQ4("success-q4");
  const guide = [
    {
      part_key: "b",
      point_text:
        "(b) Any 4 distinct justified reasons (capped at 8 marks): Discovery of weakness; Discovery of strengths; Relate/communicate; Understand/accept; Right decisions",
      marks: 8,
      display_order: 1,
    },
    {
      part_key: "a/i",
      point_text: "(a)(i) Self-identity is how an individual perceives themselves.",
      marks: 2,
      display_order: 2,
    },
    {
      part_key: "a/ii",
      point_text: "(a)(ii) Any 2 acceptable: cultural affiliation; moral choices.",
      marks: 2,
      display_order: 3,
    },
  ];
  const { rows } = await asAdmin(
    `select public.admin_collapse_theory_answer_subparts(
       $1::uuid, 'b', array['b/i','b/ii','b/iii','b/iv','b/v'], 8::numeric,
       $2::text,
       $3::jsonb
     ) as result`,
    [
      seeded.questionId,
      "(a)(i) Self-identity...\n(a)(ii) Through cultural affiliation...\n\n(b)\n1. Discovery of weakness\n2. Discovery of strengths\n3. Relate/communicate\n4. Understand/accept\n5. Right decisions",
      JSON.stringify(guide),
    ],
  );
  assert(rows[0].result?.ok === true, "test 3 RPC not ok");
  assert(rows[0].result?.removed === 5, `test 3 expected removed 5, got ${rows[0].result?.removed}`);
  assert(rows[0].result?.guideSaved === true, "test 3 guideSaved false");

  const after = await snapshot(seeded.questionId);
  assert(JSON.stringify(after.partKeys) === JSON.stringify(["a", "a/i", "a/ii", "b"]), `test 3 keys: ${after.partKeys}`);
  assert(after.bMarks === "8.00" || after.bMarks === "8", `test 3 b marks: ${after.bMarks}`);
  assert(after.suggested === 0, "test 3 suggested solutions not cleared");

  // Labels / total-of-12 alone are insufficient — assert actual part_id links.
  const links = await markingPointLinks(seeded.questionId);
  assert(links.length === 3, `test 3 expected 3 linked points, got ${links.length}`);
  const byKey = new Map();
  for (const row of links) {
    assert(!byKey.has(row.stable_key), `test 3 duplicate marking point for ${row.stable_key}`);
    byKey.set(row.stable_key, row);
  }
  assert(Number(byKey.get("a/i")?.marks) === 2, `test 3 a/i marks: ${byKey.get("a/i")?.marks}`);
  assert(Number(byKey.get("a/ii")?.marks) === 2, `test 3 a/ii marks: ${byKey.get("a/ii")?.marks}`);
  assert(Number(byKey.get("b")?.marks) === 8, `test 3 b marks link: ${byKey.get("b")?.marks}`);
  assert(byKey.get("a/i")?.part_id === seeded.partAiId, "test 3 a/i part_id not preserved");
  assert(byKey.get("a/ii")?.part_id === seeded.partAiiId, "test 3 a/ii part_id not preserved");
  assert(byKey.get("a/i")?.point_id === seeded.pointAiId, "test 3 a/i marking-point row was replaced");
  assert(byKey.get("a/ii")?.point_id === seeded.pointAiiId, "test 3 a/ii marking-point row was replaced");
  assert(/Any 4 distinct justified reasons/.test(String(after.points.find((p) => Number(p.marks) === 8)?.point_text ?? "")), "test 3 missing capped guide");
  console.log("TEST 3 PASS: successful Q4(b) collapse; part_id links a/i→2, a/ii→2, b→8");
}

// ---------------------------------------------------------------------------
// Test 4: both guide arguments omitted → reject, zero changes
// ---------------------------------------------------------------------------
{
  const seeded = await seedDisposableQ4("omit-guide");
  const before = await snapshot(seeded.questionId);
  const beforeLinks = await markingPointLinks(seeded.questionId);
  let rejected = false;
  try {
    await asAdmin(
      `select public.admin_collapse_theory_answer_subparts(
         $1::uuid, 'b', array['b/i','b/ii','b/iii','b/iv','b/v'], 8::numeric
       )`,
      [seeded.questionId],
    );
  } catch (err) {
    rejected = /REPAIR_GUIDE_REQUIRED|REPAIR_GUIDE_INVALID/.test(String(err.message || err));
    assert(rejected, `expected REPAIR_GUIDE_REQUIRED, got: ${err.message || err}`);
  }
  assert(rejected, "test 4 should have rejected omitted guide");
  const after = await snapshot(seeded.questionId);
  const afterLinks = await markingPointLinks(seeded.questionId);
  assert(JSON.stringify(after.partKeys) === JSON.stringify(before.partKeys), "test 4 parts changed");
  assert(after.suggested === before.suggested, "test 4 suggested solutions changed");
  assert(JSON.stringify(after.points) === JSON.stringify(before.points), "test 4 marking points changed");
  assert(after.model === before.model, "test 4 model answer changed");
  assert(after.bMarks === before.bMarks, "test 4 parent marks changed");
  assert(JSON.stringify(afterLinks) === JSON.stringify(beforeLinks), "test 4 part_id links changed");
  console.log("TEST 4 PASS: omitted guide args rejected with zero changes");
}

await db.end();
console.log("ALL MIGRATION 130 DB TESTS PASSED");
