import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, "..", "local-016-ticket-reads-verify", "package.json"));
const pg = require("pg");
const db = new pg.Client({ connectionString: "postgres://postgres:postgres@127.0.0.1:55457/eps_026" });
await db.connect();
const rows = await db.query(`
  select p.id::text as paper_id, p.title, epq.source_number, epq.question_id::text
  from public.exam_papers p
  join public.exam_paper_questions epq on epq.paper_id = p.id
  where p.title = 'Disposable objective' and epq.source_number in (40, 41)
  order by epq.source_number
`);
console.log(JSON.stringify(rows.rows, null, 2));
await db.end();
