import { createRequire } from "node:module";
import path from "node:path";
const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
const rows = (
  await db.query(
    `select epq.source_number, epq.display_order, q.id::text, q.question_type, left(q.question_text, 120) as stem,
            (q.question_text ~ 'eps-asset:') as has_eps,
            (q.question_text ~ 'Recovered figure') as recovered
     from exam_paper_questions epq
     join questions q on q.id = epq.question_id
     where epq.paper_id = 'a4f0c1b6-30ca-47bc-bc7c-39aac42348f2'
       and (q.question_text ilike '%tax revenue%' or q.question_text ilike '%diagram below%' or q.question_text ~ 'eps-asset:')
     order by epq.display_order`,
  )
).rows;
console.log(JSON.stringify(rows, null, 2));
const counts = (
  await db.query(
    `select q.question_type, count(*)::int
     from exam_paper_questions epq join questions q on q.id = epq.question_id
     where epq.paper_id = 'a4f0c1b6-30ca-47bc-bc7c-39aac42348f2'
     group by 1`,
  )
).rows;
console.log("counts", counts);
await db.end();
