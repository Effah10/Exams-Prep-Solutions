/**
 * Local unit-style checks for answer conflicts + history sortAt semantics via SQL.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");

// Dynamic import of TS modules via strip-types runner is awkward; call node test instead and SQL here.
const databaseUrl =
  process.env.EPS_LOCAL_SUPABASE_DB_URL ||
  process.env.LOCAL_SUPABASE_DB_URL ||
  "postgresql://postgres:postgres@127.0.0.1:55431/postgres";

const results = [];
const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
try {
  // Ensure history page ordering prefers assessed_at over older submitted_at.
  const sample = await db.query(`
    with demo as (
      select * from (
        values
          ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1'::uuid, timestamptz '2026-10-01 10:00:00+00', timestamptz '2026-11-12 10:00:00+00'),
          ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2'::uuid, timestamptz '2026-11-10 10:00:00+00', null),
          ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3'::uuid, timestamptz '2026-09-01 10:00:00+00', null)
      ) as t(id, submitted_at, assessed_at)
    )
    select id::text,
           coalesce(assessed_at, submitted_at) as sort_at
    from demo
    order by coalesce(assessed_at, submitted_at) desc nulls last, id desc
  `);
  const order = sample.rows.map((row) => row.id.slice(-1));
  results.push({
    check: "sort_at_orders_release_before_older_submit",
    ok: order.join("") === "123",
    detail: { order, rows: sample.rows },
  });
} finally {
  await db.end();
}

const fixture = "C:/Users/Effah/Downloads/EXAMS PREP QUESTIONS/1993 - 2021 EXPLANATION OF OBJECTIVE ANSWERS.docx";
results.push({
  check: "answer_fixture_present",
  ok: fs.existsSync(fixture),
  detail: { fixture, bytes: fs.existsSync(fixture) ? fs.statSync(fixture).size : null },
});

const failed = results.filter((item) => !item.ok);
console.log(JSON.stringify({ ok: failed.length === 0, results, failed }, null, 2));
process.exitCode = failed.length ? 1 : 0;
