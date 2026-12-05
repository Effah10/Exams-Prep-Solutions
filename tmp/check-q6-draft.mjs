import { createRequire } from "node:module";
import path from "node:path";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
const memberships = (
  await db.query(
    `select u.email, m.role, m.status, m.permissions
     from admin_memberships m
     join auth.users u on u.id = m.user_id
     where u.email ilike '%probe%' or u.email = '083-verify-fb65b237@example.local'`,
  )
).rows;
const drafts = (
  await db.query(
    `select id::text, stable_key, approval_status, left(working_content::text, 180) as wc, updated_at
     from theory_suggested_solutions
     where question_id = 'e57f2f59-bded-4b57-962a-b166d1533a64'
     order by updated_at desc`,
  )
).rows;
console.log(JSON.stringify({ memberships, drafts }, null, 2));
await db.end();
