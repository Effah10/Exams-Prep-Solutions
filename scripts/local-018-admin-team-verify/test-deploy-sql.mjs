// Local-only: exercises docs/deploy/018-deploy-poykjcgbbjgbvzacyemm.sql against embedded Postgres
// shaped like the preflight results (017 applied, history through 006, ensure_rls event trigger).
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const migrationsDir = path.join(repoRoot, "supabase", "migrations");
const depsDir = path.join(repoRoot, "scripts", "local-016-ticket-reads-verify");
const dataDir = path.join(__dirname, ".pgdata-deploy");
const port = 55442;
const pg = createRequire(path.join(depsDir, "package.json"))("pg");
const EmbeddedPostgres = (await import(pathToFileURL(path.join(depsDir, "node_modules", "embedded-postgres", "dist", "index.js")).href)).default;

const SUPER_ID = "38e7ed75-a6d3-4123-bc54-24d087bdd60d";
const deployPath = path.join(repoRoot, "docs", "deploy", "018-deploy-poykjcgbbjgbvzacyemm.sql");
const deploySql = fs.readFileSync(deployPath, "utf8");
const migrationFile = fs.readdirSync(migrationsDir).find((f) => f.includes("_018_"));
const migrationSql = fs.readFileSync(path.join(migrationsDir, migrationFile), "utf8");

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` :: ${detail}` : ""}`);
};

// Verbatim embedding
const begin = deploySql.indexOf("-- >>>>> BEGIN VERBATIM");
const beginEnd = deploySql.indexOf("\n", begin) + 1;
const end = deploySql.indexOf("-- <<<<< END VERBATIM");
const embedded = deploySql.slice(beginEnd, end);
const sha = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex");
check("embedded 018 is byte-identical to the repository migration", embedded === migrationSql, sha(embedded));
check("no unresolved placeholders", !/<[A-Z_]+>|TODO|FIXME|\bxxx\b/i.test(deploySql.slice(0, begin) + deploySql.slice(end)));
check("single begin / commit around everything", /^begin;$/m.test(deploySql.slice(0, begin)) && /^commit;$/m.test(deploySql.slice(end)));

fs.rmSync(dataDir, { recursive: true, force: true });
const postgres = new EmbeddedPostgres({ databaseDir: dataDir, user: "postgres", password: "postgres", port, persistent: false });
await postgres.initialise();
await postgres.start();
const cfg = (database) => ({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database });

async function withDb(name, fn) {
  const c = new pg.Client(cfg(name));
  await c.connect();
  try { return await fn(c); } finally { await c.end().catch(() => {}); }
}

async function runDeploy(c) {
  try {
    const res = await c.query(deploySql);
    const last = Array.isArray(res) ? res[res.length - 1] : res;
    return { ok: true, rows: last.rows };
  } catch (error) {
    await c.query("rollback").catch(() => {});
    return { ok: false, error: error.message };
  }
}

async function state(c) {
  const { rows } = await c.query(`select
      to_regtype('public.admin_level') is not null as has_type,
      to_regclass('public.admin_memberships') is not null as has_memberships,
      to_regprocedure('public.admin_save_question_core(jsonb)') is not null as has_core,
      to_regprocedure('public.admin_save_question(jsonb)') is not null as has_save,
      (select count(*)::int from pg_policies where policyname = 'subjects_admin_all') as old_policy`);
  return rows[0];
}
const untouched = (s) => !s.has_type && !s.has_memberships && !s.has_core && s.has_save && s.old_policy === 1;

try {
  await withDb("postgres", (c) => c.query(`create database eps_base with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'`));
  await withDb("eps_base", async (c) => {
    await c.query(fs.readFileSync(path.join(repoRoot, "scripts", "local-011-verify", "auth_stub.sql"), "utf8"));
    await c.query(`
      alter table auth.users add column if not exists raw_app_meta_data jsonb not null default '{}'::jsonb;
      alter table auth.users add column if not exists email_confirmed_at timestamptz;
      alter table auth.users add column if not exists banned_until timestamptz;
      alter table auth.users add column if not exists deleted_at timestamptz;
      alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
      alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
      create schema supabase_migrations;
      create table supabase_migrations.schema_migrations (version text primary key, statements text[], name text);`);
    const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith(".sql") && !f.includes("_018_")).sort();
    for (const file of files) {
      if (file.includes("_013_")) await c.query(fs.readFileSync(path.join(repoRoot, "scripts", "local-013-grants-verify", "storage_stub.sql"), "utf8"));
      await c.query(fs.readFileSync(path.join(migrationsDir, file), "utf8"));
    }
    for (const file of files.filter((f) => f <= "20260914180100_z")) {
      await c.query(`insert into supabase_migrations.schema_migrations (version, name) values ($1, $2)`, [file.slice(0, 14), file.slice(15, -4)]);
    }
    // Same event trigger as the live project (preflight Q6).
    await c.query(`
      create or replace function public.rls_auto_enable() returns event_trigger language plpgsql security definer
      set search_path to 'pg_catalog' as $f$
      declare cmd record;
      begin
        for cmd in select * from pg_event_trigger_ddl_commands()
          where command_tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO') and object_type in ('table','partitioned table')
        loop
          if cmd.schema_name is not null and cmd.schema_name in ('public') then
            begin
              execute format('alter table if exists %s enable row level security', cmd.object_identity);
            exception when others then raise log 'rls_auto_enable: failed on %', cmd.object_identity;
            end;
          end if;
        end loop;
      end $f$;
      create event trigger ensure_rls on ddl_command_end
        when tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO') execute function public.rls_auto_enable();`);
    await c.query(`insert into auth.users (id, email, email_confirmed_at) values ($1, 'tabtechsystems@gmail.com', now() - interval '13 days'),
      ('11111111-1111-4111-8111-111111111111', 'student@example.test', now())`, [SUPER_ID]);
    await c.query(`update public.profiles set role = 'admin', full_name = 'Tabtech Systems' where id = $1`, [SUPER_ID]);
  });

  const scenarios = [
    ["happy", null],
    ["second_admin", `update public.profiles set role = 'admin' where id = '11111111-1111-4111-8111-111111111111'`],
    ["selected_inactive", `update public.profiles set is_active = false where id = '${SUPER_ID}'`],
    ["email_mismatch", `update auth.users set email = 'someone@else.test' where id = '${SUPER_ID}'`],
    ["history_already_recorded", `insert into supabase_migrations.schema_migrations (version, name) values ('20260927140000', 'x')`],
    // Not covered by preflight: 018 fails early (index name clash).
    ["early_failure", `create table public.admin_invitations_team_idx (id int)`],
    // 018 fails at line ~1255, after the three renames and all policy swaps.
    ["after_renames_failure", `create function public.admin_list_teams() returns int language sql as 'select 1'`],
    // All of 018 succeeds, then the bootstrap call fails.
    ["bootstrap_failure", `create function public.tmp_block_bootstrap() returns trigger language plpgsql as $f$
      begin
        if new.action = 'bootstrap_admin_membership' then raise exception 'injected bootstrap failure'; end if;
        return new;
      end $f$;
      create trigger tmp_block_bootstrap before insert on public.admin_audit_logs
        for each row execute function public.tmp_block_bootstrap();`],
  ];
  for (const [name] of scenarios) {
    await withDb("postgres", (c) => c.query(`create database eps_${name} template eps_base`));
  }

  for (const [name, setup] of scenarios) {
    await withDb(`eps_${name}`, async (c) => {
      if (setup) await c.query(setup);
      const out = await runDeploy(c);
      const s = await state(c);
      if (name === "happy") {
        check("happy: deploy commits", out.ok, out.ok ? JSON.stringify(out.rows) : out.error);
        const row = out.rows?.[0] ?? {};
        check("happy: selected account is live super admin", row.user_id === SUPER_ID && row.level === "super_admin" && row.status === "active" && row.live === true && Number(row.bootstrap_audit_rows) === 1);
        check("happy: 018 objects present, legacy policy gone", s.has_type && s.has_memberships && s.has_core && s.old_policy === 0);
        const { rows } = await c.query(`select count(*)::int as n from supabase_migrations.schema_migrations where version = '20260927140000'`);
        check("happy: deploy does not write migration history", rows[0].n === 0);
        const again = await runDeploy(c);
        check("happy: second run refused, nothing changed", !again.ok && /part of 018 already exists/.test(again.error), again.error);
        const { rows: m } = await c.query(`select count(*)::int as n from public.admin_memberships`);
        check("happy: still exactly one membership after refused rerun", m[0].n === 1);
      } else {
        check(`${name}: deploy aborted`, !out.ok, out.error);
        check(`${name}: database untouched (no 018, rename targets intact, old policies intact)`, untouched(s), JSON.stringify(s));
      }
    });
  }
} finally {
  await postgres.stop().catch(() => {});
  fs.rmSync(dataDir, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} PASS`);
if (failed) process.exitCode = 1;
