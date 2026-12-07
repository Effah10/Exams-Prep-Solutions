import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const c = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await c.connect();

// Simulate broken prod: finalize referencing missing column
const broken = await c.query(`
  do $$
  begin
    begin
      perform 1 from public.exam_attempts where false and section_mode is null;
      raise notice 'column ok';
    exception when undefined_column then
      raise notice 'undefined_column as expected in test harness only';
    end;
  end $$;
`);

const submit = await c.query(`
  select p.oid::regprocedure::text
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname='student_learning_submit'
  order by 1`);

const payloadHasSection = await c.query(`
  select pg_get_functiondef(p.oid) d
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname='student_learning_payload'
  limit 1`);

console.log(JSON.stringify({
  submitOverloads: submit.rows.map((r) => r.oid),
  payloadMentionsSection: /section/i.test(payloadHasSection.rows[0]?.d || ""),
  payloadMentionsAttemptSectionPayload: /attempt_section_payload/.test(payloadHasSection.rows[0]?.d || ""),
}, null, 2));

await c.end();
