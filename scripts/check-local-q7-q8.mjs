import { createRequire } from "node:module";
import path from "node:path";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();

const q7Id = "892cfe2e-8914-4faa-b74a-7e14c375168e";
const q8Id = "77643a5f-da96-4150-8ace-33747a3057c4";

const parts = (
  await db.query(
    `select tp.stable_key, left(coalesce(tss.working_content->'blocks'->0->>'text',''), 60) as text
     from theory_question_parts tp
     left join theory_suggested_solutions tss on tss.part_id = tp.id
     where tp.question_id = $1::uuid and tp.stable_key in ('a/i','a/ii')
     order by tp.stable_key`,
    [q7Id],
  )
).rows;
const marks = (
  await db.query(
    `select coalesce(sum(marks),0)::float as total from theory_marking_points where question_id = $1::uuid`,
    [q7Id],
  )
).rows[0];
const q8 = (
  await db.query(
    `select left(question_text, 140) as prompt,
            (question_text ~* 'High Dependency|Brain Drain|Wastage of Human') as leak,
            left(model_answer, 80) as ans
     from questions where id = $1::uuid`,
    [q8Id],
  )
).rows[0];

console.log(JSON.stringify({ parts, q7Marks: marks.total, q8 }, null, 2));
await db.end();
