import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, "..", "local-016-ticket-reads-verify", "package.json"));
const pg = require("pg");
pg.types.setTypeParser(1184, (value) => value);
const db = new pg.Client({ connectionString: "postgres://postgres:postgres@127.0.0.1:55457/eps_026" });
await db.connect();
const editor = "23000000-0000-4000-8000-000000000002";

async function asUser(sql, params) {
  await db.query("begin");
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [editor]);
  await db.query("select set_config('request.jwt.claim.role', 'authenticated', true)");
  await db.query("set local role authenticated");
  try {
    const out = await db.query(sql, params);
    await db.query("rollback");
    return out;
  } catch (error) {
    await db.query("rollback");
    return { error: error.message, code: error.code };
  }
}

const saved = await db.query(`
  select id::text, updated_at::text, review_state, saved_question_id::text, working
  from public.import_batch_items
  where review_state = 'saved' and saved_question_id is not null
  order by updated_at desc limit 1
`);
const row = saved.rows[0];
console.log("SAVED_ROW", row.id, row.updated_at, row.review_state);
const working = row.working;
working.explanation = `${working.explanation ?? ""} self-conflict probe`;
const exact = await asUser(
  `select public.admin_save_import_item($1,$2::timestamptz,$3::jsonb,$4,$5,$6,$7) as value`,
  [row.id, row.updated_at, JSON.stringify(working), true, null, null, null],
);
console.log("EXACT_SAVE", exact.error ? exact : "ok " + JSON.stringify(exact.rows?.[0]?.value));

const stale = await asUser(
  `select public.admin_save_import_item($1,$2::timestamptz,$3::jsonb,$4,$5,$6,$7) as value`,
  [row.id, "2020-01-01T00:00:00.000Z", JSON.stringify(working), true, null, null, null],
);
console.log("STALE_SAVE", stale.error ?? stale.rows?.[0]?.value);

const ms = new Date(row.updated_at).toISOString();
const truncated = await asUser(
  `select public.admin_save_import_item($1,$2::timestamptz,$3::jsonb,$4,$5,$6,$7) as value`,
  [row.id, ms, JSON.stringify(working), true, null, null, null],
);
console.log("TRUNCATED_SAVE", { sent: ms, stored: row.updated_at, result: truncated.error ?? "ok" });

await db.end();
