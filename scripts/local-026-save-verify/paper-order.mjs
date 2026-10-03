import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, "..", "local-016-ticket-reads-verify", "package.json"));
const pg = require("pg");
const [paperId, batchId] = process.argv.slice(2);
const db = new pg.Client({ connectionString: "postgres://postgres:postgres@127.0.0.1:55457/eps_026" });
await db.connect();
const rows = (await db.query(
  `select epq.source_number as s, epq.display_order as o, epq.question_id::text as q,
          exists (select 1 from public.import_batch_items i where i.batch_id = $2 and i.saved_question_id = epq.question_id) as from_batch
   from public.exam_paper_questions epq where epq.paper_id = $1 order by epq.display_order`,
  [paperId, batchId],
)).rows;
const items = (await db.query(
  `select count(*) filter (where review_state = 'saved')::int as saved, count(distinct saved_question_id)::int as distinct_saved
   from public.import_batch_items where batch_id = $1`,
  [batchId],
)).rows[0];
const paper = (await db.query(`select status, title, expected_question_count from public.exam_papers where id = $1`, [paperId])).rows[0];
const sources = rows.map((row) => (row.from_batch ? row.s : `foreign:${row.s}`));
console.log(JSON.stringify({
  links: rows.length,
  distinctQuestions: new Set(rows.map((row) => row.q)).size,
  positionsContiguous: rows.every((row, i) => row.o === i + 1),
  numbersInOrder: rows.every((row, i) => i === 0 || row.s > rows[i - 1].s),
  order: sources.join(","),
  ...items,
  paper,
}, null, 1));
await db.end();
