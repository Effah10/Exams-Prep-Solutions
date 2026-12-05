import { createRequire } from "node:module";
import path from "node:path";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();

const ASSET =
  "e31e623b-920f-441c-a5a1-cffc40bacb64/assets/q3/19_shape-diagram_synthetic_shape-diagram-p19.svg.png";
const questionText = `The diagram below is an electrical circuit showing two resistors connected in parallel.

Determine the effective resistance of the combination.

![Diagram for Q3](eps-asset:${ASSET})`;

const before = await db.query(`select question_text from public.questions where id = $1`, [
  "6517005c-ec69-478f-9b90-f89e47bb395a",
]);
await db.query(`update public.questions set question_text = $2, updated_at = now() where id = $1`, [
  "6517005c-ec69-478f-9b90-f89e47bb395a",
  questionText,
]);
const after = await db.query(`select question_text from public.questions where id = $1`, [
  "6517005c-ec69-478f-9b90-f89e47bb395a",
]);
console.log(
  JSON.stringify(
    {
      beforeHadMarker: String(before.rows[0]?.question_text || "").includes("eps-asset:"),
      afterHadMarker: String(after.rows[0]?.question_text || "").includes("eps-asset:"),
      reusedPath: ASSET,
    },
    null,
    2,
  ),
);
await db.end();
