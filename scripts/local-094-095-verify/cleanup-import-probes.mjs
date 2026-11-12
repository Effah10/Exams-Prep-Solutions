import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
await db.query("select set_config('eps.import_item_internal', '1', false)");
await db.query(
  `delete from public.import_batch_items
   where batch_id in (
     select id from public.import_batches
     where source_filename in ('dup.docx','questions.docx','answers.docx','interrupt.pdf','read-authz-probe.pdf')
   )`,
);
const deleted = await db.query(
  `delete from public.import_batches
   where source_filename in ('dup.docx','questions.docx','answers.docx','interrupt.pdf','read-authz-probe.pdf')
   returning id::text, source_filename`,
);
await db.query("select set_config('eps.import_item_internal', '0', false)");
console.log(JSON.stringify({ deleted: deleted.rows }, null, 2));
await db.end();
