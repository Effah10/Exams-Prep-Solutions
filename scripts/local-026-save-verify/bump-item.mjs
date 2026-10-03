import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, "..", "local-016-ticket-reads-verify", "package.json"));
const pg = require("pg");
const [batchId, number] = process.argv.slice(2);
const db = new pg.Client({ connectionString: "postgres://postgres:postgres@127.0.0.1:55457/eps_026" });
await db.connect();
// Another tab edits the item after this browser loaded it.
await db.query("begin");
await db.query("select set_config('eps.import_item_internal', '1', true)");
const row = await db.query(
  `update public.import_batch_items
   set working = jsonb_set(working, '{questionText}', to_jsonb((working ->> 'questionText') || ' [second edit elsewhere]')), updated_at = now()
   where batch_id = $1 and source_number = $2 returning updated_at::text`,
  [batchId, Number(number)],
);
await db.query("commit");
console.log(JSON.stringify(row.rows[0]));
await db.end();
