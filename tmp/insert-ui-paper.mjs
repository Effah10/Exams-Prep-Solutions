import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const id = randomUUID();
const c = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await c.connect();
const s = await c.query("select id from subjects limit 1");
const title = `UI VERIFY ${id.slice(0, 8)}`;
await c.query(
  `insert into exam_papers (id,subject_id,title,paper_type,status,country_code) values ($1,$2,$3,'objective','draft','GH')`,
  [id, s.rows[0].id, title],
);
console.log(JSON.stringify({ id, title }));
await c.end();