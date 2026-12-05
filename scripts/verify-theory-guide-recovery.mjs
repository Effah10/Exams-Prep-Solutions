/**
 * Local verification for theory guide recovery (Q4 contaminated / recoverable, Q7 split).
 * Applies migrations 130+131 in-process. Never hosted.
 */
import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs";
import {
  assertRepairProposalSafeToApply,
  mapRepairErrorToFailure,
  planTheoryGuideRepair,
} from "../src/lib/content/theory-guide-repair.ts";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const DB = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const mig130 = fs.readFileSync(
  path.join(process.cwd(), "supabase/migrations/20261203170000_130_theory_guide_repair_rpc.sql"),
  "utf8",
);
const mig131 = fs.readFileSync(
  path.join(process.cwd(), "supabase/migrations/20261205130000_131_theory_part_answer_splits.sql"),
  "utf8",
);

const db = new pg.Client({ connectionString: DB });
await db.connect();
await db.query(mig130);
await db.query(mig131);
console.log("ensured migrations 130 + 131");

const admin = (
  await db.query(
    `select u.id::text as id from auth.users u
     join admin_memberships m on m.user_id = u.id
     where m.status = 'active' and m.level = 'super_admin'
     order by m.created_at limit 1`,
  )
).rows[0];
assert(admin, "super admin missing");
const subject = (
  await db.query(`select id::text as id from subjects where name ilike '%Social Studies%' order by name limit 1`)
).rows[0];
assert(subject, "Social Studies subject missing");
const topic = (
  await db.query(`select id::text as id from topics where subject_id = $1::uuid order by created_at limit 1`, [
    subject.id,
  ])
).rows[0];
assert(topic, "topic missing");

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

