import { createRequire } from "node:module";
import path from "node:path";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
const qid = "57022b98-51b0-4381-beaa-a1abcb722bb8";
const q = (await db.query(`select model_answer from questions where id = $1`, [qid])).rows[0];
const pts = (await db.query(`select count(*)::int as n from theory_marking_points where question_id = $1`, [qid]))
  .rows[0];
const sug = (
  await db.query(
    `select stable_key, approval_status, working_content
     from theory_suggested_solutions
     where question_id = $1
     order by updated_at desc`,
    [qid],
  )
).rows;
console.log(JSON.stringify({ q, pts, sug }, null, 2));
await db.end();
