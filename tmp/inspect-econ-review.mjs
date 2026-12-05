import { createRequire } from "node:module";
import path from "node:path";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();

const papers = await db.query(
  `select id::text, title, year, paper_type,
          (select count(*)::int from exam_paper_questions epq where epq.paper_id = exam_papers.id) as members
   from exam_papers
   where year = 2025 and (title ilike '%Economics%' or title ilike '%COMPLETE%')
   order by created_at desc
   limit 10`,
);
console.log("papers", papers.rows);

const id =
  papers.rows.find((r) => r.members === 58)?.id ||
  papers.rows.find((r) => /mixed/i.test(`${r.title} ${r.paper_type}`))?.id ||
  papers.rows[0]?.id;
console.log("using", id);

const q = await db.query(
  `select epq.display_order, epq.source_number, epq.marks as paper_marks, q.id::text,
          left(q.question_text, 160) as stem,
          length(coalesce(q.model_answer,'')) as model_len,
          left(coalesce(q.model_answer,''), 100) as model,
          (select count(*)::int from theory_marking_points tmp where tmp.question_id = q.id) as point_count,
          (select coalesce(sum(tmp.marks),0) from theory_marking_points tmp where tmp.question_id = q.id) as point_sum
   from exam_paper_questions epq
   join questions q on q.id = epq.question_id
   where epq.paper_id = $1::uuid
     and q.question_type = 'theory'
     and epq.source_number in (1, 2, 8, 32)
   order by epq.source_number`,
  [id],
);
console.log("theory rows", q.rows);

const pts = await db.query(
  `select epq.source_number, tmp.display_order, tmp.marks, left(tmp.point_text, 80) as text
   from exam_paper_questions epq
   join theory_marking_points tmp on tmp.question_id = epq.question_id
   where epq.paper_id = $1::uuid and epq.source_number in (2, 8)
   order by epq.source_number, tmp.display_order`,
  [id],
);
console.log("points", pts.rows);

const sug = await db.query(
  `select epq.source_number, tss.approval_status, tss.provenance, left(tss.working_content::text, 120) as working
   from exam_paper_questions epq
   join theory_suggested_solutions tss on tss.question_id = epq.question_id and tss.part_id is null
   where epq.paper_id = $1::uuid and epq.source_number in (1, 2, 8)
   order by epq.source_number`,
  [id],
);
console.log("suggestions", sug.rows);

const scheme = await db.query(
  `select id::text, version, status, source, verified, conflicts, rules
   from exam_paper_marking_schemes
   where paper_id = $1::uuid
   order by version desc limit 2`,
  [id],
);
console.log("schemes", JSON.stringify(scheme.rows, null, 2));

await db.end();
