/** Confirms the original number correction persisted without reordering, and was audited. */
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const deps = path.resolve(__dirname, "..", "local-016-ticket-reads-verify");
const pg = createRequire(path.join(deps, "package.json"))("pg");

const db = new pg.Client({ connectionString: "postgres://postgres:postgres@127.0.0.1:55457/eps_026" });
await db.connect();
const members = await db.query(
  `select source_number, display_order from public.exam_paper_questions where paper_id = $1::uuid order by display_order limit 7`,
  ["23000000-0000-4000-8000-000000000750"],
);
console.log("members", members.rows);
const audit = await db.query(
  `select action, metadata from public.admin_audit_logs where action = 'update_exam_paper_question' order by created_at desc limit 2`,
);
console.log("audit", audit.rows);
await db.end();
