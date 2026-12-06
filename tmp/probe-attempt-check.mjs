import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
const r = await db.query(
  `select conname, pg_get_constraintdef(oid) as d from pg_constraint where conrelid = 'public.exam_attempts'::regclass and contype='c'`,
);
console.log(JSON.stringify(r.rows, null, 2));
await db.end();
