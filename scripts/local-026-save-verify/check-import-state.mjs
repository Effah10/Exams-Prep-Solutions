/** Integrity read of the seeded import batch and its paper after the conflict errors. */
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const deps = path.resolve(__dirname, "..", "local-016-ticket-reads-verify");
const pg = createRequire(path.join(deps, "package.json"))("pg");
const id = (n) => `23000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const db = new pg.Client({ connectionString: "postgres://postgres:postgres@127.0.0.1:55457/eps_026" });
await db.connect();

const states = await db.query(
  `select review_state, count(*)::int as n from public.import_batch_items where batch_id = $1::uuid group by 1 order by 1`,
  [id(160)],
);
console.log("batch 160 item states:", states.rows);

const orphans = await db.query(
  `select count(*)::int as n from public.import_batch_items
   where batch_id = $1::uuid and review_state = 'saved' and saved_question_id is null`,
  [id(160)],
);
console.log("saved items with no question:", orphans.rows[0].n);

const members = await db.query(
  `select source_number, display_order from public.exam_paper_questions where paper_id = $1::uuid order by display_order`,
  [id(30)],
);
console.log("paper 30 members:", members.rows.length, members.rows.slice(0, 8));

const dupes = await db.query(
  `select paper_id::text as paper, source_number, count(*)::int as n
   from public.exam_paper_questions group by 1, 2 having count(*) > 1`,
);
console.log("duplicate original numbers anywhere:", dupes.rows);

const gaps = await db.query(
  `select p.id::text as paper, count(*)::int as members, min(epq.display_order) as lo, max(epq.display_order) as hi
   from public.exam_papers p join public.exam_paper_questions epq on epq.paper_id = p.id
   group by p.id order by p.id`,
);
console.log("display order ranges:", gaps.rows.map((row) => ({ paper: row.paper.slice(-4), members: row.members, lo: row.lo, hi: row.hi })));

await db.end();
