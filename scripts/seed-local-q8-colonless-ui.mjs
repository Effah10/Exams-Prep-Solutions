/**
 * Disposable local paper reproducing live Social Studies Q8 layout:
 * Discuss stem + overview title + eight colon-less heading/paragraph blocks.
 * AI marking on, AI draft present, zero marking points.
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

const q8Prompt = [
  "Discuss five ways in which the high unemployment rate among the youth affects the sustainability of growth and development in Ghana.",
  "Ways High Youth Unemployment Affects the Sustainability of Growth and Development in Ghana",
  "High Dependency Ratio",
  "The Youth without jobs depend on family or government support for survival. This increases the financial burden on the working population and reduces savings available for investment.",
  "Increased Social Unrest",
  "Idle youth are more prone to protests, strikes, and political instability which disrupt economic activities and scare away potential investors.",
  "Increased Crime Rates",
  "Unemployed youth often resort to criminal activities such as theft and fraud due to frustration and lack of income, creating insecurity that discourages investment.",
  "Psychological and Health Issues",
  "Long-term unemployment leads to stress, depression, and low self-esteem, reducing productivity and participation in national development.",
  "Brain Drain",
  "Many skilled youth migrate abroad in search of better opportunities, depleting the local talent needed for growth and development.",
  "Slowed Entrepreneurship",
  "Many unemployed youth lack capital and mentorship to start businesses, slowing job creation and innovation in the economy.",
  "Reduced Tax Revenue",
  "Unemployed individuals do not pay income taxes. The government loses significant revenue needed to fund development projects.",
  "Wastage of Human Resources",
  "The country loses valuable skills and talents that remain untapped when large numbers of youth cannot find productive work.",
].join("\n");

await db.query("begin");
await db.query(`select set_config('eps.import_item_internal', '1', true)`);
const paper = (
  await db.query(
    `insert into exam_papers (
       subject_id, title, year, paper_type, duration_minutes, status,
       question_selection_rule, question_selection_config, expected_question_count, created_by, ai_theory_marking
     ) values (
       $1::uuid, 'SS UI Q8 colon-less local verify', 2095, 'theory', 60, 'draft',
       'answer_any', '{"count":1}'::jsonb, 1, $2::uuid, true
     ) returning id::text`,
    [subject.id, admin.id],
  )
).rows[0];

const q8 = (
  await db.query(
    `insert into questions (subject_id, topic_id, question_type, question_text, model_answer, status)
     values ($1::uuid, $2::uuid, 'theory', $3, $4, 'draft') returning id::text`,
    [
      subject.id,
      topic.id,
      q8Prompt,
      "AI draft placeholder that has not yet produced marking points for this question.",
    ],
  )
).rows[0];

await db.query(
  `insert into exam_paper_questions (paper_id, question_id, display_order, source_number, marks)
   values ($1::uuid, $2::uuid, 1, 8, null)`,
  [paper.id, q8.id],
);
await db.query("commit");

console.log(JSON.stringify({ paperId: paper.id, q8: q8.id }, null, 2));
await db.end();
