/**
 * Disposable local paper for UI verification of Social Studies Q7/Q8 repairs.
 * Never touches hosted papers.
 */
import { createRequire } from "node:module";
import path from "node:path";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();

const admin = (
  await db.query(
    `select u.id::text as id from auth.users u
     join admin_memberships m on m.user_id = u.id
     where m.status = 'active' and m.level = 'super_admin'
     order by m.created_at limit 1`,
  )
).rows[0];
const subject = (
  await db.query(`select id::text as id from subjects where name ilike '%Social Studies%' order by name limit 1`)
).rows[0];
const topic = (
  await db.query(`select id::text as id from topics where subject_id = $1::uuid order by created_at limit 1`, [
    subject.id,
  ])
).rows[0];

const combined =
  "Political Independence: This is the freedom of a country to govern itself without external control or influence, achieved by Ghana in 1957 while Economic Independence: this refers to a nation's ability to control its own economy and resources, producing and trading goods without being overly dependent on others.";
const q8Prompt = [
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
       question_selection_rule, question_selection_config, expected_question_count, created_by, ai_theory_marking
     ) values (
       $1::uuid, 'SS UI Q7/Q8 local verify', 2095, 'theory', 60, 'draft',
       'answer_any', '{"count":2}'::jsonb, 2, $2::uuid, true
     ) returning id::text`,
    [subject.id, admin.id],
  )
).rows[0];

const q7 = (
  await db.query(
    `insert into questions (subject_id, topic_id, question_type, question_text, model_answer, status)
     values ($1::uuid, $2::uuid, 'theory', 'Distinguish between the following:', '', 'draft')
     returning id::text`,
    [subject.id, topic.id],
  )
).rows[0];
const partA = (
  await db.query(
    `insert into theory_question_parts (question_id, stable_key, source_label, prompt, display_order)
     values ($1::uuid, 'a', 'a', 'Distinguish between the following:', 1) returning id::text`,
    [q7.id],
  )
).rows[0];
await db.query(
  `insert into theory_question_parts (question_id, parent_part_id, stable_key, source_label, prompt, display_order, marks)
   values ($1::uuid, $2::uuid, 'a/i', 'i', 'Political independence;', 1, 2)`,
  [q7.id, partA.id],
);
const aii = (
  await db.query(
    `insert into theory_question_parts (question_id, parent_part_id, stable_key, source_label, prompt, display_order, marks)
     values ($1::uuid, $2::uuid, 'a/ii', 'ii', 'Economic independence.', 2, 2) returning id::text`,
    [q7.id, partA.id],
  )
).rows[0];
await db.query(
  `insert into theory_suggested_solutions (question_id, part_id, stable_key, extracted_content, working_content, provenance)
   values ($1::uuid, $2::uuid, 'a/ii',
     jsonb_build_object('blocks', jsonb_build_array(jsonb_build_object('text', $3::text))),
     jsonb_build_object('blocks', jsonb_build_array(jsonb_build_object('text', $3::text))),
     'extracted_suggestion')`,
  [q7.id, aii.id, combined],
);
await db.query(
  `insert into theory_marking_points (question_id, part_id, point_text, marks, display_order)
   values ($1::uuid, $2::uuid, $3, 2, 1)`,
  [q7.id, aii.id, `(a)(ii) ${combined}`],
);

const q8 = (
  await db.query(
    `insert into questions (subject_id, topic_id, question_type, question_text, model_answer, status)
     values ($1::uuid, $2::uuid, 'theory', $3, '', 'draft') returning id::text`,
    [subject.id, topic.id, q8Prompt],
  )
).rows[0];

await db.query(
  `insert into exam_paper_questions (paper_id, question_id, display_order, source_number, marks)
   values ($1::uuid, $2::uuid, 1, 7, 4), ($1::uuid, $3::uuid, 2, 8, 10)`,
  [paper.id, q7.id, q8.id],
);
await db.query("commit");

console.log(JSON.stringify({ paperId: paper.id, q7: q7.id, q8: q8.id }, null, 2));
await db.end();
