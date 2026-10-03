import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, "..", "local-016-ticket-reads-verify", "package.json"));
const pg = require("pg");
pg.types.setTypeParser(1184, (value) => value);
const db = new pg.Client({ connectionString: "postgres://postgres:postgres@127.0.0.1:55457/eps_026" });
await db.connect();
const item = await db.query(`
  select id::text, review_state, saved_question_id::text, duplicate_decision,
         duplicate_matches, updated_at::text,
         working->>'explanation' as explanation,
         working->>'correctOptionLabel' as answer
  from public.import_batch_items
  where id = '16a7e01e-27c5-4cc1-ac92-c6eb25e11ea1'
`);
const q = await db.query(`
  select id::text, status, explanation, question_text
  from public.questions
  where id = 'e272dc4b-9628-4f99-8f81-b28c1d5af7d7'
`);
const links = await db.query(`
  select paper_id::text, question_id::text, source_number
  from public.exam_paper_questions
  where paper_id = '23000000-0000-4000-8000-000000000650'
  order by source_number
`);
const count = await db.query(`
  select count(*)::int as n from public.questions q
  where q.question_text ilike '%conflict 1790947652133%'
`);
console.log(JSON.stringify({ item: item.rows, question: q.rows, links: links.rows, matchingQuestions: count.rows }, null, 2));
await db.end();
