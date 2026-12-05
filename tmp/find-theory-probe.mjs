import { createRequire } from "node:module";
import path from "node:path";
const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
const paper = (
  await db.query(`select id::text, title from exam_papers where id = 'a4f0c1b6-30ca-47bc-bc7c-39aac42348f2' or title ilike '%economics%' order by created_at desc limit 5`)
).rows;
console.log("papers", paper);
const rows = (
  await db.query(
    `select epq.source_number, left(q.question_text, 120) as stem, q.id::text
     from exam_paper_questions epq
     join questions q on q.id = epq.question_id
     where epq.paper_id = 'a4f0c1b6-30ca-47bc-bc7c-39aac42348f2'::uuid
       and q.question_type = 'theory'
     order by epq.source_number
     limit 8`,
  )
).rows;
console.log("theory", rows);
await db.end();
