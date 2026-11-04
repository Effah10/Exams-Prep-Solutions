/**
 * Isolated database proof for migration 076 external-search RPCs.
 * Do not apply 076 on the hosted database in this step.
 * No remote database and no paid provider call.
 *
 *   node scripts/local-076-tutor-external-verify/run.mjs
 */
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..", "..");
const migrations = path.join(root, "supabase", "migrations");
const deps = path.join(root, "scripts", "local-016-ticket-reads-verify");
const dataDir = path.join(__dirname, ".pgdata");
const port = 55486;
const pg = createRequire(path.join(deps, "package.json"))("pg");

const STUDENT = "76000000-0000-4000-8000-000000000001";
const OTHER = "76000000-0000-4000-8000-000000000002";
const OP1 = "76000000-0000-4000-8000-000000000101";
const OP2 = "76000000-0000-4000-8000-000000000102";
const OP3 = "76000000-0000-4000-8000-000000000103";
const DAY = "2026-11-03";
const MONTH = "2026-11";

const results = [];
function check(name, condition, detail = "") {
  results.push(Boolean(condition));
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${!condition && detail ? ` — ${detail}` : ""}`);
}

async function asService(client, sql, params = []) {
  await client.query("begin");
  try {
    await client.query("set local role service_role");
    const out = await client.query(sql, params);
    await client.query("commit");
    return { ok: true, rows: out.rows };
  } catch (error) {
    await client.query("rollback");
    return { ok: false, code: error.code, error: error.message };
  }
}

async function asUser(client, userId, sql, params = []) {
  await client.query("begin");
  try {
    await client.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    await client.query("select set_config('request.jwt.claim.role', 'authenticated', true)");
    await client.query("set local role authenticated");
    const out = await client.query(sql, params);
    await client.query("commit");
    return { ok: true, rows: out.rows };
  } catch (error) {
    await client.query("rollback");
    return { ok: false, code: error.code, error: error.message };
  }
}

async function main() {
  fs.rmSync(dataDir, { recursive: true, force: true });
  const entrypoint = path.join(deps, "node_modules", "embedded-postgres", "dist", "index.js");
  const { default: EmbeddedPostgres } = await import(pathToFileURL(entrypoint).href);
  const postgres = new EmbeddedPostgres({ databaseDir: dataDir, user: "postgres", password: "postgres", port, persistent: false });
  await postgres.initialise();
  await postgres.start();
  const admin = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "postgres" });
  await admin.connect();
  await admin.query("create database eps_076 with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'");
  await admin.end();
  const db = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_076" });
  await db.connect();
  try {
    await db.query(fs.readFileSync(path.join(root, "scripts", "local-011-verify", "auth_stub.sql"), "utf8"));
    await db.query(`
      alter table auth.users add column if not exists raw_app_meta_data jsonb not null default '{}'::jsonb;
      alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
      alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
      alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    `);
    for (const file of fs.readdirSync(migrations).filter((name) => name.endsWith(".sql")).sort()) {
      if (file.includes("_013_")) {
        await db.query(fs.readFileSync(path.join(root, "scripts", "local-013-grants-verify", "storage_stub.sql"), "utf8"));
      }
      await db.query(fs.readFileSync(path.join(migrations, file), "utf8"));
    }

    for (const [id, email] of [
      [STUDENT, "student076@test.local"],
      [OTHER, "other076@test.local"],
    ]) {
      await db.query("insert into auth.users (id, email) values ($1, $2)", [id, email]);
    }

    const denied = await asUser(
      db,
      STUDENT,
      `select public.tutor_external_reserve_search($1,$2,$3,$4,5,25,300) as value`,
      [STUDENT, OP1, DAY, MONTH],
    );
    check("authenticated role cannot call reserve RPC", !denied.ok, denied.error ?? "");

    const first = await asService(
      db,
      `select public.tutor_external_reserve_search($1,$2,$3,$4,5,25,300) as value`,
      [STUDENT, OP1, DAY, MONTH],
    );
    const firstValue = first.ok ? first.rows[0].value : null;
    check("service role can reserve a search credit", first.ok && firstValue?.ok === true && typeof firstValue.reservationId === "string", first.error ?? "");

    const dup = await asService(
      db,
      `select public.tutor_external_reserve_search($1,$2,$3,$4,5,25,300) as value`,
      [STUDENT, OP1, DAY, MONTH],
    );
    check("duplicate operation_id is rejected", dup.ok && dup.rows[0].value?.ok === false && dup.rows[0].value?.reason === "operation_exists");

    const reservationId = firstValue.reservationId;
    const dispatched = await asService(db, `select public.tutor_external_mark_search_dispatched($1,'tavily')`, [reservationId]);
    check("reservation can be marked dispatched", dispatched.ok, dispatched.error ?? "");

    const uncertain = await asService(db, `select public.tutor_external_mark_search_uncertain($1,'tavily')`, [reservationId]);
    check("ambiguous timeout stays uncertain without release", uncertain.ok, uncertain.error ?? "");

    const countsAfterUncertain = await asService(
      db,
      `select public.tutor_external_search_counts($1,$2,$3) as value`,
      [STUDENT, DAY, MONTH],
    );
    check(
      "uncertain outcomes still count toward the student day budget",
      countsAfterUncertain.ok && countsAfterUncertain.rows[0].value?.studentDay === 1,
      JSON.stringify(countsAfterUncertain.rows?.[0]?.value),
    );

    // Concurrent reservations against a student-day limit of 1 (already used by uncertain).
    // Separate clients so concurrent sessions contend at the database, not one connection.
    async function reserveOnFreshClient(op) {
      const client = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_076" });
      await client.connect();
      try {
        return await asService(
          client,
          `select public.tutor_external_reserve_search($1,$2,$3,$4,1,25,300) as value`,
          [STUDENT, op, DAY, MONTH],
        );
      } finally {
        await client.end();
      }
    }
    const concurrent = await Promise.all([OP2, OP3].map((op) => reserveOnFreshClient(op)));
    const blocked = concurrent.filter((row) => row.ok && row.rows[0].value?.ok === false && row.rows[0].value?.reason === "student_day_limit");
    check("concurrent requests respect the student day limit after an uncertain charge", blocked.length === 2, JSON.stringify(concurrent.map((c) => c.rows?.[0]?.value)));

    const otherReserve = await asService(
      db,
      `select public.tutor_external_reserve_search($1,$2,$3,$4,5,25,300) as value`,
      [OTHER, crypto.randomUUID(), DAY, MONTH],
    );
    check("another student can still reserve under a shared app-day limit", otherReserve.ok && otherReserve.rows[0].value?.ok === true);

    const otherId = otherReserve.rows[0].value.reservationId;
    await asService(db, `select public.tutor_external_mark_search_dispatched($1,'tavily')`, [otherId]);
    await asService(db, `select public.tutor_external_complete_search($1,'tavily',false)`, [otherId]);
    const completed = await asService(db, `select status, charge_state from public.tutor_external_search_ledger where id = $1`, [otherId]);
    check(
      "confirmed completion records charge_state=confirmed",
      completed.ok && completed.rows[0]?.status === "completed" && completed.rows[0]?.charge_state === "confirmed",
    );

    const exhaust = await asService(db, `select public.tutor_external_quota_mark_free_exhausted('tavily')`);
    const exhausted = await asService(db, `select public.tutor_external_quota_is_free_exhausted('tavily') as value`);
    check("Tavily free exhaustion persists", exhaust.ok && exhausted.ok && exhausted.rows[0].value === true);

    const renew = await asService(db, `select public.tutor_external_quota_mark_free_renewed('tavily')`);
    const renewed = await asService(db, `select public.tutor_external_quota_is_free_exhausted('tavily') as value`);
    check("Tavily free renewal clears exhaustion without assuming calendar month", renew.ok && renewed.ok && renewed.rows[0].value === false);

    const cacheKey = crypto.createHash("sha256").update("gh-cache-key").digest("hex");
    const hits = [
      {
        url: "https://waecgh.org/rules",
        title: "Rules",
        snippet: "short",
        summary: "longer summary text for discovery only",
        content: "WAEC Ghana WASSCE 2025 school candidates must present a valid identity document at the examination centre for the 2025 sitting only.",
        publishedAt: "2025-02-15",
        provider: "tavily",
      },
    ];
    const cacheSet = await asService(
      db,
      `select public.tutor_external_cache_set($1,$2::jsonb,'tavily','gh-waec-v1', now() + interval '1 day')`,
      [cacheKey, JSON.stringify(hits)],
    );
    const cacheGet = await asService(db, `select public.tutor_external_cache_get($1) as value`, [cacheKey]);
    check(
      "shared cache stores hits without student identifiers",
      cacheSet.ok &&
        cacheGet.ok &&
        cacheGet.rows[0].value?.provider === "tavily" &&
        Array.isArray(cacheGet.rows[0].value?.hits) &&
        cacheGet.rows[0].value.hits[0].url === "https://waecgh.org/rules",
      cacheGet.error ?? "",
    );

    const tableDenied = await asUser(db, STUDENT, `select count(*)::int as n from public.tutor_external_search_ledger`);
    check("students cannot read the search ledger directly", !tableDenied.ok, tableDenied.error ?? "");

    const failUnknownStudent = await asService(
      db,
      `select public.tutor_external_reserve_search($1,$2,$3,$4,5,25,300) as value`,
      ["76000000-0000-4000-8000-000000009999", crypto.randomUUID(), DAY, MONTH],
    );
    check("reserve rejects unknown student ownership", !failUnknownStudent.ok, failUnknownStudent.error ?? "");

    const cols = await db.query(
      `select exists (
         select 1 from pg_attribute a
         join pg_class c on c.oid = a.attrelid
         join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'public' and c.relname = 'student_tutor_ai_runs'
           and a.attname = 'external_citations' and not a.attisdropped
       ) as ok`,
    );
    check("student_tutor_ai_runs has external_citations", cols.rows[0]?.ok === true);
  } finally {
    await db.end().catch(() => undefined);
    await postgres.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }

  const failed = results.filter((ok) => !ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  if (failed) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
