import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const c = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await c.connect();
await c.query(`
  delete from exam_paper_full_exam_pairs
  where objective_paper_id in (select id from exam_papers where year between 1991 and 1997)
     or theory_paper_id in (select id from exam_papers where year between 1991 and 1997)`);
const papers = await c.query(`select id from exam_papers where year between 1991 and 1997 and created_at > now() - interval '2 hours'`);
const ids = papers.rows.map((r) => r.id);
if (ids.length) {
  await c.query(`delete from attempt_answers where attempt_question_id in (
    select aq.id from attempt_questions aq join exam_attempts ea on ea.id=aq.attempt_id
    where ea.exam_paper_id = any($1::uuid[]))`, [ids]);
  await c.query(`delete from attempt_answer_keys where attempt_question_id in (
    select aq.id from attempt_questions aq join exam_attempts ea on ea.id=aq.attempt_id
    where ea.exam_paper_id = any($1::uuid[]))`, [ids]);
  await c.query(`delete from attempt_questions where attempt_id in (select id from exam_attempts where exam_paper_id = any($1::uuid[]))`, [ids]);
  await c.query(`delete from exam_attempts where exam_paper_id = any($1::uuid[])`, [ids]);
  await c.query(`delete from exam_paper_questions where paper_id = any($1::uuid[])`, [ids]);
  await c.query(`delete from exam_papers where id = any($1::uuid[])`, [ids]);
}
console.log("cleaned", ids.length);
await c.end();
