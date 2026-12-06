import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const c = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await c.connect();

const def = await c.query(`
  select p.oid::regprocedure::text sig, pg_get_function_identity_arguments(p.oid) args
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname='student_start_past_paper'`);
console.log("overloads", def.rows);

const student = (await c.query(`select id::text from public.profiles where role='student' and is_active order by created_at limit 1`)).rows[0];
const paper = (await c.query(`select id::text, duration_minutes, paper_type::text from exam_papers where year=1991 and paper_type='objective' order by created_at desc limit 1`)).rows[0];
console.log("student", student, "paper", paper);

await c.query("begin");
await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [student.id]);
await c.query(`select set_config('request.jwt.claim.role', 'authenticated', true)`);
await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: student.id, role: "authenticated" })]);
await c.query(`set local role authenticated`);
try {
  const r = await c.query(`select public.student_start_past_paper($1::uuid, gen_random_uuid(), null) r`, [paper.id]);
  console.log("ok", r.rows[0].r.attemptId, r.rows[0].r.section, r.rows[0].r.expiresAt);
  await c.query("rollback");
} catch (e) {
  console.error("FAIL", e.message);
  console.error("detail", e.detail, e.hint, e.where);
  await c.query("rollback");
}
await c.end();
