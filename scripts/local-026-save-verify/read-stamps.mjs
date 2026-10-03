import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const batchId = process.argv[2];
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, "..", "local-016-ticket-reads-verify", "package.json"));
const pg = require("pg");
pg.types.setTypeParser(1184, (value) => value);
const db = new pg.Client({ connectionString: "postgres://postgres:postgres@127.0.0.1:55457/eps_026" });
await db.connect();
const rows = await db.query(
  `select id::text, source_number, review_state, answer_confirmed, updated_at::text as updated_at,
          to_jsonb(updated_at) #>> '{}' as json_at
   from public.import_batch_items where batch_id = $1 order by sequence`,
  [batchId],
);
console.log(JSON.stringify(rows.rows, null, 2));
await db.end();
