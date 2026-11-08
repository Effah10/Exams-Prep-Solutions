import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55422/postgres" });
await db.connect();
const rows = await db.query(`
  select c.id, c.title, count(t.id)::int as turns
  from public.student_tutor_conversations c
  left join public.student_tutor_turns t on t.conversation_id = c.id
  where c.title is not null
  group by c.id, c.title
  order by count(t.id) desc, c.updated_at desc
  limit 8
`);
console.log(JSON.stringify(rows.rows, null, 2));
await db.end();
