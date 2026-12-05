import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const result = JSON.parse(fs.readFileSync("tmp/verify-q9-separate-import.json", "utf8"));
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
const admin = await db.query(`select id::text from profiles where role='admin' order by created_at limit 1`);
const subject = await db.query(`select subject_id::text from exam_papers where id = $1`, [result.paperId]);
const adminId = admin.rows[0].id;
const subjectId = subject.rows[0].subject_id;
const ids = [];
for (const title of ["Disposable Gov 1993 Objective", "Disposable History 2020 Mixed"]) {
  const id = randomUUID();
  await db.query(
    `insert into exam_papers (id, subject_id, title, year, paper_type, status, created_by, examination, country_code, duration_minutes)
     values ($1,$2,$3,2020,'objective','draft',$4,'WASSCE','GH',60)`,
    [id, subjectId, title, adminId],
  );
  ids.push(id);
}
await db.end();
console.log(JSON.stringify({ ids }, null, 2));
