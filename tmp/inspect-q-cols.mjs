import { createRequire } from "node:module";
import path from "node:path";
const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
const cols = (
  await db.query(
    `select column_name, is_nullable from information_schema.columns
     where table_schema='public' and table_name='questions' order by ordinal_position`,
  )
).rows;
const paperCols = (
  await db.query(
    `select column_name from information_schema.columns
     where table_schema='public' and table_name='exam_papers' order by 1`,
  )
).rows.map((r) => r.column_name);
console.log(JSON.stringify({ cols, paperCols }, null, 2));
await db.end();
