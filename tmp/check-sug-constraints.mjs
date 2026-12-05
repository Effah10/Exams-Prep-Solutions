import { createRequire } from "node:module";
import path from "node:path";
const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
const r = await db.query(
  `select conname, pg_get_constraintdef(oid) as def
   from pg_constraint
   where conrelid = 'public.theory_suggested_solutions'::regclass`,
);
console.log(r.rows);
await db.end();
