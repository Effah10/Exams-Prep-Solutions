// Rehearses docs/deploy/018-deploy-poykjcgbbjgbvzacyemm.sql against a LOCAL Supabase stack
// reset with migrations up to 017 only (018 moved aside), connecting as the non-superuser
// `postgres` role like the Dashboard SQL Editor. Refuses any non-loopback host.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const pg = createRequire(path.join(repoRoot, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");

const SUPER_ID = "38e7ed75-a6d3-4123-bc54-24d087bdd60d";
const url = process.env.EPS_LOCAL_SUPABASE_DB_URL;
if (!url) throw new Error("Set EPS_LOCAL_SUPABASE_DB_URL to the local Supabase database URL.");
const host = new URL(url).hostname;
if (!["127.0.0.1", "localhost", "[::1]", "::1"].includes(host)) {
  throw new Error(`Refusing non-local database host "${host}". This rehearsal never touches a remote project.`);
}

const deploySql = fs.readFileSync(path.join(repoRoot, "docs", "deploy", "018-deploy-poykjcgbbjgbvzacyemm.sql"), "utf8");
const results = [];
const check = (name, ok, detail = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` :: ${detail}` : ""}`);
};

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const pre = await client.query(`select to_regclass('public.admin_memberships') as m,
      to_regclass('public.student_subject_pins') as pins,
      (select rolsuper from pg_roles where rolname = current_user) as superuser`);
  if (pre.rows[0].m) throw new Error("018 is already applied. Move 018 aside and run `npx supabase db reset --local` first.");
  if (!pre.rows[0].pins) throw new Error("017 is missing. Reset with migrations through 017.");
  console.log(`Target: local Supabase ${host}, role superuser=${pre.rows[0].superuser}`);

  await client.query(`insert into auth.users (id, email, email_confirmed_at) values ($1, 'tabtechsystems@gmail.com', now())`, [SUPER_ID]);
  await client.query(`update public.profiles set role = 'admin', full_name = 'Tabtech Systems' where id = $1`, [SUPER_ID]);

  let out;
  try {
    const res = await client.query(deploySql);
    out = { ok: true, rows: (Array.isArray(res) ? res.at(-1) : res).rows };
  } catch (error) {
    await client.query("rollback").catch(() => {});
    out = { ok: false, error: error.message };
  }
  check("deploy file commits on real Supabase", out.ok, out.ok ? JSON.stringify(out.rows) : out.error);
  const row = out.rows?.[0] ?? {};
  check("selected account is the live super admin", row.user_id === SUPER_ID && row.level === "super_admin" && row.live === true);

  let again;
  try {
    await client.query(deploySql);
    again = { ok: true };
  } catch (error) {
    await client.query("rollback").catch(() => {});
    again = { ok: false, error: error.message };
  }
  check("second run is refused by preflight", !again.ok && /part of 018 already exists/.test(again.error), again.error);
} finally {
  await client.end().catch(() => {});
}

const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} PASS`);
if (failed) process.exitCode = 1;
