import { createRequire } from "node:module";
import path from "node:path";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
const cols = (
  await db.query(
    `select column_name from information_schema.columns where table_schema='public' and table_name='topics' order by 1`,
  )
).rows;
const sample = (await db.query(`select * from topics where subject_id = '0364f44b-3350-4ae9-8b02-cff04ad251ea' limit 5`))
  .rows;
const any = (await db.query(`select id::text, subject_id::text, name from topics limit 5`)).rows;
console.log(JSON.stringify({ cols, sample, any }, null, 2));
await db.end();