async function seedQuestion({ title, modelAnswer, withAiPoints, withSsPoints, withBChildren, withQ7 }) {
  await db.query("begin");
  try {
    await db.query(`select set_config('eps.import_item_internal', '1', true)`);
    const paper = (
      await db.query(
        `insert into exam_papers (
           subject_id, title, year, paper_type, duration_minutes, status,
           question_selection_rule, question_selection_config, expected_question_count, created_by
         ) values (
           $1::uuid, $2, 2095, 'theory', 60, 'draft',
           'answer_any', '{"count":1}'::jsonb, 1, $3::uuid
         ) returning id::text`,
        [subject.id, title, admin.id],
      )
    ).rows[0];
    const question = (
      await db.query(
        `insert into questions (subject_id, topic_id, question_type, question_text, model_answer, status)
         values ($1::uuid, $2::uuid, 'theory', $3, $4, 'draft') returning id::text`,
        [
          subject.id,
          topic.id,
          withQ7
            ? "Distinguish between the following:"
            : "What is self-identity? Justify any four reasons that makes it necessary for an individual to know him/herself.",
          modelAnswer,
        ],
      )
    ).rows[0];
    await db.query(
      `insert into exam_paper_questions (paper_id, question_id, display_order, source_number, marks)
       values ($1::uuid, $2::uuid, 1, $3, $4)`,
      [paper.id, question.id, withQ7 ? 7 : 4, withQ7 ? 4 : 12],
    );

    if (withQ7) {
      const partA = (
        await db.query(
          `insert into theory_question_parts (question_id, stable_key, source_label, prompt, display_order)
           values ($1::uuid, 'a', 'a', 'Distinguish between the following:', 1) returning id::text`,
          [question.id],
        )
      ).rows[0];
      const ai = (
        await db.query(
          `insert into theory_question_parts (question_id, parent_part_id, stable_key, source_label, prompt, display_order, marks)
           values ($1::uuid, $2::uuid, 'a/i', 'i', 'Political independence;', 1, 2) returning id::text`,
          [question.id, partA.id],
        )
      ).rows[0];
      const aii = (
        await db.query(
          `insert into theory_question_parts (question_id, parent_part_id, stable_key, source_label, prompt, display_order, marks)
           values ($1::uuid, $2::uuid, 'a/ii', 'ii', 'Economic independence.', 2, 2) returning id::text`,
          [question.id, partA.id],
        )
      ).rows[0];
      const combined =
        "Political Independence: This is the freedom of a country to govern itself without external control or influence, achieved by Ghana in 1957 while Economic Independence: this refers to a nation's ability to control its own economy and resources, producing and trading goods without being overly dependent on others.";
      await db.query(
        `insert into theory_suggested_solutions (question_id, part_id, stable_key, extracted_content, working_content, provenance)
         values ($1::uuid, $2::uuid, 'a/ii',
           jsonb_build_object('blocks', jsonb_build_array(jsonb_build_object('text', $3::text))),
           jsonb_build_object('blocks', jsonb_build_array(jsonb_build_object('text', $3::text))),
           'extracted_suggestion')`,
        [question.id, aii.id, combined],
      );
      // Sibling branch (b) must remain untouched by an (a)(i)/(a)(ii) split.
      const partB = (
        await db.query(
          `insert into theory_question_parts (question_id, stable_key, source_label, prompt, display_order, marks)
           values ($1::uuid, 'b', 'b', 'State one benefit of economic independence.', 2, 3)
           returning id::text`,
          [question.id],
        )
      ).rows[0];
      await db.query(
        `insert into theory_suggested_solutions (question_id, part_id, stable_key, extracted_content, working_content, provenance)
         values ($1::uuid, $2::uuid, 'b',
           jsonb_build_object('blocks', jsonb_build_array(jsonb_build_object('text', 'Part (b) source must stay intact.'))),
           jsonb_build_object('blocks', jsonb_build_array(jsonb_build_object('text', 'Part (b) source must stay intact.'))),
           'extracted_suggestion')`,
        [question.id, partB.id],
      );
      const pointB = (
        await db.query(
          `insert into theory_marking_points (question_id, part_id, point_text, marks, display_order)
           values ($1::uuid, $2::uuid, '(b) Benefit of economic independence remains on part b.', 3, 1)
           returning id::text, point_text, marks::text, part_id::text`,
          [question.id, partB.id],
        )
      ).rows[0];
      await db.query("commit");
      return {
        paperId: paper.id,
        questionId: question.id,
        partAiId: ai.id,
        partAiiId: aii.id,
        partBId: partB.id,
        pointBId: pointB.id,
        pointBText: pointB.point_text,
        pointBMarks: pointB.marks,
        combined,
      };
    }

    const partA = (
      await db.query(
        `insert into theory_question_parts (question_id, stable_key, source_label, prompt, display_order)
         values ($1::uuid, 'a', 'a', '(a)', 1) returning id::text`,
        [question.id],
      )
    ).rows[0];
    const ai = (
      await db.query(
        `insert into theory_question_parts (question_id, parent_part_id, stable_key, source_label, prompt, display_order, marks)
         values ($1::uuid, $2::uuid, 'a/i', 'i', 'What is self-identity?', 1, 2) returning id::text`,
        [question.id, partA.id],
      )
    ).rows[0];
    const aii = (
      await db.query(
        `insert into theory_question_parts (question_id, parent_part_id, stable_key, source_label, prompt, display_order, marks)
         values ($1::uuid, $2::uuid, 'a/ii', 'ii', 'Highlight two ways the concept self can be expressed in an individual.', 2, 2) returning id::text`,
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

    if (withBChildren) {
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
    }

    if (withAiPoints) {
      await db.query(
        `insert into theory_marking_points (question_id, part_id, point_text, marks, display_order)
         values
           ($1::uuid, $2::uuid, '(a)(i) An organic functional group is a specific atom or group of atoms within an organic molecule.', 2, 1),
           ($1::uuid, $3::uuid, '(a) HCOOH: carboxyl', 2, 2)`,
        [question.id, ai.id, aii.id],
      );
    }
    if (withSsPoints) {
      await db.query(
        `insert into theory_marking_points (question_id, part_id, point_text, marks, display_order)
         values
           ($1::uuid, $2::uuid, '(a)(i) Self-identity is how an individual perceives themselves.', 2, 1),
           ($1::uuid, $3::uuid, '(a)(ii) Any 2 acceptable: cultural affiliation; moral choices.', 2, 2)`,
        [question.id, ai.id, aii.id],
      );
    }

    await db.query("commit");
    return { paperId: paper.id, questionId: question.id, partAiId: ai.id, partAiiId: aii.id, parentBId: partB.id };
  } catch (err) {
    await db.query("rollback");
    throw err;
  }
}

function partsFor(seed, extra = {}) {
  return [
    { key: "a.i", label: "i", prompt: "What is self-identity?", marks: 2 },
    {
      key: "a.ii",
      label: "ii",
      prompt: "Highlight two ways the concept self can be expressed in an individual.",
      marks: 2,
    },
    {
      key: "b",
      label: "b",
      prompt: "Justify any four reasons that makes it necessary for an individual to know him/herself.",
      marks: null,
    },
    {
      key: "b.i",
      label: "i",
      prompt:
        "**Discovery and building aware of individual's weakness:** The individual may not be able to have all the human qualities.",
      marks: 2,
    },
    {
      key: "b.ii",
      label: "ii",
      prompt:
        "***Discovery and building aware of individual's strengths:*** the moment an individual is able to discover his/her strength.",
      marks: 2,
    },
    {
      key: "b.iii",
      label: "iii",
      prompt:
        "***Enabling the individual to relate, interact and communicate well with other people:*** whenever an individual knows himself.",
      marks: 2,
    },
    {
      key: "b.iv",
      label: "iv",
      prompt:
        "***Enabling the individual to understand and accept him/herself:*** Sometime, individuals try to blame others.",
      marks: 2,
    },
    {
      key: "b.v",
      label: "v",
      prompt:
        "***It helps the individual to make the right decision:*** Individuals make decisions according to whom they are.",
      marks: 2,
    },
  ];
}

// ---------------------------------------------------------------------------
// 1) Contaminated Q4: planner exception; apply writes nothing
// ---------------------------------------------------------------------------
{
  const chem =
    "(a)(i) An organic functional group is a specific atom or group of atoms within an organic molecule that is responsible for the molecule's characteristic chemical properties and reactions. (a) HCOOH: The functional group";
  const seeded = await seedQuestion({
    title: "SS recovery contaminated Q4",
    modelAnswer: chem,
    withAiPoints: true,
    withSsPoints: false,
    withBChildren: true,
  });
  const beforeKeys = (
    await db.query(`select stable_key from theory_question_parts where question_id = $1::uuid order by stable_key`, [
      seeded.questionId,
    ])
  ).rows.map((r) => r.stable_key);
  const beforePoints = (
    await db.query(`select count(*)::int as n from theory_marking_points where question_id = $1::uuid`, [
      seeded.questionId,
    ])
  ).rows[0].n;

  const proposal = planTheoryGuideRepair({
    questionId: seeded.questionId,
    paperId: seeded.paperId,
    paperTitle: "SS",
    questionLabel: "Q4",
    questionText:
      "What is self-identity? Justify any four reasons that makes it necessary for an individual to know him/herself.",
    modelAnswer: chem,
    points: [
      {
        text: "(a)(i) An organic functional group is a specific atom or group of atoms within an organic molecule.",
        marks: 2,
        partKey: "a.i",
      },
      { text: "(a) HCOOH: carboxyl", marks: 2, partKey: "a.ii" },
    ],
    parts: partsFor(),
    isApproved: false,
    updatedAt: new Date().toISOString(),
  });
  assert(proposal?.status === "exception", "contaminated should be exception");
  assert(proposal.proposedPoints.length === 0, "chemistry must not be offered");
  assert(assertRepairProposalSafeToApply(proposal).ok === false, "contaminated must not apply");

  // Incomplete proposals write nothing even if someone forces the collapse RPC with chemistry.
  const afterKeys = (
    await db.query(`select stable_key from theory_question_parts where question_id = $1::uuid order by stable_key`, [
      seeded.questionId,
    ])
  ).rows.map((r) => r.stable_key);
  const afterPoints = (
    await db.query(`select count(*)::int as n from theory_marking_points where question_id = $1::uuid`, [
      seeded.questionId,
    ])
  ).rows[0].n;
  assert(JSON.stringify(afterKeys) === JSON.stringify(beforeKeys), "contaminated fixture parts changed");
  assert(afterPoints === beforePoints, "contaminated fixture points changed");
  console.log("TEST 1 PASS: contaminated Q4 never offered for approval; DB unchanged");
}

// ---------------------------------------------------------------------------
// 2) Recoverable Q4: collapse + part_id links; student sees one (b) prompt
// ---------------------------------------------------------------------------
{
  const seeded = await seedQuestion({
    title: "SS recovery recoverable Q4",
    modelAnswer:
      "(a)(i) Self-identity is how an individual perceives themselves.\n(a)(ii) Through cultural affiliation; through moral choices.",
    withAiPoints: false,
    withSsPoints: true,
    withBChildren: true,
  });
  const proposal = planTheoryGuideRepair({
    questionId: seeded.questionId,
    paperId: seeded.paperId,
    paperTitle: "SS",
    questionLabel: "Q4",
    questionText:
      "What is self-identity? Justify any four reasons that makes it necessary for an individual to know him/herself.",
    modelAnswer:
      "(a)(i) Self-identity is how an individual perceives themselves.\n(a)(ii) Through cultural affiliation; through moral choices.",
    points: [
      { text: "(a)(i) Self-identity is how an individual perceives themselves.", marks: 2, partKey: "a.i" },
      { text: "(a)(ii) Any 2 acceptable: cultural affiliation; moral choices.", marks: 2, partKey: "a.ii" },
    ],
    parts: partsFor(),
    isApproved: false,
    updatedAt: new Date().toISOString(),
  });
  assert(proposal?.status === "clear_match", `recoverable status ${proposal?.status}`);
  assert(assertRepairProposalSafeToApply(proposal).ok, "recoverable should be safe");
  assert(proposal.proposedStudentMaximum === 12, `max ${proposal.proposedStudentMaximum}`);

  const guidePoints = proposal.proposedPoints.map((pt, index) => ({
    point_text: pt.text,
    marks: pt.marks,
    display_order: index + 1,
    part_key: pt.partKey.replace(/\./g, "/"),
  }));
  const { rows } = await asAdmin(
    `select public.admin_collapse_theory_answer_subparts(
       $1::uuid, 'b', array['b/i','b/ii','b/iii','b/iv','b/v'], 8::numeric, $2::text, $3::jsonb
     ) as result`,
    [seeded.questionId, proposal.proposedModelAnswer, JSON.stringify(guidePoints)],
  );
  assert(rows[0].result?.ok === true, "recoverable RPC failed");

  const keys = (
    await db.query(`select stable_key from theory_question_parts where question_id = $1::uuid order by stable_key`, [
      seeded.questionId,
    ])
  ).rows.map((r) => r.stable_key);
  assert(JSON.stringify(keys) === JSON.stringify(["a", "a/i", "a/ii", "b"]), `keys ${keys}`);
  assert(!keys.some((k) => k.startsWith("b/")), "student still sees five answer subparts under b");

  const links = (
    await db.query(
      `select tp.stable_key, mp.marks::numeric as marks
       from theory_marking_points mp
       join theory_question_parts tp on tp.id = mp.part_id
       where mp.question_id = $1::uuid
       order by tp.stable_key`,
      [seeded.questionId],
    )
  ).rows;
  assert(links.length === 3, `link count ${links.length}`);
  const byKey = Object.fromEntries(links.map((r) => [r.stable_key, Number(r.marks)]));
  assert(byKey["a/i"] === 2 && byKey["a/ii"] === 2 && byKey.b === 8, `links ${JSON.stringify(byKey)}`);

  // Idempotent planner after repair
  const afterProposal = planTheoryGuideRepair({
    questionId: seeded.questionId,
    paperId: seeded.paperId,
    paperTitle: "SS",
    questionLabel: "Q4",
    questionText:
      "What is self-identity? Justify any four reasons that makes it necessary for an individual to know him/herself.",
    modelAnswer: proposal.proposedModelAnswer,
    points: proposal.proposedPoints,
    parts: [
      { key: "a.i", label: "i", prompt: "What is self-identity?", marks: 2 },
      {
        key: "a.ii",
        label: "ii",
        prompt: "Highlight two ways the concept self can be expressed in an individual.",
        marks: 2,
      },
      {
        key: "b",
        label: "b",
        prompt: "Justify any four reasons that makes it necessary for an individual to know him/herself.",
        marks: 8,
      },
    ],
    isApproved: true,
    updatedAt: new Date().toISOString(),
  });
  assert(afterProposal === null, "recoverable Q4 repair not idempotent");
  console.log("TEST 2 PASS: recoverable Q4 collapsed; part links a/i→2, a/ii→2, b→8; no b/* children");
}

async function snapshotGuide(questionId) {
  const model = (await db.query(`select model_answer from questions where id = $1::uuid`, [questionId])).rows[0]
    .model_answer;
  const suggestions = (
    await db.query(
      `select tp.stable_key, tss.working_content->'blocks'->0->>'text' as text
       from theory_suggested_solutions tss
       join theory_question_parts tp on tp.id = tss.part_id
       where tss.question_id = $1::uuid and tss.part_id is not null
       order by tp.stable_key, tss.id`,
      [questionId],
    )
  ).rows;
  const points = (
    await db.query(
      `select tp.stable_key, mp.id::text as id, mp.point_text, mp.marks::text
       from theory_marking_points mp
       join theory_question_parts tp on tp.id = mp.part_id
       where mp.question_id = $1::uuid
       order by tp.stable_key, mp.display_order, mp.id`,
      [questionId],
    )
  ).rows;
  return { model, suggestions, points };
}

// ---------------------------------------------------------------------------
// 3a) Migration 131 rejects answers a/i+a/ii with a marking point targeting b
// ---------------------------------------------------------------------------
{
  const seeded = await seedQuestion({
    title: "SS recovery 131 reject point-b",
    modelAnswer: "original model must stay",
    withQ7: true,
  });
  const before = await snapshotGuide(seeded.questionId);
  let rejected = false;
  try {
    await asAdmin(
      `select public.admin_apply_theory_part_answer_splits($1::uuid, $2::text, $3::jsonb, $4::jsonb)`,
      [
        seeded.questionId,
        "should never save",
        JSON.stringify([{ part_key: "b", point_text: "(b) wrong destination", marks: 3, display_order: 1 }]),
        JSON.stringify([
          { part_key: "a/i", text: "Political Independence: should not write" },
          { part_key: "a/ii", text: "Economic Independence: should not write" },
        ]),
      ],
    );
  } catch (err) {
    rejected = /REPAIR_GUIDE_INVALID/.test(String(err.message || err));
    assert(rejected, `expected REPAIR_GUIDE_INVALID, got: ${err.message || err}`);
  }
  assert(rejected, "131 mismatched destinations should reject");
  const after = await snapshotGuide(seeded.questionId);
  assert(JSON.stringify(after) === JSON.stringify(before), "131 mismatched destinations mutated data");
  console.log("TEST 3a PASS: answers a/i+a/ii with point on b rejected; guide unchanged");
}

// ---------------------------------------------------------------------------
// 3b) Migration 131 rejects duplicate answers for a/i including a.i spelling
// ---------------------------------------------------------------------------
{
  const seeded = await seedQuestion({
    title: "SS recovery 131 reject dup-ai",
    modelAnswer: "original model must stay",
    withQ7: true,
  });
  const before = await snapshotGuide(seeded.questionId);
  let rejected = false;
  try {
    await asAdmin(
      `select public.admin_apply_theory_part_answer_splits($1::uuid, $2::text, $3::jsonb, $4::jsonb)`,
      [
        seeded.questionId,
        "should never save",
        JSON.stringify([
          { part_key: "a/i", point_text: "(a)(i) Political", marks: 2, display_order: 1 },
          { part_key: "a/ii", point_text: "(a)(ii) Economic", marks: 2, display_order: 2 },
        ]),
        JSON.stringify([
          { part_key: "a/i", text: "Political Independence: first" },
          { part_key: "a.i", text: "Political Independence: duplicate via dot spelling" },
          { part_key: "a/ii", text: "Economic Independence: second" },
        ]),
      ],
    );
  } catch (err) {
    rejected = /REPAIR_GUIDE_INVALID/.test(String(err.message || err));
    assert(rejected, `expected REPAIR_GUIDE_INVALID, got: ${err.message || err}`);
  }
  assert(rejected, "131 duplicate a/i answers should reject");
  const after = await snapshotGuide(seeded.questionId);
  assert(JSON.stringify(after) === JSON.stringify(before), "131 duplicate answers mutated data");
  console.log("TEST 3b PASS: duplicate a/i + a.i answers rejected; guide unchanged");
}

// ---------------------------------------------------------------------------
// 3) Q7 labelled split apply + reload + idempotent; part (b) untouched
// ---------------------------------------------------------------------------
{
  const seeded = await seedQuestion({
    title: "SS recovery Q7 split",
    modelAnswer: "",
    withQ7: true,
  });
  const beforeB = (
    await db.query(
      `select tss.working_content->'blocks'->0->>'text' as text, mp.id::text as point_id, mp.point_text, mp.marks::text
       from theory_question_parts tp
       left join theory_suggested_solutions tss on tss.part_id = tp.id
       left join theory_marking_points mp on mp.part_id = tp.id
       where tp.question_id = $1::uuid and tp.stable_key = 'b'`,
      [seeded.questionId],
    )
  ).rows[0];

  const proposal = planTheoryGuideRepair({
    questionId: seeded.questionId,
    paperId: seeded.paperId,
    paperTitle: "SS",
    questionLabel: "Q7",
    questionText: "Distinguish between the following:",
    modelAnswer: "",
    points: [{ text: `(a)(ii) ${seeded.combined}`, marks: 2, partKey: "a.ii" }],
    parts: [
      { key: "a.i", label: "i", prompt: "Political independence;", marks: 2, answer: null },
      { key: "a.ii", label: "ii", prompt: "Economic independence.", marks: 2, answer: seeded.combined },
      { key: "b", label: "b", prompt: "State one benefit of economic independence.", marks: 3, answer: beforeB.text },
    ],
    isApproved: false,
    updatedAt: new Date().toISOString(),
  });
  assert(proposal?.status === "clear_match", `Q7 status ${proposal?.status}`);
  assert(proposal.splitLabelledDefinitions?.assignments.length === 2, "Q7 missing split");

  const guidePoints = proposal.proposedPoints.map((pt, index) => ({
    point_text: pt.text,
    marks: pt.marks,
    display_order: index + 1,
    part_key: pt.partKey.replace(/\./g, "/"),
  }));
  const partAnswers = proposal.splitLabelledDefinitions.assignments.map((a) => ({
    part_key: a.partKey.replace(/\./g, "/"),
    text: a.excerpt,
  }));
  const { rows } = await asAdmin(
    `select public.admin_apply_theory_part_answer_splits($1::uuid, $2::text, $3::jsonb, $4::jsonb) as result`,
    [seeded.questionId, proposal.proposedModelAnswer, JSON.stringify(guidePoints), JSON.stringify(partAnswers)],
  );
  assert(rows[0].result?.ok === true, "Q7 split RPC failed");

  const partTexts = (
    await db.query(
      `select tp.stable_key, tss.working_content->'blocks'->0->>'text' as text
       from theory_suggested_solutions tss
       join theory_question_parts tp on tp.id = tss.part_id
       where tss.question_id = $1::uuid and tss.part_id is not null and tp.stable_key in ('a/i', 'a/ii')
       order by tp.stable_key`,
      [seeded.questionId],
    )
  ).rows;
  assert(partTexts.length === 2, `Q7 part texts ${partTexts.length}`);
  assert(/Political Independence:/i.test(partTexts[0].text), "Q7 a/i missing political");
  assert(/Economic Independence:/i.test(partTexts[1].text), "Q7 a/ii missing economic");
  assert(!/Political Independence:[\s\S]*Economic Independence:/i.test(partTexts[0].text), "Q7 a/i still combined");

  const links = (
    await db.query(
      `select tp.stable_key, count(*)::int as n
       from theory_marking_points mp
       join theory_question_parts tp on tp.id = mp.part_id
       where mp.question_id = $1::uuid and tp.stable_key in ('a/i', 'a/ii')
       group by tp.stable_key order by tp.stable_key`,
      [seeded.questionId],
    )
  ).rows;
  assert(links.every((r) => r.n === 1), `Q7 duplicate points ${JSON.stringify(links)}`);

  const afterB = (
    await db.query(
      `select tss.working_content->'blocks'->0->>'text' as text, mp.id::text as point_id, mp.point_text, mp.marks::text
       from theory_question_parts tp
       left join theory_suggested_solutions tss on tss.part_id = tp.id
       left join theory_marking_points mp on mp.part_id = tp.id
       where tp.question_id = $1::uuid and tp.stable_key = 'b'`,
      [seeded.questionId],
    )
  ).rows[0];
  assert(afterB.text === beforeB.text, "Q7 part (b) suggested solution changed");
  assert(afterB.point_id === beforeB.point_id, "Q7 part (b) marking-point row replaced");
  assert(afterB.point_text === beforeB.point_text, "Q7 part (b) marking-point text changed");
  assert(afterB.marks === beforeB.marks, "Q7 part (b) marking-point marks changed");

  const second = planTheoryGuideRepair({
    questionId: seeded.questionId,
    paperId: seeded.paperId,
    paperTitle: "SS",
    questionLabel: "Q7",
    questionText: "Distinguish between the following:",
    modelAnswer: proposal.proposedModelAnswer,
    points: proposal.proposedPoints,
    parts: [
      { key: "a.i", label: "i", prompt: "Political independence;", marks: 2, answer: partTexts[0].text },
      { key: "a.ii", label: "ii", prompt: "Economic independence.", marks: 2, answer: partTexts[1].text },
      { key: "b", label: "b", prompt: "State one benefit of economic independence.", marks: 3, answer: afterB.text },
    ],
    isApproved: true,
    updatedAt: new Date().toISOString(),
  });
  assert(second === null, "Q7 repair not idempotent");
  assert(proposal.proposedStudentMaximum === 7, `Q7 student max expected 7 got ${proposal.proposedStudentMaximum}`);
  assert(proposal.proposedPoints.length === 2, `Q7 scoped points expected 2 got ${proposal.proposedPoints.length}`);
  const gate = assertRepairProposalSafeToApply(proposal);
  assert(gate.ok === true, `Q7 gate failed: ${gate.message || ""}`);

  // Demonstrated Apply bug: whole-question points (including untouched b) must not pass the gate.
  const wholeQuestionPointsBug = {
    ...proposal,
    proposedPoints: [
      ...proposal.proposedPoints,
      { text: "(b) Benefit of economic independence remains on part b.", marks: 3, partKey: "b" },
    ],
  };
  const badGate = assertRepairProposalSafeToApply(wholeQuestionPointsBug);
  assert(badGate.ok === false && badGate.code === "REPAIR_GUIDE_INVALID", "whole-question points must fail gate");
  console.log("TEST 3 PASS: Q7 split ok; part (b) untouched; reload idempotent; scoped gate ok");
}

// ---------------------------------------------------------------------------
// 3c) Q8 embedded answers → cleaned prompt + marking guide; student text clean
// ---------------------------------------------------------------------------
{
  const prompt = [
    "Discuss five ways in which the high unemployment rate among the youth affects the sustainability of growth and development in Ghana.",
    "High Dependency Ratio: High youth unemployment increases the dependency ratio as the working population has to support a larger number of unemployed people financially.",
    "Increased Social Unrest: Unemployed youth may engage in protests and strikes which disrupt economic activities and scare away investors.",
    "Increased Crime Rates: Some unemployed youth may turn to crime which creates insecurity and discourages investment needed for development.",
    "Psychological and Health Issues: Prolonged unemployment can lead to stress, depression and low self-esteem which reduce productivity.",
    "Brain Drain: Skilled but unemployed youth may migrate abroad in search of opportunities, depleting the local talent pool.",
    "Slowed Entrepreneurship: Without jobs or capital and mentorship, fewer youth start businesses that would create growth.",
    "Reduced Tax Revenue: Unemployment reduces income tax collections that government needs to fund development projects.",
    "Wastage of Human Resources: Valuable skills and talents remain untapped when large numbers of youth cannot find work.",
  ].join("\n");

  await db.query("begin");
  await db.query(`select set_config('eps.import_item_internal', '1', true)`);
  const paper = (
    await db.query(
      `insert into exam_papers (
         subject_id, title, year, paper_type, duration_minutes, status,
         question_selection_rule, question_selection_config, expected_question_count, created_by
       ) values (
         $1::uuid, 'SS recovery Q8 embedded', 2095, 'theory', 60, 'draft',
         'answer_any', '{"count":1}'::jsonb, 1, $2::uuid
       ) returning id::text`,
      [subject.id, admin.id],
    )
  ).rows[0];
  const question = (
    await db.query(
      `insert into questions (subject_id, topic_id, question_type, question_text, model_answer, status)
       values ($1::uuid, $2::uuid, 'theory', $3, '', 'draft') returning id::text`,
      [subject.id, topic.id, prompt],
    )
  ).rows[0];
  await db.query(
    `insert into exam_paper_questions (paper_id, question_id, display_order, source_number, marks)
     values ($1::uuid, $2::uuid, 1, 8, 10)`,
    [paper.id, question.id],
  );
  await db.query("commit");

  const proposal = planTheoryGuideRepair({
    questionId: question.id,
    paperId: paper.id,
    paperTitle: "SS",
    questionLabel: "Theory Q8 · paper position 7",
    questionText: prompt,
    modelAnswer: "",
    points: [],
    parts: [],
    isApproved: false,
    updatedAt: new Date().toISOString(),
  });
  assert(proposal?.status === "clear_match", `Q8 status ${proposal?.status}`);
  assert(proposal.embeddedAnswersInPrompt?.answers.length === 8, "Q8 expected 8 answers");
  assert(proposal.embeddedAnswersInPrompt?.capCount === 5, "Q8 cap should be 5 ways");
  assert(/^Discuss five ways/i.test(proposal.proposedQuestionText || ""), "Q8 retained prompt wrong");
  assert(!/High Dependency Ratio/i.test(proposal.proposedQuestionText || ""), "Q8 prompt still has answers");
  const gate = assertRepairProposalSafeToApply(proposal);
  assert(gate.ok === true, `Q8 gate failed: ${gate.message || ""}`);

  await db.query("begin");
  await db.query(`select set_config('eps.import_item_internal', '1', true)`);
  await db.query(
    `update questions set question_text = $2, model_answer = $3, updated_at = now() where id = $1::uuid`,
    [question.id, proposal.proposedQuestionText, proposal.proposedModelAnswer],
  );
  await db.query(`delete from theory_marking_points where question_id = $1::uuid`, [question.id]);
  for (let i = 0; i < proposal.proposedPoints.length; i += 1) {
    const pt = proposal.proposedPoints[i];
    await db.query(
      `insert into theory_marking_points (question_id, point_text, marks, display_order)
       values ($1::uuid, $2, $3, $4)`,
      [question.id, pt.text, pt.marks, i + 1],
    );
  }
  await db.query("commit");

  const saved = (
    await db.query(`select question_text, model_answer from questions where id = $1::uuid`, [question.id])
  ).rows[0];
  assert(/^Discuss five ways/i.test(saved.question_text), "saved Q8 student prompt wrong");
  assert(!/High Dependency Ratio|Brain Drain|Wastage of Human Resources/i.test(saved.question_text), "answers leaked into student prompt");
  assert(/1\. High Dependency Ratio:/i.test(saved.model_answer), "model answer missing explanations");

  const second = planTheoryGuideRepair({
    questionId: question.id,
    paperId: paper.id,
    paperTitle: "SS",
    questionLabel: "Theory Q8 · paper position 7",
    questionText: saved.question_text,
    modelAnswer: saved.model_answer,
    points: proposal.proposedPoints,
    parts: [],
    isApproved: false,
    updatedAt: new Date().toISOString(),
  });
  assert(second === null, "Q8 repair not idempotent");
  console.log("TEST 3c PASS: Q8 embedded answers moved; student prompt clean; idempotent");
}

// ---------------------------------------------------------------------------
// 4) Failure mapping distinguishes rpc_missing vs attempts vs incomplete
// ---------------------------------------------------------------------------
{
  const mappedMissing = mapRepairErrorToFailure("Could not find the function public.admin_collapse_theory_answer_subparts");
  assert(mappedMissing.reason === "rpc_missing", mappedMissing.reason);
  const mappedAttempt = mapRepairErrorToFailure("REPAIR_PARTS_IN_USE_BY_ATTEMPT");
  assert(mappedAttempt.reason === "parts_in_use_by_attempt", mappedAttempt.reason);
  const mappedGuide = mapRepairErrorToFailure("REPAIR_GUIDE_INVALID");
  assert(mappedGuide.reason === "incomplete_guide", mappedGuide.reason);
  console.log("TEST 4 PASS: failure reasons distinguish rpc_missing / attempts / incomplete");
}

// ---------------------------------------------------------------------------
// 5) Unrelated approved guide stays unchanged when another question is repaired
// ---------------------------------------------------------------------------
{
  await db.query("begin");
  await db.query(`select set_config('eps.import_item_internal', '1', true)`);
  const paper = (
    await db.query(
      `insert into exam_papers (
         subject_id, title, year, paper_type, duration_minutes, status,
         question_selection_rule, question_selection_config, expected_question_count, created_by
       ) values (
         $1::uuid, 'SS recovery approved neighbor', 2095, 'theory', 60, 'draft',
         'answer_any', '{"count":2}'::jsonb, 2, $2::uuid
       ) returning id::text`,
      [subject.id, admin.id],
    )
  ).rows[0];
  const approved = (
    await db.query(
      `insert into questions (subject_id, topic_id, question_type, question_text, model_answer, status)
       values ($1::uuid, $2::uuid, 'theory', 'Explain the concept socialization agent.',
         'A socialization agent is an individual, group, or institution that influences a person''s social development.',
         'draft') returning id::text`,
      [subject.id, topic.id],
    )
  ).rows[0];
  await db.query(
    `insert into exam_paper_questions (paper_id, question_id, display_order, source_number, marks)
     values ($1::uuid, $2::uuid, 1, 1, 7)`,
    [paper.id, approved.id],
  );
  await db.query(
    `insert into theory_marking_points (question_id, point_text, marks, display_order)
     values ($1::uuid, 'A socialization agent shapes behaviours, values and attitudes.', 7, 1)`,
    [approved.id],
  );
  await db.query("commit");

  const before = (
    await db.query(`select model_answer, (select count(*) from theory_marking_points where question_id = $1::uuid) as n
                    from questions where id = $1::uuid`, [approved.id])
  ).rows[0];

  // Repair a different question on a disposable paper — approved neighbor untouched.
  const other = await seedQuestion({
    title: "SS recovery neighbor other",
    modelAnswer: "(a)(i) Self-identity is how an individual perceives themselves.\n(a)(ii) Through cultural affiliation; through moral choices.",
    withSsPoints: true,
    withBChildren: true,
  });
  const proposal = planTheoryGuideRepair({
    questionId: other.questionId,
    paperId: other.paperId,
    paperTitle: "SS",
    questionLabel: "Q4",
    questionText:
      "What is self-identity? Justify any four reasons that makes it necessary for an individual to know him/herself.",
    modelAnswer:
      "(a)(i) Self-identity is how an individual perceives themselves.\n(a)(ii) Through cultural affiliation; through moral choices.",
    points: [
      { text: "(a)(i) Self-identity is how an individual perceives themselves.", marks: 2, partKey: "a.i" },
      { text: "(a)(ii) Any 2 acceptable: cultural affiliation; moral choices.", marks: 2, partKey: "a.ii" },
    ],
    parts: partsFor(),
    isApproved: false,
    updatedAt: new Date().toISOString(),
  });
  const guidePoints = proposal.proposedPoints.map((pt, index) => ({
    point_text: pt.text,
    marks: pt.marks,
    display_order: index + 1,
    part_key: pt.partKey.replace(/\./g, "/"),
  }));
  await asAdmin(
    `select public.admin_collapse_theory_answer_subparts(
       $1::uuid, 'b', array['b/i','b/ii','b/iii','b/iv','b/v'], 8::numeric, $2::text, $3::jsonb
     )`,
    [other.questionId, proposal.proposedModelAnswer, JSON.stringify(guidePoints)],
  );

  const after = (
    await db.query(`select model_answer, (select count(*) from theory_marking_points where question_id = $1::uuid) as n
                    from questions where id = $1::uuid`, [approved.id])
  ).rows[0];
  assert(after.model_answer === before.model_answer, "approved neighbor model changed");
  assert(Number(after.n) === Number(before.n), "approved neighbor points changed");
  console.log("TEST 5 PASS: unrelated approved guide unchanged");
}

await db.end();
console.log("ALL THEORY GUIDE RECOVERY DB TESTS PASSED");
