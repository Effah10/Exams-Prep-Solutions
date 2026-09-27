// Local-only: runs docs/verification/018-remote-preflight.sql against embedded Postgres
// with migrations up to 017 replayed (expected remote state), then again after 018.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const migrationsDir = path.join(repoRoot, "supabase", "migrations");
const depsDir = path.join(repoRoot, "scripts", "local-016-ticket-reads-verify");
const dataDir = path.join(__dirname, ".pgdata-preflight");
const port = 55441;
const pg = createRequire(path.join(depsDir, "package.json"))("pg");
const EmbeddedPostgres = (await import(pathToFileURL(path.join(depsDir, "node_modules", "embedded-postgres", "dist", "index.js")).href)).default;

const preflight = fs.readFileSync(path.join(repoRoot, "docs", "verification", "018-remote-preflight.sql"), "utf8");
const blocks = preflight.split(/^-- =+\r?\n(?=-- Q\d)/m).slice(1).map((b) => ({ title: b.split(/\r?\n/)[0], sql: b }));

fs.rmSync(dataDir, { recursive: true, force: true });
const postgres = new EmbeddedPostgres({ databaseDir: dataDir, user: "postgres", password: "postgres", port, persistent: false });
await postgres.initialise();
await postgres.start();
const bootstrap = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "postgres" });
await bootstrap.connect();
await bootstrap.query(`create database eps_pre with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'`);
await bootstrap.end();
const client = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_pre" });
await client.connect();

async function runBlocks(label, only) {
  console.log(`\n##### ${label}`);
  for (const b of blocks) {
    if (only && !only.some((q) => b.title.startsWith(q))) continue;
    try {
      const { rows } = await client.query(b.sql);
      console.log(`\n${b.title}  -> ${rows.length} row(s)`);
      if (b.title.startsWith("-- Q2")) {
        for (const r of rows) console.log(`  ${r.ok ? "ok  " : "FAIL"} [${r.migration}] ${r.check_name}`);
      } else if (!b.title.startsWith("-- Q4")) {
        for (const r of rows) console.log("  " + JSON.stringify(r).slice(0, 300));
      }
    } catch (error) {
      console.log(`\n${b.title}  -> ERROR ${error.message}`);
    }
  }
}

try {
  await client.query(fs.readFileSync(path.join(repoRoot, "scripts", "local-011-verify", "auth_stub.sql"), "utf8"));
  await client.query(`alter table auth.users add column if not exists raw_app_meta_data jsonb not null default '{}'::jsonb;
    alter table auth.users add column if not exists email_confirmed_at timestamptz;
    alter table auth.users add column if not exists banned_until timestamptz;
    alter table auth.users add column if not exists deleted_at timestamptz;
    alter table auth.users add column if not exists last_sign_in_at timestamptz;
    create schema supabase_migrations;
    create table supabase_migrations.schema_migrations (version text primary key, statements text[], name text);`);
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files.filter((f) => !f.includes("_018_"))) {
    if (file.includes("_013_")) await client.query(fs.readFileSync(path.join(repoRoot, "scripts", "local-013-grants-verify", "storage_stub.sql"), "utf8"));
    await client.query(fs.readFileSync(path.join(migrationsDir, file), "utf8"));
  }
  // Simulate the suspected remote history: everything through 015 recorded, 016/017 applied manually.
  for (const file of files.filter((f) => f < "20260925140000")) {
    await client.query(`insert into supabase_migrations.schema_migrations (version, name) values ($1, $2)`, [file.slice(0, 14), file.slice(15, -4)]);
  }
  await runBlocks("STATE: migrations through 017 (expected remote state)");

  await client.query("begin");
  await client.query(fs.readFileSync(path.join(migrationsDir, files.find((f) => f.includes("_018_"))), "utf8"));
  await runBlocks("STATE: after 018 inside a rolled-back transaction (absence checks must now fail)", ["-- Q2", "-- Q3"]);
  await client.query("rollback");
} finally {
  await client.end().catch(() => {});
  await postgres.stop().catch(() => {});
  fs.rmSync(dataDir, { recursive: true, force: true });
}
