import { createRequire } from "node:module";
import path from "node:path";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
const r = await db.query(`
  select id::text, status, left(question_text, 800) as qt, left(coalesce(explanation,''), 300) as ex,
         question_text ~ 'eps-asset:' as has_marker,
         length(question_text) as qt_len
  from public.questions
  where question_text ilike '%two resistors connected in parallel%'
  order by updated_at desc nulls last
  limit 5
`);
console.log(JSON.stringify(r.rows, null, 2));

const items = await db.query(`
  select i.id::text, i.source_number, i.review_state, i.saved_question_id::text,
         left(i.working->>'questionText', 500) as wt,
         i.working->'assets' as assets
  from public.import_batch_items i
  where i.source_number = 3
    and (i.working->>'questionText') ilike '%two resistors connected in parallel%'
  order by i.updated_at desc nulls last
  limit 3
`);
console.log("import items", JSON.stringify(items.rows, null, 2));
await db.end();
