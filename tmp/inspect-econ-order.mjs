import { createRequire } from "node:module";
import path from "node:path";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
const PAPER = "a4f0c1b6-30ca-47bc-bc7c-39aac42348f2";

const bands = await db.query(`
  select coalesce(epq.membership_kind, case when q.question_type='theory' then 'theory' else 'objective' end) as kind,
         count(*)::int as n,
         min(epq.display_order) as min_o,
         max(epq.display_order) as max_o,
         array_agg(epq.display_order order by epq.display_order) as orders,
         array_agg(epq.source_number order by epq.display_order) as sources
  from exam_paper_questions epq
  join questions q on q.id = epq.question_id
  where epq.paper_id = $1
  group by 1
`, [PAPER]);
console.log(JSON.stringify(bands.rows, null, 2));

const dups = await db.query(`
  select display_order, count(*) from exam_paper_questions where paper_id=$1 group by 1 having count(*)>1
`, [PAPER]);
console.log("dups", dups.rows);

const ok = await db.query(`select public.exam_paper_display_order_ok($1::uuid) as ok`, [PAPER]);
console.log("ok", ok.rows[0]);

const paper = await db.query(`select paper_type::text, title from exam_papers where id=$1`, [PAPER]);
console.log("paper", paper.rows[0]);

await db.end();
