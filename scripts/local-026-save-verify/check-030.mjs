/** Reads back the publication verification state from the isolated database. */
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const deps = path.resolve(__dirname, "..", "local-016-ticket-reads-verify");
const pg = createRequire(path.join(deps, "package.json"))("pg");
const id = (n) => `23000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const PAPER_A = id(700);
const PAPER_B = id(750);

const db = new pg.Client({ connectionString: "postgres://postgres:postgres@127.0.0.1:55457/eps_026" });
await db.connect();

const papers = await db.query(
  `select id::text as id, status, expected_question_count, questions_confirmed, first_published_at is not null as first_published
   from public.exam_papers where id = any($1::uuid[]) order by id`,
  [[PAPER_A, PAPER_B]],
);
console.log("papers", papers.rows);

const statuses = await db.query(
  `select p.id::text as paper, q.status, count(*)::int as n
   from public.exam_papers p
   join public.exam_paper_questions epq on epq.paper_id = p.id
   join public.questions q on q.id = epq.question_id
   where p.id = any($1::uuid[]) group by 1, 2 order by 1, 2`,
  [[PAPER_A, PAPER_B]],
);
console.log("question statuses", statuses.rows);

const audit = await db.query(
  `select action, entity_id::text as entity, metadata
   from public.admin_audit_logs
   where entity_id = any($1::uuid[])
   order by created_at desc limit 12`,
  [[PAPER_A, PAPER_B]],
);
console.log(
  "audit",
  audit.rows.map((row) => ({
    action: row.action,
    entity: row.entity.slice(-4),
    keys: Object.keys(row.metadata ?? {}),
    expected: row.metadata?.expected_question_count ?? row.metadata?.count ?? row.metadata?.sourceNumber ?? null,
  })),
);

const numbers = await db.query(
  `select source_number, display_order from public.exam_paper_questions where paper_id = $1::uuid order by display_order limit 6`,
  [PAPER_A],
);
console.log("paper A first members", numbers.rows);

for (const paper of [PAPER_A, PAPER_B]) {
  const check = await db.query(`select public.exam_paper_publication_check($1::uuid) as value`, [paper]);
  const value = check.rows[0].value;
  console.log(paper.slice(-4), {
    publishable: value.publishable,
    paperIssues: value.paperIssues,
    missingDetails: value.missingDetails,
    drafts: value.draftQuestionIds.length,
    problems: value.problems.map((problem) => `${problem.sourceNumber}:${problem.reasons.join(",")}`),
  });
}

await db.end();
