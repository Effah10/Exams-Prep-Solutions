/**
 * LOCAL ONLY. Create a throwaway database, apply migrations through 109,
 * then apply 110→111→112→113 in order. Drops the database afterward.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const adminUrl = "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const dbName = `eps_migcheck_${Date.now()}`;
const target109 = "20261115230000";
const chain = [
  "20261115240000_110_unsupported_paragraph_resolution.sql",
  "20261115250000_111_unsupported_replacement_asset_guards.sql",
  "20261116120000_112_theory_link_existing_and_import_archive.sql",
  "20261124120000_113_theory_bank_reuse_full_validation.sql",
];

function psqlFile(database, filePath) {
  const sql = fs.readFileSync(filePath);
  const result = spawnSync(
    "docker",
    ["exec", "-i", "supabase_db_eps-local-isolated", "psql", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-q"],
    { input: sql, maxBuffer: 64 * 1024 * 1024 },
  );
  if (result.status !== 0) {
    const err = (result.stderr || result.stdout || Buffer.from("")).toString("utf8");
    throw new Error(`psql failed on ${path.basename(filePath)}: ${err.slice(-2000)}`);
  }
}

const admin = new pg.Client({ connectionString: adminUrl });
await admin.connect();
const report = { dbName, through109: [], chain: [], ok: false };
try {
  await admin.query(`create database ${dbName}`);
  const migrationsDir = path.join(root, "supabase", "migrations");
  const files = fs
    .readdirSync(migrationsDir)
    .filter((name) => name.endsWith(".sql"))
    .map((name) => ({ name, version: name.slice(0, 14) }))
    .filter((item) => /^\d{14}$/.test(item.version))
    .sort((a, b) => a.version.localeCompare(b.version));

  const through109 = files.filter((item) => item.version <= target109);
  console.log(`Applying ${through109.length} migrations through 109 into ${dbName}...`);
  for (const item of through109) {
    process.stdout.write(`  ${item.name}\n`);
    psqlFile(dbName, path.join(migrationsDir, item.name));
    // Ensure schema_migrations exists and record version when the migration itself does not.
    await new pg.Client({ connectionString: `postgresql://postgres:postgres@127.0.0.1:55431/${dbName}` })
      .connect()
      .then(async (client) => {
        try {
          await client.query(`create schema if not exists supabase_migrations`);
          await client.query(
            `create table if not exists supabase_migrations.schema_migrations (
               version text primary key
             )`,
          );
          await client.query(
            `insert into supabase_migrations.schema_migrations(version) values ($1) on conflict do nothing`,
            [item.version],
          );
        } finally {
          await client.end();
        }
      });
    report.through109.push(item.name);
  }

  for (const name of chain) {
    console.log(`APPLY ${name}`);
    psqlFile(dbName, path.join(migrationsDir, name));
    const client = new pg.Client({ connectionString: `postgresql://postgres:postgres@127.0.0.1:55431/${dbName}` });
    await client.connect();
    try {
      await client.query(
        `insert into supabase_migrations.schema_migrations(version) values ($1) on conflict do nothing`,
        [name.slice(0, 14)],
      );
      const check = await client.query(
        `select
           to_regprocedure('public.theory_import_assert_bank_reuse_match(uuid,jsonb,uuid)') is not null as has_113_assert,
           to_regprocedure('public.admin_link_theory_import_item(uuid,timestamptz,uuid)') is not null
             or to_regprocedure('public.admin_link_theory_import_item(uuid,timestamp with time zone,uuid)') is not null as has_link
        `,
      );
      report.chain.push({ name, ...check.rows[0] });
    } finally {
      await client.end();
    }
    console.log(`OK ${name}`);
  }

  report.ok = report.chain.length === 4 && report.chain.every((row) => row.has_link !== false);
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  console.error(error);
  report.error = error instanceof Error ? error.message : String(error);
  fs.writeFileSync(path.join(root, "tmp/verify-110-113-result.json"), JSON.stringify(report, null, 2));
  process.exitCode = 1;
} finally {
  try {
    await admin.query(`drop database if exists ${dbName} with (force)`);
  } catch (error) {
    console.error("drop failed", error.message);
  }
  await admin.end();
  fs.writeFileSync(path.join(root, "tmp/verify-110-113-result.json"), JSON.stringify(report, null, 2));
}
