import { createRequire } from "node:module";
import path from "node:path";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
const r = await db.query(
  `select column_name from information_schema.columns where table_schema='public' and table_name='question_options' order by 1`,
);
console.log(r.rows.map((x) => x.column_name).join(","));
const sample = await db.query(
  `select * from public.question_options where question_id = $1 limit 1`,
  ["6517005c-ec69-478f-9b90-f89e47bb395a"],
);
console.log(Object.keys(sample.rows[0] || {}));
console.log(sample.rows[0]);
await db.end();
