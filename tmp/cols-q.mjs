import { createRequire } from "node:module";
import path from "node:path";
const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
const q = await db.query(
  `select column_name from information_schema.columns where table_schema='public' and table_name='questions' order by ordinal_position`,
);
console.log(q.rows.map((r) => r.column_name).join(","));
const p = await db.query(
  `select column_name from information_schema.columns where table_schema='public' and table_name='exam_papers' and column_name like '%by%'`,
);
console.log("paper", p.rows.map((r) => r.column_name));
await db.end();
