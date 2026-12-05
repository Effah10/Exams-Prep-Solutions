import { createRequire } from "node:module";
import path from "node:path";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
const q8Id = "f7349cdb-aa97-446a-9a3a-72763d39c748";
const row = (
  await db.query(
    `select question_text, model_answer,
            (question_text ~* 'High Dependency|Brain Drain|Wastage of Human|Ways High Youth') as leak,
            (select count(*)::int from theory_marking_points where question_id = $1::uuid) as points,
            (select coalesce(sum(marks),0)::float from theory_marking_points where question_id = $1::uuid) as marks
     from questions where id = $1::uuid`,
    [q8Id],
  )
).rows[0];
const eight =
  (row.model_answer.match(/High Dependency Ratio/i) ? 1 : 0) +
  (row.model_answer.match(/Increased Social Unrest/i) ? 1 : 0) +
  (row.model_answer.match(/Increased Crime Rates/i) ? 1 : 0) +
  (row.model_answer.match(/Psychological and Health Issues/i) ? 1 : 0) +
  (row.model_answer.match(/Brain Drain/i) ? 1 : 0) +
  (row.model_answer.match(/Slowed Entrepreneurship/i) ? 1 : 0) +
  (row.model_answer.match(/Reduced Tax Revenue/i) ? 1 : 0) +
  (row.model_answer.match(/Wastage of Human Resources/i) ? 1 : 0);
console.log(
  JSON.stringify(
    {
      prompt: row.question_text,
      leak: row.leak,
      points: row.points,
      marks: row.marks,
      eightHeadingsInGuide: eight,
      modelStart: String(row.model_answer).slice(0, 120),
    },
    null,
    2,
  ),
);
await db.end();
