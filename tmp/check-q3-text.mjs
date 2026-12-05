import { createRequire } from "node:module";
import path from "node:path";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
const r = await db.query(`select question_text from public.questions where id = $1`, [
  "6517005c-ec69-478f-9b90-f89e47bb395a",
]);
console.log(r.rows[0]?.question_text);
await db.end();
