import { createRequire } from "node:module";
import path from "node:path";
const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
const r = await db.query(
  `select column_name from information_schema.columns where table_schema='public' and table_name='admin_memberships' order by ordinal_position`,
);
console.log(r.rows.map((x) => x.column_name).join(","));
const u = await db.query(`select u.id::text, u.email, m.level::text, m.status::text from auth.users u join admin_memberships m on m.user_id=u.id limit 5`);
console.log(u.rows);
await db.end();
