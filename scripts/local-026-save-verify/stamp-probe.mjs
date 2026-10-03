import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, "..", "local-016-ticket-reads-verify", "package.json"));
const pg = require("pg");
pg.types.setTypeParser(1114, (value) => value);
pg.types.setTypeParser(1184, (value) => value);
const db = new pg.Client({ connectionString: "postgres://postgres:postgres@127.0.0.1:55457/eps_026" });
await db.connect();

const fn = await db.query(`
  select p.proname, pg_get_function_identity_arguments(p.oid) as args, pg_get_function_result(p.oid) as result
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in ('admin_save_import_item', 'admin_bulk_confirm_import_answers')
`);
console.log("FUNCTIONS", JSON.stringify(fn.rows, null, 2));

const sample = await db.query(`
  select id::text, review_state, answer_confirmed, updated_at::text as text,
         to_jsonb(updated_at) #>> '{}' as json,
         updated_at
  from public.import_batch_items
  order by updated_at desc
  limit 3
`);
console.log("SAMPLES", JSON.stringify(sample.rows, null, 2));

const formats = [
  "2026-10-02T13:05:31.123456+00:00",
  "2026-10-02T13:05:31.123456Z",
  "2026-10-02 13:05:31.123456+00",
  "2026-10-02T13:05:31.999600+00:00",
  "2026-10-02 13:05:31.999600+00",
];
for (const value of formats) {
  const parsed = Date.parse(value);
  const iso = Number.isNaN(parsed) ? "NaN" : new Date(value).toISOString();
  console.log("JS", JSON.stringify({ value, parsed, iso }));
}

if (sample.rows[0]) {
  const text = sample.rows[0].text;
  const json = sample.rows[0].json;
  const variants = [text, json, new Date(text).toISOString(), new Date(json).toISOString()];
  for (const value of variants) {
    const cmp = await db.query(
      `select $2::timestamptz as casted, $2::timestamptz is distinct from updated_at as mismatch, updated_at::text as stored
       from public.import_batch_items where id = $1::uuid`,
      [sample.rows[0].id, value],
    );
    console.log("CMP", JSON.stringify({ sent: value, ...cmp.rows[0] }));
  }
}

await db.end();
