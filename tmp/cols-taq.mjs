import { createRequire } from "node:module";
import path from "node:path";
const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
for (const table of ["theory_assessment_questions", "theory_assessment_marks", "theory_assessments"]) {
  const r = await db.query(
    `select column_name from information_schema.columns where table_schema='public' and table_name=$1 order by ordinal_position`,
    [table],
  );
  console.log(table, r.rows.map((x) => x.column_name).join(", "));
}
await db.end();
