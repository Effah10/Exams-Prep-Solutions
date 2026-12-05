import { createRequire } from "node:module";
import path from "node:path";
const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
const row = (
  await db.query(
    `select q.id::text, q.question_text
     from exam_paper_questions epq
     join questions q on q.id = epq.question_id
     where epq.paper_id = 'a4f0c1b6-30ca-47bc-bc7c-39aac42348f2'
       and epq.source_number = 1`,
  )
).rows[0];
console.log("id", row.id);
console.log("hasMarkdownImage", /!\[[^\]]*\]\([^)]+\)/.test(row.question_text));
console.log("hasEps", /eps-asset:/.test(row.question_text));
console.log("snippet", row.question_text.slice(0, 500));
console.log("---tail---");
console.log(row.question_text.slice(-800));
await db.end();
