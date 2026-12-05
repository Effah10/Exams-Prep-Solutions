import { createRequire } from "node:module";
import path from "node:path";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();

const versions = await db.query(
  `select version from supabase_migrations.schema_migrations order by version desc limit 12`,
);
console.log("versions", versions.rows);

const constraints = await db.query(`
  select conname, pg_get_constraintdef(oid) as def
  from pg_constraint
  where conrelid = 'public.exam_paper_questions'::regclass
    and pg_get_constraintdef(oid) ilike '%display_order%'
`);
console.log("constraints", constraints.rows);

const papers = await db.query(`
  select ep.id::text, ep.title, ep.paper_type::text, ep.status::text, count(epq.*)::int as members
  from exam_papers ep
  left join exam_paper_questions epq on epq.paper_id = ep.id
  where ep.paper_type = 'mixed'
    and (ep.title ilike '%Economics%' or ep.title ilike '%2025%' or ep.title ilike '%History%')
  group by ep.id
  order by ep.updated_at desc nulls last
  limit 15
`);
console.log("papers", papers.rows);

await db.end();
