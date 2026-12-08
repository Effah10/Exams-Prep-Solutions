import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();

const rows = await db.query(`
  select
    b.id,
    b.status,
    b.source_filename,
    b.exam_paper_id,
    b.import_group_id,
    b.source_sha256,
    p.title as paper_title,
    p.year,
    p.status as paper_status,
    p.paper_type,
    s.name as subject,
    (select count(*) from import_batch_items i where i.batch_id = b.id) as items,
    (select count(*) from import_batch_items i where i.batch_id = b.id and i.review_state = 'saved') as saved,
    (select count(*) from import_batch_items i where i.batch_id = b.id and i.saved_question_id is not null) as linked_q,
    (select count(*) from exam_paper_questions epq where epq.paper_id = b.exam_paper_id) as paper_q
  from import_batches b
  left join exam_papers p on p.id = b.exam_paper_id
  left join subjects s on s.id = p.subject_id
  where (s.name ilike '%social%' and p.year = 2024)
     or (s.name ilike '%english%' and p.year = 1993)
     or (b.source_filename ilike '%social%2024%')
     or (b.source_filename ilike '%english%1993%')
  order by s.name nulls last, p.year nulls last, b.updated_at desc
  limit 40
`);
console.log(JSON.stringify(rows.rows, null, 2));

const fn = await db.query(`
  select p.oid::regprocedure::text
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname='admin_import_workspace_page'
`);
console.log("workspace_page overloads", fn.rows);

await db.end();
