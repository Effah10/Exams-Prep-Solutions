import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
const years = [1991, 1993, 1994, 1995, 1996, 1997, 1998, 1999, 2001, 2002];
const papers = await db.query(`select id from exam_papers where year = any($1::int[])`, [years]);
for (const p of papers.rows) {
  await db.query(`delete from exam_paper_full_exam_pairs where objective_paper_id=$1 or theory_paper_id=$1`, [p.id]).catch(() => null);
  await db.query(`delete from ranking_entries where exam_paper_id=$1`, [p.id]).catch(() => null);
  await db.query(
    `delete from attempt_answers where attempt_question_id in (
       select id from attempt_questions where attempt_id in (select id from exam_attempts where exam_paper_id=$1)
     )`,
    [p.id],
  ).catch(() => null);
  await db.query(
    `delete from attempt_answer_keys where attempt_question_id in (
       select id from attempt_questions where attempt_id in (select id from exam_attempts where exam_paper_id=$1)
     )`,
    [p.id],
  ).catch(() => null);
  await db.query(
    `delete from attempt_questions where attempt_id in (select id from exam_attempts where exam_paper_id=$1)`,
    [p.id],
  ).catch(() => null);
  await db.query(`delete from exam_attempts where exam_paper_id=$1`, [p.id]).catch(() => null);
  await db.query(`delete from exam_paper_questions where paper_id=$1`, [p.id]).catch(() => null);
  await db.query(`delete from exam_papers where id=$1`, [p.id]).catch(() => null);
}
console.log("cleaned", papers.rowCount);
await db.end();
