import { createRequire } from "node:module";
import path from "node:path";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const c = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await c.connect();
for (const t of [
  "admin_memberships",
  "questions",
  "question_options",
  "import_batches",
  "import_batch_items",
  "exam_papers",
  "exam_paper_questions",
  "profiles",
]) {
  const r = await c.query(
    "select column_name from information_schema.columns where table_schema='public' and table_name=$1 order by ordinal_position",
    [t],
  );
  console.log(t + ":", r.rows.map((x) => x.column_name).join(", "));
}
await c.end();
