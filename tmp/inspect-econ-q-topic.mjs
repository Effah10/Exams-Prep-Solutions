import { createRequire } from "node:module";
import path from "node:path";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
const row = (
  await db.query(
    `select q.topic_id::text, q.subject_id::text, t.name
     from questions q
     left join topics t on t.id = q.topic_id
     where q.id = 'e57f2f59-bded-4b57-962a-b166d1533a64'`,
  )
).rows[0];
const subjects = (await db.query(`select id::text, name from subjects where name ilike '%econom%'`)).rows;
console.log(JSON.stringify({ row, subjects }, null, 2));
await db.end();
