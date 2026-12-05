import { createRequire } from "node:module";
import path from "node:path";
const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
const r = await db.query(
  `select column_name from information_schema.columns where table_schema='public' and table_name='import_batch_items' order by ordinal_position`,
);
console.log(r.rows.map((x) => x.column_name).join(", "));
await db.end();
