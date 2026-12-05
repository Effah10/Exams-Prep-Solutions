import { createRequire } from "node:module";
import path from "node:path";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const c = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await c.connect();
const r = await c.query(`
  select pg_get_constraintdef(oid) as def
  from pg_constraint
  where conname = 'import_batch_items_review_state_check'
`);
console.log(r.rows[0]?.def);
const vals = await c.query(`select distinct review_state from import_batch_items order by 1`);
console.log(vals.rows);
await c.end();
