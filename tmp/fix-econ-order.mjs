import { createRequire } from "node:module";
import path from "node:path";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
const PAPER = "a4f0c1b6-30ca-47bc-bc7c-39aac42348f2";

await db.query("begin");
await db.query(`set constraints public.exam_paper_questions_display_order_key deferred`);
// Stage to free slots inside 1..500, then set canonical Mixed theory orders 250+source
await db.query(`
  update exam_paper_questions epq
  set display_order = 400 + sub.ord
  from (
    select question_id, row_number() over (order by display_order) as ord
    from exam_paper_questions
    where paper_id = $1
      and coalesce(membership_kind, 'theory') = 'theory'
  ) sub
  where epq.paper_id = $1 and epq.question_id = sub.question_id
`, [PAPER]);
await db.query(`
  update exam_paper_questions
  set display_order = 250 + source_number
  where paper_id = $1
    and coalesce(membership_kind, 'theory') = 'theory'
    and source_number is not null
`, [PAPER]);
await db.query(`set constraints public.exam_paper_questions_display_order_key immediate`);
await db.query("commit");

const bands = await db.query(`
  select coalesce(membership_kind,'?') as kind, count(*)::int n, min(display_order) min_o, max(display_order) max_o,
         array_agg(display_order order by display_order) orders,
         array_agg(source_number order by display_order) sources
  from exam_paper_questions where paper_id=$1 group by 1 order by 1
`, [PAPER]);
console.log(bands.rows);
const ok = await db.query(`select public.exam_paper_display_order_ok($1::uuid) ok`, [PAPER]);
const pub = await db.query(`select public.exam_paper_publication_check($1::uuid)->'paperIssues' issues`, [PAPER]);
console.log({ ok: ok.rows[0].ok, issues: pub.rows[0].issues });
await db.end();
