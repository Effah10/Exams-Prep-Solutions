import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { sample50DocxBytes } from "./sample-docx.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(__dirname, "..", "local-016-ticket-reads-verify", "package.json"));
const pg = require("pg");
const db = new pg.Client({ connectionString: "postgres://postgres:postgres@127.0.0.1:55457/eps_026" });
const editor = "23000000-0000-4000-8000-000000000002";
const subject = "44444444-4444-4444-8444-444444444444";
const tag = process.argv[2] ?? `run-${Date.now().toString(36)}`;

fs.writeFileSync(path.join(__dirname, "sample.docx"), sample50DocxBytes(tag, [7, 23]));
await db.connect();
const subjectRow = await db.query(`select name from public.subjects where id = $1`, [subject]);
// Untitled like papers created by the current form, so the generated name is what every page must show.
const paper = await db.query(
  `insert into public.exam_papers (subject_id, title, year, paper_type, duration_minutes, expected_question_count, status, created_by, updated_by)
   values ($1, null, 2019, 'objective', 60, 50, 'draft', $2, $2)
   returning id::text`,
  [subject, editor],
);
console.log(JSON.stringify({ tag, subject: subjectRow.rows[0]?.name, paperId: paper.rows[0].id }));
await db.end();
