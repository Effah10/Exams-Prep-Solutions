/**
 * Reproduce contaminated Q4 apply failure against local Migration 130 RPC.
 */
import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const DB = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const migrationSql = fs.readFileSync(
  path.join(process.cwd(), "supabase/migrations/20261203170000_130_theory_guide_repair_rpc.sql"),
  "utf8",
);

const db = new pg.Client({ connectionString: DB });
await db.connect();
await db.query(migrationSql);

const admin = (
  await db.query(
    `select u.id::text as id from auth.users u
     join admin_memberships m on m.user_id = u.id
     where m.status = 'active' and m.level = 'super_admin' order by m.created_at limit 1`,
  )
).rows[0];
const subject = (await db.query(`select id::text as id from subjects where name ilike '%Social Studies%' order by name limit 1`)).rows[0];
const topic = (await db.query(`select id::text as id from topics where subject_id = $1::uuid order by created_at limit 1`, [subject.id])).rows[0];

await db.query("begin");
await db.query(`select set_config('eps.import_item_internal', '1', true)`);
const paper = (
  await db.query(
    `insert into exam_papers (subject_id, title, year, paper_type, duration_minutes, status, question_selection_rule, question_selection_config, expected_question_count, created_by)
     values ($1::uuid, 'SS contaminated Q4 repro', 2094, 'theory', 60, 'draft', 'answer_any', '{"count":1}'::jsonb, 1, $2::uuid) returning id::text`,
    [subject.id, admin.id],
  )
).rows[0];
const question = (
  await db.query(
    `insert into questions (subject_id, topic_id, question_type, question_text, model_answer, status)
     values ($1::uuid, $2::uuid, 'theory',
       'What is self-identity? Justify any four reasons that makes it necessary for an individual to know him/herself.',
       $3, 'draft') returning id::text`,
    [
      subject.id,
      topic.id,
      "(a)(i) An organic functional group is a specific atom or group of atoms within an organic molecule that is responsible for the molecule's characteristic chemical properties and reactions. (a) HCOOH: The functional group",
    ],
  )
).rows[0];
await db.query(`insert into exam_paper_questions (paper_id, question_id, display_order, source_number, marks) values ($1::uuid,$2::uuid,1,4,12)`, [
  paper.id,
  question.id,
]);
const partA = (await db.query(`insert into theory_question_parts (question_id, stable_key, source_label, prompt, display_order) values ($1::uuid,'a','a','(a)',1) returning id::text`, [question.id])).rows[0];
await db.query(
  `insert into theory_question_parts (question_id, parent_part_id, stable_key, source_label, prompt, display_order, marks) values
   ($1::uuid,$2::uuid,'a/i','i','What is self-identity?',1,2),
   ($1::uuid,$2::uuid,'a/ii','ii','Highlight two ways the concept self can be expressed in an individual.',2,2)`,
  [question.id, partA.id],
);
const partB = (await db.query(
  `insert into theory_question_parts (question_id, stable_key, source_label, prompt, display_order)
   values ($1::uuid,'b','b','Justify any four reasons that makes it necessary for an individual to know him/herself.',2) returning id::text`,
  [question.id],
)).rows[0];
await db.query(
  `insert into theory_question_parts (question_id, parent_part_id, stable_key, source_label, prompt, display_order, marks) values
   ($1::uuid,$2::uuid,'b/i','i','**Discovery and building aware of individual''s weakness:** The individual may not be able to have all the human qualities.',1,2),
   ($1::uuid,$2::uuid,'b/ii','ii','***Discovery and building aware of individual''s strengths:*** the moment an individual is able to discover his/her strength.',2,2),
   ($1::uuid,$2::uuid,'b/iii','iii','***Enabling the individual to relate, interact and communicate well with other people:*** whenever an individual knows himself.',3,2),
   ($1::uuid,$2::uuid,'b/iv','iv','***Enabling the individual to understand and accept him/herself:*** Sometime, individuals try to blame others.',4,2),
   ($1::uuid,$2::uuid,'b/v','v','***It helps the individual to make the right decision:*** Individuals make decisions according to whom they are.',5,2)`,
  [question.id, partB.id],
);
await db.query("commit");

const buggyGuide = [
  { part_key: "a/i", point_text: "(a)(i) An organic functional group is a specific atom or group of atoms within an organic molecule.", marks: 2, display_order: 1 },
  { part_key: "a", point_text: "(a) HCOOH: carboxyl", marks: 2, display_order: 2 },
  {
    part_key: "b",
    point_text: "(b) Any 4 distinct justified reasons (capped at 8 marks): Discovery...",
    marks: 8,
    display_order: 3,
  },
];

await db.query("begin");
try {
  await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [admin.id]);
  await db.query(`select set_config('request.jwt.claim.role', 'authenticated', true)`);
  const { rows } = await db.query(
    `select public.admin_collapse_theory_answer_subparts(
       $1::uuid, 'b', array['b/i','b/ii','b/iii','b/iv','b/v'], 8::numeric, $2::text, $3::jsonb
     ) as result`,
    [
      question.id,
      "(a)(i) An organic functional group...\n\n(b)\n1. Discovery...",
      JSON.stringify(buggyGuide),
    ],
  );
  await db.query("commit");
  console.log("RPC SUCCEEDED unexpectedly", rows[0].result);
} catch (err) {
  await db.query("rollback");
  console.log("RPC FAILED");
  console.log("message:", err.message);
  console.log("code:", err.code);
  console.log("detail:", err.detail);
}

await db.end();
