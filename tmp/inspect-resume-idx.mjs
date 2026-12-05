import { createRequire } from "node:module";
import path from "node:path";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const c = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await c.connect();
const idx = await c.query(`
  select indexname, indexdef
  from pg_indexes
  where tablename = 'import_batches' and indexname like '%resume%'
`);
console.log(idx.rows);
const leftovers = await c.query(`
  select id::text, separate_import, status, source_filename, created_at
  from import_batches
  where source_sha256 = '211ed575086cf0cc194df0748b6e5710a97b0f879ceb65b7fcd54e49cf45b3bc'
`);
console.log("leftovers", leftovers.rows);
await c.end();
