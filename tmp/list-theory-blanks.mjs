import { createRequire } from "node:module";
import path from "node:path";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
const paper = "a4f0c1b6-30ca-47bc-bc7c-39aac42348f2";
const rows = (
  await db.query(
    `select epq.source_number, q.id::text as question_id,
            left(q.question_text, 100) as prompt,
            coalesce(nullif(trim(q.model_answer), ''), '') as model_answer,
            (select count(*)::int from theory_marking_points tmp where tmp.question_id = q.id) as point_count
     from exam_paper_questions epq
     join questions q on q.id = epq.question_id
     where epq.paper_id = $1::uuid and q.question_type = 'theory'
     order by epq.source_number`,
    [paper],
  )
).rows;
console.log(
  JSON.stringify(
    rows.map((r) => ({
      sn: r.source_number,
      id: r.question_id,
      blank: !r.model_answer && r.point_count === 0,
      answerLen: r.model_answer.length,
      points: r.point_count,
      prompt: r.prompt,
    })),
    null,
    2,
  ),
);
await db.end();
