import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, "..", "local-016-ticket-reads-verify", "package.json"));
const pg = require("pg");

const [paperId] = process.argv.slice(2);
const client = new pg.Client({ connectionString: "postgres://postgres:postgres@127.0.0.1:55457/eps_026" });
await client.connect();
const paper = await client.query(
  "select status, title, expected_question_count from public.exam_papers where id = $1",
  [paperId],
);
const questions = await client.query(
  `select q.status, count(*)::int as count from public.exam_paper_questions l
   join public.questions q on q.id = l.question_id where l.paper_id = $1 group by 1`,
  [paperId],
);
const order = await client.query(
  "select string_agg(coalesce(source_number::text, 'none'), ',' order by display_order) as order from public.exam_paper_questions where paper_id = $1",
  [paperId],
);
console.log(JSON.stringify({ paper: paper.rows[0], questions: questions.rows, order: order.rows[0].order }, null, 1));
await client.end();
