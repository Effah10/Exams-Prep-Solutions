/**
 * Isolated database proof for migration 066. The hosted database already has it. Do not apply it again.
 * No remote database and no provider call.
 *
 *   node scripts/local-066-tutor-expansion-verify/run.mjs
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
const port = 55478;
const pg = createRequire(path.join(deps, "package.json"))("pg");

const EDITOR = "54000000-0000-4000-8000-000000000066";
const MATHS = "22222222-2222-4222-8222-222222222222";

function sha(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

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

function outcome(status, hash, extra = {}) {
  return {
    status,
    outcomeHash: hash,
    provider: "fake",
    model: "fake-tutor-v1",
    phrases: [],
    errorCode: null,
    providerDetail: null,
    providerCalled: false,
    inputTokens: null,
    outputTokens: null,
    cachedInputTokens: null,
    estimatedCostUsd: null,
    latencyMs: 12,
    answerStatus: null,
    answerText: null,
    citationIds: [],
    teachingIds: [],
    syllabusIds: [],
    insufficientReason: null,
    ...extra,
  };
}

async function begin(db, operationId, question) {
  return as(db, EDITOR, "select public.admin_begin_tutor_ai_answer($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as value", [
    "GH",
    "wassce",
    MATHS,
    "shs",
    "en",
    sha(question),
    sha(`${question}:input`),
    "fake",
    "fake-tutor-v1",
    operationId,
  ]);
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
  await admin.query("create database eps_066 with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'");
  await admin.end();
  const db = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_066" });
  await db.connect();
  let stopped = false;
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
    await db.query("insert into auth.users (id, email) values ($1, $2)", [EDITOR, "editor066@test.local"]);
    await db.query("update public.profiles set role = 'admin', is_active = true, country_code = 'GH', full_name = 'Editor Admin' where id = $1", [EDITOR]);
    await db.query(
      `insert into public.admin_memberships (user_id, level, status, permissions, delegable, created_by)
       values ($1, 'sub_admin', 'active', array['content.view','content.edit','content.publish'], '{}', $1)`,
      [EDITOR],
    );
    const limited = await asService(db, "select public.tutor_ai_set_run_limit($1)", [20]);
    check("service role can set the existing daily cap", limited.ok, limited.error ?? "");

    const runId = "66000000-0000-4000-8000-000000000001";
    const begun = await begin(db, runId, "plants and light");
    check("editor can reserve one parent operation", begun.ok && begun.rows[0].value.status === "reserved", begun.error ?? "");

    const denied = await as(db, EDITOR, "select public.tutor_ai_mark_expansion_dispatched($1)", [runId]);
    check("authenticated cannot dispatch expansion", !denied.ok && denied.code === "42501", denied.error ?? "");

    const marked = await asService(db, "select public.tutor_ai_mark_expansion_dispatched($1) as value", [runId]);
    check("service role persists expansion dispatch before a provider call", marked.ok && marked.rows[0].value.acquired === true, marked.error ?? "");
    const again = await asService(db, "select public.tutor_ai_mark_expansion_dispatched($1) as value", [runId]);
    check("a second expansion dispatch does not acquire", again.ok && again.rows[0].value.acquired === false && again.rows[0].value.status === "dispatched", again.error ?? "");

    const hash = sha("expansion-success");
    const phrases = ["leaves sunlight", "glucose leaves", "plant food"];
    const saved = await asService(db, "select public.tutor_ai_complete_expansion($1,$2::jsonb) as value", [
      runId,
      JSON.stringify(outcome("succeeded", hash, { phrases })),
    ]);
    check("three short phrases can be saved once", saved.ok && saved.rows[0].value.idempotent === false, saved.error ?? "");
    const same = await asService(db, "select public.tutor_ai_complete_expansion($1,$2::jsonb) as value", [
      runId,
      JSON.stringify(outcome("succeeded", hash, { phrases })),
    ]);
    check("the same expansion result is idempotent", same.ok && same.rows[0].value.idempotent === true, same.error ?? "");
    const clash = await asService(db, "select public.tutor_ai_complete_expansion($1,$2::jsonb) as value", [
      runId,
      JSON.stringify(outcome("succeeded", sha("other"), { phrases: ["other phrase"] })),
    ]);
    check("a different expansion result conflicts", !clash.ok && String(clash.error).includes("TUTOR_AI_CONFLICT"), clash.error ?? "");

    const parent = await db.query("select status, country_code, provider_called from public.tutor_ai_answer_runs where id = $1", [runId]);
    check("saved phrases do not change the parent scope or spend the answer call", parent.rows[0].status === "reserved" && parent.rows[0].country_code === "GH" && parent.rows[0].provider_called === false);

    const longId = "66000000-0000-4000-8000-000000000004";
    const longRun = await begin(db, longId, "four phrases");
    if (longRun.ok) await asService(db, "select public.tutor_ai_mark_expansion_dispatched($1)", [longId]);
    const tooMany = await asService(db, "select public.tutor_ai_complete_expansion($1,$2::jsonb)", [
      longId,
      JSON.stringify(outcome("succeeded", sha("four"), { phrases: ["one", "two", "three", "four"] })),
    ]);
    check("a fourth phrase is rejected", longRun.ok && !tooMany.ok && String(tooMany.error).includes("TUTOR_INVALID"), tooMany.error ?? "");

    const missed = await asService(db, "select public.tutor_ai_complete_reserved_run($1,$2::jsonb) as value", [
      runId,
      JSON.stringify(outcome("succeeded", sha("miss"), {
        answerStatus: "insufficient_evidence",
        insufficientReason: "no_approved_match",
        inputTokens: 99,
      })),
    ]);
    check("a miss closes the reserved parent without an answer call", missed.ok, missed.error ?? "");
    const closed = await db.query(
      "select status, provider_called, answer_status, input_tokens, country_code from public.tutor_ai_answer_runs where id = $1",
      [runId],
    );
    check(
      "the parent records insufficient evidence and keeps expansion tokens off the answer row",
      closed.rows[0].status === "succeeded" &&
        closed.rows[0].provider_called === false &&
        closed.rows[0].answer_status === "insufficient_evidence" &&
        closed.rows[0].input_tokens === null &&
        closed.rows[0].country_code === "GH",
      JSON.stringify(closed.rows[0]),
    );
    const stage = await asService(db, "select public.tutor_ai_read_expansion($1) as value", [runId]);
    check("a later read returns the saved phrases", stage.ok && stage.rows[0].value.phrases.length === 3, JSON.stringify(stage.rows[0]?.value));

    const unknownId = "66000000-0000-4000-8000-000000000002";
    const unknownRun = await begin(db, unknownId, "uncertain expansion");
    check("a second operation can be reserved", unknownRun.ok, unknownRun.error ?? "");
    const unknownMark = await asService(db, "select public.tutor_ai_mark_expansion_dispatched($1) as value", [unknownId]);
    const unknownHash = sha("unknown");
    const unknownSave = unknownMark.ok
      ? await asService(db, "select public.tutor_ai_complete_expansion($1,$2::jsonb) as value", [
          unknownId,
          JSON.stringify(outcome("unknown", unknownHash, { errorCode: "timeout", providerDetail: "timeout" })),
        ])
      : unknownMark;
    const unknownClose = unknownSave.ok
      ? await asService(db, "select public.tutor_ai_complete_reserved_run($1,$2::jsonb) as value", [
          unknownId,
          JSON.stringify(outcome("unknown", sha("parent-unknown"), { errorCode: "timeout", providerDetail: "timeout" })),
        ])
      : unknownSave;
    const unknownRow = await db.query("select status, provider_called from public.tutor_ai_answer_runs where id = $1", [unknownId]);
    check("an uncertain expansion closes the parent without another provider call", unknownClose.ok && unknownRow.rows[0].status === "unknown" && unknownRow.rows[0].provider_called === false, unknownClose.error ?? "");
    const repeat = await asService(db, "select public.tutor_ai_mark_expansion_dispatched($1)", [unknownId]);
    check("a closed uncertain operation is not dispatched again", !repeat.ok && String(repeat.error).includes("TUTOR_AI_NOT_PENDING"), repeat.error ?? "");

    const answerId = "66000000-0000-4000-8000-000000000003";
    const answerRun = await begin(db, answerId, "answer after phrases");
    await asService(db, "select public.tutor_ai_mark_expansion_dispatched($1)", [answerId]);
    await asService(db, "select public.tutor_ai_complete_expansion($1,$2::jsonb)", [
      answerId,
      JSON.stringify(outcome("succeeded", sha("phrases"), { phrases: ["leaves sunlight"] })),
    ]);
    const earlyAnswer = await asService(db, "select public.tutor_ai_complete_reserved_run($1,$2::jsonb)", [
      answerId,
      JSON.stringify(outcome("succeeded", sha("answered"), { answerStatus: "answered", answerText: "not allowed" })),
    ]);
    check("the reserved close cannot store an answer", !earlyAnswer.ok && String(earlyAnswer.error).includes("TUTOR_AI_INVALID_RESULT"), earlyAnswer.error ?? "");
    check("the answer operation is still reserved for the normal answer dispatch", answerRun.ok);

    const phraseHash = sha("phrases");
    const advanced = await asService(db, "select public.tutor_ai_mark_dispatched($1) as value", [answerId]);
    const retried = await asService(db, "select public.tutor_ai_complete_expansion($1,$2::jsonb) as value", [
      answerId,
      JSON.stringify(outcome("succeeded", phraseHash, { phrases: ["leaves sunlight"] })),
    ]);
    const afterRetry = await db.query(
      "select r.status as parent_status, s.phrases, s.outcome_hash from public.tutor_ai_answer_runs r join public.tutor_ai_run_stages s on s.run_id = r.id where r.id = $1",
      [answerId],
    );
    check(
      "an identical expansion completion retries after the parent is dispatched",
      advanced.ok && advanced.rows[0].value.acquired === true && retried.ok && retried.rows[0].value.idempotent === true && afterRetry.rows[0].parent_status === "dispatched" && afterRetry.rows[0].phrases[0] === "leaves sunlight",
      retried.error ?? JSON.stringify(afterRetry.rows[0]),
    );
    const conflictAfter = await asService(db, "select public.tutor_ai_complete_expansion($1,$2::jsonb) as value", [
      answerId,
      JSON.stringify(outcome("succeeded", sha("different-phrases"), { phrases: ["other sunlight"] })),
    ]);
    const still = await db.query("select phrases from public.tutor_ai_run_stages where run_id = $1", [answerId]);
    check(
      "a conflicting expansion completion is refused after the parent advances",
      !conflictAfter.ok && String(conflictAfter.error).includes("TUTOR_AI_CONFLICT") && still.rows[0].phrases[0] === "leaves sunlight",
      conflictAfter.error ?? "",
    );
    const lateId = "66000000-0000-4000-8000-000000000011";
    await begin(db, lateId, "first save after the parent advances");
    await asService(db, "select public.tutor_ai_mark_expansion_dispatched($1)", [lateId]);
    await asService(db, "select public.tutor_ai_mark_dispatched($1)", [lateId]);
    const lateSave = await asService(db, "select public.tutor_ai_complete_expansion($1,$2::jsonb)", [
      lateId,
      JSON.stringify(outcome("succeeded", sha("late-first"), { phrases: ["leaves sunlight"] })),
    ]);
    check("the first expansion save still requires a reserved parent", !lateSave.ok && String(lateSave.error).includes("TUTOR_AI_NOT_PENDING"), lateSave.error ?? "");

    const resumeId = "66000000-0000-4000-8000-000000000005";
    await begin(db, resumeId, "reconcile while reserved");
    await asService(db, "select public.tutor_ai_mark_expansion_dispatched($1)", [resumeId]);
    await asService(db, "select public.tutor_ai_complete_expansion($1,$2::jsonb)", [
      resumeId,
      JSON.stringify(outcome("unknown", sha("resume-unknown"), { errorCode: "timeout", providerDetail: "timeout" })),
    ]);
    const deniedReconcile = await as(db, EDITOR, "select public.tutor_ai_reconcile_unknown_expansion($1,$2::jsonb)", [
      resumeId,
      JSON.stringify(outcome("succeeded", sha("resume-confirmed"), { phrases: ["leaves sunlight"] })),
    ]);
    check("authenticated cannot reconcile an expansion", !deniedReconcile.ok && deniedReconcile.code === "42501", deniedReconcile.error ?? "");
    const resumed = await asService(db, "select public.tutor_ai_reconcile_unknown_expansion($1,$2::jsonb) as value", [
      resumeId,
      JSON.stringify(outcome("succeeded", sha("resume-confirmed"), { phrases: ["leaves sunlight"] })),
    ]);
    const resumeRow = await db.query(
      `select r.status as parent_status, s.status as stage_status, s.phrases, s.uncertainty_error_code, s.uncertainty_detail, s.provider_detail, s.resolved_at
       from public.tutor_ai_answer_runs r join public.tutor_ai_run_stages s on s.run_id = r.id where r.id = $1`,
      [resumeId],
    );
    check(
      "a confirmed expansion keeps a reserved parent resumable and preserves the timeout",
      resumed.ok &&
        resumed.rows[0].value.parentAction === "resume" &&
        resumed.rows[0].value.idempotent === false &&
        resumeRow.rows[0].parent_status === "reserved" &&
        resumeRow.rows[0].stage_status === "succeeded" &&
        resumeRow.rows[0].uncertainty_error_code === "timeout" &&
        resumeRow.rows[0].uncertainty_detail === "timeout" &&
        resumeRow.rows[0].provider_detail === "timeout" &&
        resumeRow.rows[0].resolved_at != null,
      resumed.error ?? JSON.stringify(resumeRow.rows[0]),
    );
    const resumeAgain = await asService(db, "select public.tutor_ai_reconcile_unknown_expansion($1,$2::jsonb) as value", [
      resumeId,
      JSON.stringify(outcome("succeeded", sha("resume-confirmed"), { phrases: ["leaves sunlight"] })),
    ]);
    const resumeClash = await asService(db, "select public.tutor_ai_reconcile_unknown_expansion($1,$2::jsonb) as value", [
      resumeId,
      JSON.stringify(outcome("succeeded", sha("resume-other"), { phrases: ["glucose leaves"] })),
    ]);
    check(
      "the same confirmed expansion retries and a different one conflicts",
      resumeAgain.ok && resumeAgain.rows[0].value.idempotent === true && !resumeClash.ok && String(resumeClash.error).includes("TUTOR_AI_CONFLICT"),
      resumeClash.error ?? "",
    );

    const closedExpansion = await asService(db, "select public.tutor_ai_reconcile_unknown_expansion($1,$2::jsonb) as value", [
      unknownId,
      JSON.stringify(outcome("succeeded", sha("closed-confirmed"), { phrases: ["leaves sunlight"] })),
    ]);
    const closedParent = await db.query("select status from public.tutor_ai_answer_runs where id = $1", [unknownId]);
    const closedDispatch = await asService(db, "select public.tutor_ai_mark_dispatched($1)", [unknownId]);
    check(
      "reconciling an expansion does not reopen an unknown parent or dispatch an answer",
      closedExpansion.ok && closedExpansion.rows[0].value.parentAction === "closed" && closedParent.rows[0].status === "unknown" && !closedDispatch.ok,
      closedExpansion.error ?? closedDispatch.error ?? "",
    );

    const failId = "66000000-0000-4000-8000-000000000006";
    await begin(db, failId, "reconcile failure");
    await asService(db, "select public.tutor_ai_mark_expansion_dispatched($1)", [failId]);
    await asService(db, "select public.tutor_ai_complete_expansion($1,$2::jsonb)", [
      failId,
      JSON.stringify(outcome("unknown", sha("fail-unknown"), { errorCode: "timeout", providerDetail: "dropped connection" })),
    ]);
    const failedExpansion = await asService(db, "select public.tutor_ai_reconcile_unknown_expansion($1,$2::jsonb) as value", [
      failId,
      JSON.stringify(outcome("failed", sha("fail-confirmed"), { errorCode: "invalid_output" })),
    ]);
    const failedParent = await db.query(
      "select r.status, r.provider_called, s.uncertainty_detail from public.tutor_ai_answer_runs r join public.tutor_ai_run_stages s on s.run_id = r.id where r.id = $1",
      [failId],
    );
    check(
      "a confirmed expansion failure closes a reserved parent and keeps the original detail",
      failedExpansion.ok &&
        failedExpansion.rows[0].value.parentAction === "closed" &&
        failedParent.rows[0].status === "failed" &&
        failedParent.rows[0].provider_called === false &&
        failedParent.rows[0].uncertainty_detail === "dropped connection",
      failedExpansion.error ?? JSON.stringify(failedParent.rows[0]),
    );

    const left = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_066" });
    const right = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_066" });
    const third = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_066" });
    await left.connect();
    await right.connect();
    await third.connect();
    try {
      const duplicateId = "66000000-0000-4000-8000-000000000007";
      const [firstBegin, secondBegin] = await Promise.all([
        begin(left, duplicateId, "concurrent begin"),
        begin(right, duplicateId, "concurrent begin"),
      ]);
      const duplicateRows = await db.query("select count(*)::integer as count from public.tutor_ai_answer_runs where question_hash = $1", [sha("concurrent begin")]);
      check(
        "concurrent begins share one reserved operation",
        firstBegin.ok && secondBegin.ok && firstBegin.rows[0].value.runId === secondBegin.rows[0].value.runId && duplicateRows.rows[0].count === 1,
        `${firstBegin.error ?? ""} ${secondBegin.error ?? ""}`,
      );

      const markId = "66000000-0000-4000-8000-000000000009";
      await begin(db, markId, "concurrent expansion dispatch");
      const [markA, markB] = await Promise.all([
        asService(left, "select public.tutor_ai_mark_expansion_dispatched($1) as value", [markId]),
        asService(right, "select public.tutor_ai_mark_expansion_dispatched($1) as value", [markId]),
      ]);
      const expansionAcquired = [markA, markB].filter((row) => row.ok && row.rows[0].value.acquired === true).length;
      check(
        "concurrent expansion dispatches acquire once",
        expansionAcquired === 1 && markA.ok && markB.ok,
        `${markA.error ?? ""} ${markB.error ?? ""}`,
      );

      const pairId = "66000000-0000-4000-8000-000000000010";
      await begin(db, pairId, "concurrent expansion completion");
      await asService(db, "select public.tutor_ai_mark_expansion_dispatched($1)", [pairId]);
      const pairPayload = JSON.stringify(outcome("succeeded", sha("pair"), { phrases: ["leaves sunlight"] }));
      const [doneA, doneB] = await Promise.all([
        asService(left, "select public.tutor_ai_complete_expansion($1,$2::jsonb) as value", [pairId, pairPayload]),
        asService(right, "select public.tutor_ai_complete_expansion($1,$2::jsonb) as value", [pairId, pairPayload]),
      ]);
      const writes = [doneA, doneB].filter((row) => row.ok && row.rows[0].value.idempotent === false).length;
      const repeats = [doneA, doneB].filter((row) => row.ok && row.rows[0].value.idempotent === true).length;
      check(
        "concurrent identical expansion completions write once",
        writes === 1 && repeats === 1,
        `${doneA.error ?? JSON.stringify(doneA.rows?.[0]?.value)} ${doneB.error ?? JSON.stringify(doneB.rows?.[0]?.value)}`,
      );

      await db.query("begin");
      await db.query(
        `select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('tutor-ai-answer:' || requested_by::text, 0))
         from public.tutor_ai_answer_runs where id = $1`,
        [resumeId],
      );
      await db.query("select id from public.tutor_ai_answer_runs where id = $1 for update", [resumeId]);
      let finished = 0;
      const racingComplete = asService(left, "select public.tutor_ai_complete_expansion($1,$2::jsonb) as value", [
        resumeId,
        JSON.stringify(outcome("succeeded", sha("resume-confirmed"), { phrases: ["leaves sunlight"] })),
      ]).then((value) => {
        finished += 1;
        return value;
      });
      const racingDispatch = asService(right, "select public.tutor_ai_mark_dispatched($1) as value", [resumeId]).then((value) => {
        finished += 1;
        return value;
      });
      const racingBegin = begin(third, "66000000-0000-4000-8000-000000000008", "concurrent during lock").then((value) => {
        finished += 1;
        return value;
      });
      await new Promise((resolve) => setTimeout(resolve, 400));
      check("begin, expansion completion and answer dispatch wait on the same admin lock", finished === 0, String(finished));
      await db.query("commit");
      const [raceComplete, raceDispatch, raceBegin] = await Promise.all([racingComplete, racingDispatch, racingBegin]);
      const secondDispatch = await asService(db, "select public.tutor_ai_mark_dispatched($1) as value", [resumeId]);
      check(
        "overlapping begin, expansion completion and answer dispatch finish with one answer dispatch",
        raceComplete.ok &&
          raceComplete.rows[0].value.idempotent === true &&
          raceDispatch.ok &&
          raceDispatch.rows[0].value.acquired === true &&
          raceBegin.ok &&
          secondDispatch.ok &&
          secondDispatch.rows[0].value.acquired === false &&
          !String(raceComplete.error ?? raceDispatch.error ?? raceBegin.error ?? "").includes("deadlock"),
        `${raceComplete.error ?? ""} ${raceDispatch.error ?? ""} ${raceBegin.error ?? ""}`,
      );
    } finally {
      await db.query("rollback").catch(() => undefined);
      await left.end().catch(() => undefined);
      await right.end().catch(() => undefined);
      await third.end().catch(() => undefined);
    }
  } finally {
    await db.end().catch(() => undefined);
    if (!stopped) {
      stopped = true;
      await postgres.stop().catch(() => undefined);
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
  }

  const failed = results.filter((item) => !item).length;
  console.log(`${results.length - failed}/${results.length} checks passed`);
  if (failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "expansion database check failed");
  process.exit(1);
});
