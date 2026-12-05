import { createRequire } from "node:module";
import path from "node:path";
const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
const Q = "85d62160-923e-4e77-bc04-735df9b1c014";
const q = await db.query(`select model_answer, updated_at::text from questions where id=$1`, [Q]);
const pts = await db.query(
  `select point_text, marks::float8 as marks, display_order from theory_marking_points where question_id=$1 order by display_order`,
  [Q],
);
console.log(JSON.stringify({ question: q.rows[0], points: pts.rows }, null, 2));
if (!pts.rows.length) throw new Error("marks not persisted");
if (!String(q.rows[0].model_answer || "").includes("Local verify model answer")) throw new Error("model answer missing");
await db.end();
console.log("OK persisted");
