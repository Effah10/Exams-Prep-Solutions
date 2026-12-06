import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const c = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await c.connect();
const rows = await c.query(`
  select id::text, paper_type::text, year,
         public.student_past_paper_reason(id) reason,
         duration_minutes, question_selection_rule, status::text
  from exam_papers
  where year=1996 and paper_type in ('objective','theory')
  order by paper_type`);
console.log(rows.rows);
if (rows.rows.length >= 2) {
  const obj = rows.rows.find((r) => r.paper_type === "objective");
  const th = rows.rows.find((r) => r.paper_type === "theory");
  const v = await c.query(`select public.student_full_exam_pair_valid($1::uuid,$2::uuid) v`, [obj.id, th.id]);
  console.log("valid", v.rows[0].v);
  const pair = await c.query(`select * from exam_paper_full_exam_pairs where objective_paper_id=$1::uuid`, [obj.id]);
  console.log("staff pair", pair.rows);
}
await c.end();
