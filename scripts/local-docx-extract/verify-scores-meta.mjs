import { createRequire } from "node:module";
const pg = createRequire(new URL("../local-016-ticket-reads-verify/package.json", import.meta.url))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
const attempts = await db.query(
  `select id::text, status, learning_mode,
          (select count(*) from attempt_answers aa join attempt_questions aq on aq.id=aa.attempt_question_id where aq.attempt_id=ea.id) as answers
   from exam_attempts ea
   where id in ('1667f58a-23e2-49e1-aaf3-cbdb2e65acb2','d087a599-ff60-4c51-a700-01593eb9b659')`,
);
const batch = await db.query(
  `select summary from import_batches where id='cd3a7254-aaed-49ef-a7a5-a6921fe1e40d'`,
);
const paper = await db.query(
  `select title, expected_question_count, left(coalesce(instructions,''), 240) as instructions
   from exam_papers where id='67f3bcae-0024-44c5-9ec9-8a466b6aea51'`,
);
console.log(JSON.stringify({ attempts: attempts.rows, batch: batch.rows[0]?.summary, paper: paper.rows[0] }, null, 2));
await db.end();
