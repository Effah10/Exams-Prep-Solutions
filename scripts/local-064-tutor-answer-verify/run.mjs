/**
 * Isolated proof for unapplied migration 064.
 * No remote database and no provider call.
 *
 *   node scripts/local-064-tutor-answer-verify/run.mjs
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..", "..");
const migrations = path.join(root, "supabase", "migrations");
const deps = path.join(root, "scripts", "local-016-ticket-reads-verify");
const dataDir = path.join(__dirname, ".pgdata");
const port = 55475;
const pg = createRequire(path.join(deps, "package.json"))("pg");

const EDITOR = "54000000-0000-4000-8000-000000000002";
const VIEWER = "54000000-0000-4000-8000-000000000003";
const ADA = "54000000-0000-4000-8000-000000000004";
const MATHS = "22222222-2222-4222-8222-222222222222";
const INPUT = "c".repeat(64);

const results = [];
function check(name, condition, detail = "") {
  results.push(Boolean(condition));
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${!condition && detail ? ` — ${detail}` : ""}`);
}

async function as(client, userId, sql, params = []) {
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

function beginArgs(operationId, questionHash) {
  return ["GH", "wassce", MATHS, "shs", "en", questionHash, INPUT, "fake", "deepseek-flash", operationId];
}

function begin(client, userId, operationId, questionHash) {
  return as(
    client,
    userId,
    "select public.admin_begin_tutor_ai_answer($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as value",
    beginArgs(operationId, questionHash),
  );
}

function op(n) {
  return `64000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function hash(char) {
  return char.repeat(64);
}

async function applyMigration(db, file) {
  if (file.includes("_013_")) {
    await db.query(fs.readFileSync(path.join(root, "scripts", "local-013-grants-verify", "storage_stub.sql"), "utf8"));
  }
  try {
    await db.query(fs.readFileSync(path.join(migrations, file), "utf8"));
  } catch (error) {
    throw new Error(`${file}: ${error.message}`);
  }
}

function outcome(status, outcomeHash, extra) {
  return {
    status,
    outcomeHash,
    provider: "fake",
    model: "deepseek-flash",
    providerCalled: true,
    providerDetail: extra.providerDetail ?? null,
    errorCode: extra.errorCode ?? null,
    answerStatus: extra.answerStatus ?? null,
    answerText: extra.answerText ?? null,
    citationIds: extra.citationIds ?? [],
    teachingIds: extra.teachingIds ?? ["fixture-teach-1"],
    syllabusIds: [],
    insufficientReason: null,
    inputTokens: 10,
    outputTokens: 20,
    cachedInputTokens: 0,
    estimatedCostUsd: "0.000001",
    latencyMs: 15,
  };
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
  await admin.query("create database eps_064 with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'");
  await admin.end();
  const db = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_064" });
  await db.connect();
  const left = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_064" });
  const right = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_064" });
  const holder = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_064" });
  await left.connect();
  await right.connect();
  await holder.connect();
  try {
    await db.query(fs.readFileSync(path.join(root, "scripts", "local-011-verify", "auth_stub.sql"), "utf8"));
    await db.query(`
      alter table auth.users add column if not exists raw_app_meta_data jsonb not null default '{}'::jsonb;
      alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
      alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
      alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    `);
    for (const file of fs.readdirSync(migrations).filter((name) => name.endsWith(".sql")).sort()) {
      await applyMigration(db, file);
    }
    for (const [id, email, name, role] of [
      [EDITOR, "editor064@test.local", "Editor Admin", "admin"],
      [VIEWER, "viewer064@test.local", "Viewer Admin", "admin"],
      [ADA, "ada064@test.local", "Ada Mensah", "student"],
    ]) {
      await db.query("insert into auth.users (id, email) values ($1, $2)", [id, email]);
      await db.query("update public.profiles set role = $3, is_active = true, country_code = 'GH', full_name = $2 where id = $1", [id, name, role]);
    }
    await db.query(
      `insert into public.admin_memberships (user_id, level, status, permissions, delegable, created_by)
       values ($1, 'sub_admin', 'active', array['content.view','content.edit'], '{}', $1)`,
      [EDITOR],
    );
    await db.query(
      `insert into public.admin_memberships (user_id, level, status, permissions, delegable, created_by)
       values ($1, 'sub_admin', 'active', array['content.view'], '{}', $1)`,
      [VIEWER],
    );

    const source = await db.query("select prosrc from pg_proc where proname = 'admin_begin_tutor_ai_answer'");
    check(
      "begin does not abandon a run by age and does not take a caller limit",
      source.rows.length === 1 && !source.rows[0].prosrc.includes("abandoned") && !source.rows[0].prosrc.includes("3 minutes") && !source.rows[0].prosrc.includes("p_run_limit"),
      source.rows[0]?.prosrc?.slice(0, 180) ?? "missing",
    );

    const viewer = await begin(db, VIEWER, op(1), hash("a"));
    check("a viewer cannot reserve a tutor answer", !viewer.ok && String(viewer.error).includes("TUTOR_FORBIDDEN"), JSON.stringify(viewer));
    const student = await begin(db, ADA, op(1), hash("a"));
    check("a student cannot reserve a tutor answer", !student.ok && String(student.error).includes("TUTOR_FORBIDDEN"), JSON.stringify(student));
    const setByUser = await as(db, EDITOR, "select public.tutor_ai_set_run_limit(100)");
    check("an authenticated admin cannot set the cap", !setByUser.ok && setByUser.code === "42501", JSON.stringify(setByUser));
    const extraArg = await as(db, EDITOR, "select public.admin_begin_tutor_ai_answer($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)", [...beginArgs(op(1), hash("a")), 100]);
    check("begin has no caller-supplied limit argument", !extraArg.ok && String(extraArg.error).includes("does not exist"), JSON.stringify(extraArg));

    const setLimit = await asService(db, "select public.tutor_ai_set_run_limit($1)", [1]);
    check("the service role sets the trusted cap", setLimit.ok, JSON.stringify(setLimit));

    const [first, second] = await Promise.all([
      begin(left, EDITOR, op(1), hash("a")),
      begin(right, EDITOR, op(2), hash("b")),
    ]);
    const wins = [first, second].filter((item) => item.ok);
    const limits = [first, second].filter((item) => !item.ok && String(item.error).includes("TUTOR_AI_LIMIT"));
    const reserved = await db.query("select count(*)::int as count from public.tutor_ai_answer_runs");
    check(
      "two different questions at the last allowance reserve only one run",
      wins.length === 1 && limits.length === 1 && wins[0].rows[0].value.runLimit === 1 && reserved.rows[0].count === 1,
      JSON.stringify({ first, second, reserved: reserved.rows[0] }),
    );

    const raised = await asService(db, "select public.tutor_ai_set_run_limit($1)", [20]);
    check("the cap can be raised only by the service role", raised.ok, JSON.stringify(raised));

    const [dupLeft, dupRight] = await Promise.all([
      begin(left, EDITOR, op(3), hash("d")),
      begin(right, EDITOR, op(3), hash("d")),
    ]);
    const dupRows = await db.query("select id, status from public.tutor_ai_answer_runs where question_hash = $1", [hash("d")]);
    check(
      "simultaneous duplicate requests share one operation",
      dupLeft.ok && dupRight.ok && dupLeft.rows[0].value.runId === dupRight.rows[0].value.runId && dupRows.rows.length === 1 && dupRows.rows[0].status === "reserved",
      JSON.stringify({ dupLeft, dupRight, dupRows: dupRows.rows }),
    );

    const marked = await asService(db, "select public.tutor_ai_mark_dispatched($1) as value", [op(3)]);
    const during = await begin(db, EDITOR, op(4), hash("d"));
    const duringRows = await db.query("select id, status, dispatched_at is not null as dispatched from public.tutor_ai_answer_runs where question_hash = $1", [hash("d")]);
    check(
      "a dispatched run blocks another paid reservation for the same question",
      marked.ok && marked.rows[0].value.acquired === true && during.ok && during.rows[0].value.runId === op(3) && during.rows[0].value.status === "dispatched" && during.rows[0].value.resumed === true && duringRows.rows.length === 1 && duringRows.rows[0].dispatched === true,
      JSON.stringify({ marked, during, duringRows: duringRows.rows }),
    );
    const stillReserved = await db.query("select id from public.tutor_ai_answer_runs where status = 'reserved' and id <> $1", [op(3)]);
    const earlyComplete = stillReserved.rows[0]
      ? await asService(db, "select public.tutor_ai_complete_answer_run($1, $2::jsonb) as value", [
          stillReserved.rows[0].id,
          JSON.stringify(outcome("succeeded", hash("1"), { answerStatus: "answered", answerText: "too early" })),
        ])
      : { ok: false, error: "no reserved run" };
    check("completion before dispatch is refused", !earlyComplete.ok && String(earlyComplete.error).includes("TUTOR_AI_NOT_PENDING"), JSON.stringify(earlyComplete));

    const successPayload = outcome("succeeded", hash("2"), {
      answerStatus: "answered",
      answerText: "Plants make food using light.",
      citationIds: ["fixture-teach-1"],
      providerDetail: "finish_reason stop sk-supersecretkey",
    });
    const saved = await asService(db, "select public.tutor_ai_complete_answer_run($1, $2::jsonb) as value", [op(3), JSON.stringify(successPayload)]);
    const savedAgain = await asService(db, "select public.tutor_ai_complete_answer_run($1, $2::jsonb) as value", [op(3), JSON.stringify(successPayload)]);
    const conflictPayload = outcome("succeeded", hash("3"), {
      answerStatus: "answered",
      answerText: "A different answer.",
      citationIds: ["fixture-teach-1"],
    });
    const conflict = await asService(db, "select public.tutor_ai_complete_answer_run($1, $2::jsonb) as value", [op(3), JSON.stringify(conflictPayload)]);
    const stored = await db.query("select status, answer_text, provider_detail, outcome_certainty from public.tutor_ai_answer_runs where id = $1", [op(3)]);
    check(
      "the same completion is idempotent, a different result is refused, and the provider detail is redacted",
      saved.ok && saved.rows[0].value.idempotent === false && savedAgain.ok && savedAgain.rows[0].value.idempotent === true && !conflict.ok && String(conflict.error).includes("TUTOR_AI_CONFLICT") && conflict.code === "P0001" && stored.rows[0].status === "succeeded" && stored.rows[0].answer_text === "Plants make food using light." && stored.rows[0].provider_detail.includes("[redacted]") && !stored.rows[0].provider_detail.includes("sk-supersecretkey") && stored.rows[0].outcome_certainty === "confirmed",
      JSON.stringify({ saved, savedAgain, conflict, stored: stored.rows[0] }),
    );

    const unknownBegin = await begin(db, EDITOR, op(5), hash("e"));
    const unknownMark = unknownBegin.ok ? await asService(db, "select public.tutor_ai_mark_dispatched($1) as value", [op(5)]) : { ok: false };
    const unknownPayload = outcome("unknown", hash("4"), { errorCode: "timeout", providerDetail: "request aborted" });
    const unknownSaved = unknownMark.ok
      ? await asService(db, "select public.tutor_ai_complete_answer_run($1, $2::jsonb) as value", [op(5), JSON.stringify(unknownPayload)])
      : { ok: false };
    const unknownRetry = await begin(db, EDITOR, op(6), hash("e"));
    const unknownRows = await db.query("select count(*)::int as count, max(status) as status, max(outcome_certainty) as certainty from public.tutor_ai_answer_runs where question_hash = $1", [hash("e")]);
    check(
      "an unknown timeout keeps the operation and does not open another paid run",
      unknownSaved.ok && unknownRetry.ok && unknownRetry.rows[0].value.runId === op(5) && unknownRetry.rows[0].value.status === "unknown" && unknownRows.rows[0].count === 1 && unknownRows.rows[0].certainty === "unknown",
      JSON.stringify({ unknownBegin, unknownMark, unknownSaved, unknownRetry, unknownRows: unknownRows.rows[0] }),
    );

    const confirmed = outcome("succeeded", hash("5"), {
      answerStatus: "answered",
      answerText: "Plants make food using light.",
      citationIds: ["fixture-teach-1"],
      providerDetail: "late detail that must stay out of the timeout record",
    });
    const resolved = unknownSaved.ok
      ? await asService(db, "select public.tutor_ai_reconcile_unknown_run($1, $2::jsonb) as value", [op(5), JSON.stringify(confirmed)])
      : { ok: false };
    const resolvedAgain = resolved.ok
      ? await asService(db, "select public.tutor_ai_reconcile_unknown_run($1, $2::jsonb) as value", [op(5), JSON.stringify(confirmed)])
      : { ok: false };
    const resolvedConflict = await asService(db, "select public.tutor_ai_reconcile_unknown_run($1, $2::jsonb) as value", [
      op(5),
      JSON.stringify(outcome("succeeded", hash("6"), { answerStatus: "answered", answerText: "A different answer.", citationIds: ["fixture-teach-1"] })),
    ]);
    const resolvedRow = await db.query(
      "select status, answer_text, provider_detail, uncertainty_detail, uncertainty_error_code, outcome_certainty, resolved_at is not null as resolved from public.tutor_ai_answer_runs where id = $1",
      [op(5)],
    );
    const authReconcile = await as(db, EDITOR, "select public.tutor_ai_reconcile_unknown_run($1, $2::jsonb)", [op(5), JSON.stringify(confirmed)]);
    check(
      "an unknown timeout can later be confirmed on the same operation, retried, and a conflicting result is refused",
      resolved.ok && resolved.rows[0].value.idempotent === false && resolvedAgain.ok && resolvedAgain.rows[0].value.idempotent === true && !resolvedConflict.ok && String(resolvedConflict.error).includes("TUTOR_AI_CONFLICT") && resolvedConflict.code === "P0001" && resolvedRow.rows[0].status === "succeeded" && resolvedRow.rows[0].answer_text === "Plants make food using light." && resolvedRow.rows[0].provider_detail === "request aborted" && resolvedRow.rows[0].uncertainty_detail === "request aborted" && resolvedRow.rows[0].uncertainty_error_code === "timeout" && resolvedRow.rows[0].outcome_certainty === "confirmed" && resolvedRow.rows[0].resolved === true && !authReconcile.ok && authReconcile.code === "42501",
      JSON.stringify({ resolved, resolvedAgain, resolvedConflict, resolvedRow: resolvedRow.rows[0], authReconcile }),
    );

    const authComplete = await as(db, EDITOR, "select public.tutor_ai_complete_answer_run($1, $2::jsonb)", [op(5), JSON.stringify(unknownPayload)]);
    const authMark = await as(db, EDITOR, "select public.tutor_ai_mark_dispatched($1)", [op(5)]);
    check(
      "authenticated clients cannot dispatch or complete a run",
      !authComplete.ok && authComplete.code === "42501" && !authMark.ok && authMark.code === "42501",
      JSON.stringify({ authComplete, authMark }),
    );

    await holder.query("select pg_advisory_lock(hashtextextended($1, 0))", [`tutor-ai-answer:${EDITOR}`]);
    const startedAt = Date.now();
    const busy = await begin(db, EDITOR, op(7), hash("f"));
    const elapsed = Date.now() - startedAt;
    await holder.query("select pg_advisory_unlock(hashtextextended($1, 0))", [`tutor-ai-answer:${EDITOR}`]);
    check(
      "the per-admin lock times out as TUTOR_BUSY",
      !busy.ok && busy.code === "P0001" && String(busy.error).includes("TUTOR_BUSY") && elapsed >= 1000 && elapsed < 8000,
      JSON.stringify({ busy, elapsed }),
    );

    const privileges = await db.query(`
      select p.proname,
        has_function_privilege('anon', p.oid, 'execute') as anon,
        has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
        has_function_privilege('service_role', p.oid, 'execute') as service_role
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname in (
          'admin_begin_tutor_ai_answer',
          'tutor_ai_set_run_limit',
          'tutor_ai_mark_dispatched',
          'tutor_ai_complete_answer_run',
          'tutor_ai_reconcile_unknown_run'
        )
      order by p.proname
    `);
    const byName = Object.fromEntries(privileges.rows.map((row) => [row.proname, row]));
    check(
      "begin is authenticated only and the cap, dispatch and completion are service role only",
      byName.admin_begin_tutor_ai_answer?.authenticated === true &&
        byName.admin_begin_tutor_ai_answer?.service_role === false &&
        byName.admin_begin_tutor_ai_answer?.anon === false &&
        byName.tutor_ai_set_run_limit?.service_role === true &&
        byName.tutor_ai_set_run_limit?.authenticated === false &&
        byName.tutor_ai_mark_dispatched?.service_role === true &&
        byName.tutor_ai_mark_dispatched?.authenticated === false &&
        byName.tutor_ai_complete_answer_run?.service_role === true &&
        byName.tutor_ai_complete_answer_run?.authenticated === false &&
        byName.tutor_ai_reconcile_unknown_run?.service_role === true &&
        byName.tutor_ai_reconcile_unknown_run?.authenticated === false &&
        byName.tutor_ai_reconcile_unknown_run?.anon === false,
      JSON.stringify(privileges.rows),
    );

    const failed = results.filter((ok) => !ok).length;
    console.log(`\n${results.length - failed}/${results.length} checks passed`);
    if (failed) process.exitCode = 1;
  } finally {
    await holder.end().catch(() => undefined);
    await left.end().catch(() => undefined);
    await right.end().catch(() => undefined);
    await db.end().catch(() => undefined);
    await postgres.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
