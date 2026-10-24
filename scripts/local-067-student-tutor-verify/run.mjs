/**
 * Isolated database proof for migration 067. The hosted database does not have it.
 * Do not apply 067, or rerun 053–066, on the hosted database.
 * No remote database and no provider call.
 *
 *   node scripts/local-067-student-tutor-verify/run.mjs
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
const port = 55480;
const pg = createRequire(path.join(deps, "package.json"))("pg");

const STUDENT = "67000000-0000-4000-8000-000000000001";
const OTHER = "67000000-0000-4000-8000-000000000002";
const INACTIVE = "67000000-0000-4000-8000-000000000003";
const UNPAID = "67000000-0000-4000-8000-000000000004";
const ZERO = "67000000-0000-4000-8000-000000000005";
const RACE = "67000000-0000-4000-8000-000000000006";
const SHARED = "67000000-0000-4000-8000-000000000007";
const EXPIRE = "67000000-0000-4000-8000-000000000008";
const WRITERS = "67000000-0000-4000-8000-000000000009";
const MIX = "67000000-0000-4000-8000-000000000010";
const BUSY = "67000000-0000-4000-8000-000000000011";
const EDITOR = "67000000-0000-4000-8000-000000000066";
const MATHS = "22222222-2222-4222-8222-222222222222";
const PLAN = "67000000-0000-4000-8000-000000000101";
const PLAN_WIDE = "67000000-0000-4000-8000-000000000102";
const PLAN_ZERO = "67000000-0000-4000-8000-000000000100";
const PLAN_TWO = "67000000-0000-4000-8000-000000000103";
const RUN = "67000000-0000-4000-8000-000000000201";

function sha(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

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

function beginArgs(studentId, operationId, question) {
  return [studentId, "GH", "wassce", MATHS, "shs", "en", sha(question), sha(`${question}:input`), "fake", "fake-tutor-v1", operationId];
}

const BEGIN = `select public.student_tutor_begin($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as value`;

function outcome(status, hash, extra = {}) {
  return {
    status,
    outcomeHash: hash,
    provider: "fake",
    model: "fake-tutor-v1",
    providerCalled: true,
    providerDetail: status === "unknown" ? "timeout" : null,
    errorCode: status === "succeeded" ? null : "timeout",
    answerStatus: status === "succeeded" ? "answered" : null,
    answerText: status === "succeeded" ? "From the approved note." : null,
    citationIds: status === "succeeded" ? ["section-1"] : [],
    teachingIds: [],
    syllabusIds: [],
    insufficientReason: null,
    phrases: [],
    inputTokens: 10,
    outputTokens: 8,
    cachedInputTokens: 0,
    estimatedCostUsd: null,
    latencyMs: 12,
    ...extra,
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
  await admin.query("create database eps_067 with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'");
  await admin.end();
  const db = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_067" });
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

    for (const [id, email] of [
      [STUDENT, "student067@test.local"],
      [OTHER, "other067@test.local"],
      [INACTIVE, "inactive067@test.local"],
      [UNPAID, "unpaid067@test.local"],
      [ZERO, "zero067@test.local"],
      [RACE, "race067@test.local"],
      [SHARED, "shared067@test.local"],
      [EXPIRE, "expire067@test.local"],
      [WRITERS, "writers067@test.local"],
      [MIX, "mix067@test.local"],
      [BUSY, "busy067@test.local"],
      [EDITOR, "editor067@test.local"],
    ]) {
      await db.query("insert into auth.users (id, email) values ($1, $2)", [id, email]);
    }
    await db.query("update public.profiles set role = 'admin', full_name = 'Editor' where id = $1", [EDITOR]);
    await db.query("update public.profiles set is_active = false where id = $1", [INACTIVE]);
    await db.query(
      `insert into public.admin_memberships (user_id, level, status, permissions, delegable, created_by)
       values ($1, 'sub_admin', 'active', array['content.view','content.edit'], '{}', $1)`,
      [EDITOR],
    );
    await db.query(
      `insert into public.subscription_plans (id, name, slug, billing_interval, price, currency, trial_days, ai_daily_limit, retake_limit, is_active, display_order)
       values ($1, 'Student tutor one', 'student-tutor-one', 'monthly', 1, 'GHS', 0, 1, 1, true, 90),
              ($2, 'Student tutor wide', 'student-tutor-wide', 'monthly', 1, 'GHS', 0, 5, 1, true, 92),
              ($3, 'Student tutor zero', 'student-tutor-zero', 'monthly', 1, 'GHS', 0, 0, 1, true, 91),
              ($4, 'Student tutor two', 'student-tutor-two', 'monthly', 1, 'GHS', 0, 2, 1, true, 93)`,
      [PLAN, PLAN_WIDE, PLAN_ZERO, PLAN_TWO],
    );
    await db.query(
      `insert into public.subscriptions (student_id, plan_id, status, source, starts_at, expires_at)
       values ($1, $4, 'active', 'admin', now() - interval '1 day', now() + interval '30 days'),
              ($2, $5, 'active', 'admin', now() - interval '1 day', now() + interval '30 days'),
              ($3, $6, 'active', 'admin', now() - interval '1 day', now() + interval '30 days'),
              ($7, $4, 'active', 'admin', now() - interval '1 day', now() + interval '30 days'),
              ($8, $9, 'active', 'admin', now() - interval '1 day', now() + interval '30 days'),
              ($10, $5, 'active', 'admin', now() - interval '1 day', now() + interval '30 days'),
              ($11, $9, 'active', 'admin', now() - interval '1 day', now() + interval '30 days'),
              ($12, $4, 'active', 'admin', now() - interval '1 day', now() + interval '30 days'),
              ($13, $4, 'active', 'admin', now() - interval '1 day', now() + interval '30 days')`,
      [STUDENT, OTHER, ZERO, PLAN, PLAN_WIDE, PLAN_ZERO, RACE, SHARED, PLAN_TWO, EXPIRE, WRITERS, MIX, BUSY],
    );

    const source = "67000000-0000-4000-8000-000000000301";
    const version = "67000000-0000-4000-8000-000000000302";
    const section = "67000000-0000-4000-8000-000000000303";
    const syllabusSource = "67000000-0000-4000-8000-000000000311";
    const syllabusVersion = "67000000-0000-4000-8000-000000000312";
    await db.query(
      `insert into public.tutor_knowledge_sources (id, country_code, curriculum_code, subject_id, level_code, language_code, document_title, resource_kind, created_by)
       values ($1, 'GH', 'wassce', $2, 'shs', 'en', 'Isolated teaching note', 'teaching_explanation', $3),
              ($4, 'GH', 'wassce', $2, 'shs', 'en', 'Isolated syllabus', 'syllabus_objective', $3)`,
      [source, MATHS, EDITOR, syllabusSource],
    );
    const body = "Plants make food using light in their leaves.";
    await db.query(
      `insert into public.tutor_knowledge_versions (id, source_id, version_number, status, provenance_label, content_sha256, created_by)
       values ($1, $2, 1, 'draft', 'Isolated test note', $3, $4),
              ($5, $6, 1, 'draft', 'Isolated syllabus note', $3, $4)`,
      [version, source, sha(body), EDITOR, syllabusVersion, syllabusSource],
    );
    await db.query(
      `insert into public.tutor_knowledge_sections (id, version_id, section_order, section_label, page_start, page_end, body_text)
       values ($1, $2, 0, 'Leaves', 2, 3, $3)`,
      [section, version, body],
    );
    await db.query(
      `update public.tutor_knowledge_versions set status = 'approved', approved_by = $2, approved_at = now() where id = $1`,
      [version, EDITOR],
    );

    const listed = await asService(db, "select public.student_tutor_search_scope($1,'GH','wassce',$2,'shs','en',$3,true) as value", [STUDENT, MATHS, "plants food light"]);
    const teaching = listed.ok ? listed.rows[0].value.teaching : [];
    check(
      "approved teaching is found by a full-scope search",
      listed.ok && teaching.length === 1 && teaching[0].sectionId === section && teaching[0].pageStart === 2 && teaching[0].pageEnd === 3,
      listed.error ?? "",
    );
    check("the draft syllabus is not returned", listed.ok && listed.rows[0].value.syllabus.length === 0 && listed.rows[0].value.approvedTeaching === true);
    const wrongScope = await asService(db, "select public.student_tutor_search_scope($1,'NG','wassce',$2,'shs','en',$3,true) as value", [STUDENT, MATHS, "plants food light"]);
    check(
      "a different country returns no passages",
      wrongScope.ok && wrongScope.rows[0].value.teaching.length === 0 && wrongScope.rows[0].value.approvedTeaching === false,
      wrongScope.error ?? "",
    );

    const unpaid = await asService(db, BEGIN, beginArgs(UNPAID, RUN, "plants"));
    check("a student without a plan is not entitled", !unpaid.ok && String(unpaid.error).includes("TUTOR_NOT_ENTITLED"), unpaid.error ?? "");
    const inactive = await asService(db, BEGIN, beginArgs(INACTIVE, RUN, "plants"));
    check("an inactive student is rejected", !inactive.ok && String(inactive.error).includes("TUTOR_FORBIDDEN"), inactive.error ?? "");
    const zero = await asService(db, BEGIN, beginArgs(ZERO, RUN, "plants"));
    check("a zero allowance is rejected", !zero.ok && String(zero.error).includes("TUTOR_AI_LIMIT"), zero.error ?? "");

    const denied = await asUser(db, STUDENT, BEGIN, beginArgs(STUDENT, RUN, "plants"));
    check("an authenticated student cannot call the reservation function", !denied.ok && denied.code === "42501", denied.error ?? "");
    const adminDenied = await asUser(db, STUDENT, "select public.admin_begin_tutor_ai_answer($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)", [
      "GH", "wassce", MATHS, "shs", "en", sha("plants"), sha("plants:input"), "fake", "fake-tutor-v1", RUN,
    ]);
    check("a student still cannot start an admin tutor run", !adminDenied.ok && String(adminDenied.error).includes("TUTOR_FORBIDDEN"), adminDenied.error ?? "");

    const begun = await asService(db, BEGIN, beginArgs(STUDENT, RUN, "plants and light"));
    check("the entitled student reserves one operation", begun.ok && begun.rows[0].value.status === "reserved" && begun.rows[0].value.resumed === false, begun.error ?? "");
    const same = await asService(db, BEGIN, beginArgs(STUDENT, RUN, "plants and light"));
    check("the same operation resumes", same.ok && same.rows[0].value.resumed === true && same.rows[0].value.runId === RUN, same.error ?? "");
    const stolen = await asService(db, BEGIN, beginArgs(OTHER, RUN, "plants and light"));
    check("another student cannot use that operation id", !stolen.ok && String(stolen.error).includes("TUTOR_FORBIDDEN"), stolen.error ?? "");

    const marked = await asService(db, "select public.student_tutor_mark_dispatched($1,$2) as value", [STUDENT, RUN]);
    check("dispatch is stored before a provider call", marked.ok && marked.rows[0].value.acquired === true, marked.error ?? "");
    const markedAgain = await asService(db, "select public.student_tutor_mark_dispatched($1,$2) as value", [STUDENT, RUN]);
    check("a second dispatch does not acquire", markedAgain.ok && markedAgain.rows[0].value.acquired === false, markedAgain.error ?? "");

    const hash = sha("answer-one");
    const saved = await asService(db, "select public.student_tutor_complete($1,$2,$3::jsonb) as value", [STUDENT, RUN, JSON.stringify(outcome("succeeded", hash))]);
    check("the answer completion is saved", saved.ok && saved.rows[0].value.idempotent === false, saved.error ?? "");
    const savedAgain = await asService(db, "select public.student_tutor_complete($1,$2,$3::jsonb) as value", [STUDENT, RUN, JSON.stringify(outcome("succeeded", hash))]);
    check("the same completion is idempotent", savedAgain.ok && savedAgain.rows[0].value.idempotent === true, savedAgain.error ?? "");
    const clash = await asService(db, "select public.student_tutor_complete($1,$2,$3::jsonb) as value", [STUDENT, RUN, JSON.stringify(outcome("succeeded", sha("other")))]);
    check("a different completion conflicts", !clash.ok && String(clash.error).includes("TUTOR_AI_CONFLICT"), clash.error ?? "");
    const logs = await db.query("select count(*)::integer as total from public.ai_usage_logs where student_id = $1 and feature = 'tutor'", [STUDENT]);
    check("one answer call writes one usage row", logs.rows[0].total === 1);

    const reload = await asService(db, BEGIN, beginArgs(STUDENT, "67000000-0000-4000-8000-000000000299", "plants and light"));
    check("a new id for the same question resumes today's answer", reload.ok && reload.rows[0].value.runId === RUN && reload.rows[0].value.status === "succeeded", reload.error ?? "");
    const runs = await db.query("select count(*)::integer as total from public.student_tutor_ai_runs where student_id = $1", [STUDENT]);
    check("the reload did not create another operation", runs.rows[0].total === 1);

    const otherRun = "67000000-0000-4000-8000-000000000202";
    const second = await asService(db, BEGIN, beginArgs(STUDENT, otherRun, "second question"));
    check("the daily allowance blocks a second operation", !second.ok && String(second.error).includes("TUTOR_AI_LIMIT"), second.error ?? "");

    const cross = await asService(db, "select public.student_tutor_complete($1,$2,$3::jsonb)", [OTHER, RUN, JSON.stringify(outcome("succeeded", hash))]);
    check("another student cannot complete the run", !cross.ok && String(cross.error).includes("TUTOR_FORBIDDEN"), cross.error ?? "");

    const expandRun = "67000000-0000-4000-8000-000000000203";
    const expandBegin = await asService(db, BEGIN, beginArgs(OTHER, expandRun, "expansion question"));
    const expandMark = await asService(db, "select public.student_tutor_mark_expansion_dispatched($1,$2) as value", [OTHER, expandRun]);
    const expandHash = sha("expansion");
    const expandSave = await asService(db, "select public.student_tutor_complete_expansion($1,$2,$3::jsonb) as value", [
      OTHER,
      expandRun,
      JSON.stringify(outcome("succeeded", expandHash, { phrases: ["plants make food"], providerCalled: false, answerStatus: null, answerText: null, errorCode: null })),
    ]);
    const parent = await db.query("select status from public.student_tutor_ai_runs where id = $1", [expandRun]);
    const expandAnswer = await asService(db, "select public.student_tutor_mark_dispatched($1,$2)", [OTHER, expandRun]);
    const expandAnswerSave = await asService(db, "select public.student_tutor_complete($1,$2,$3::jsonb) as value", [
      OTHER,
      expandRun,
      JSON.stringify(outcome("succeeded", sha("expansion-answer"), { citationIds: [section] })),
    ]);
    const expandLogs = await db.query(
      "select count(*)::integer as rows, coalesce(sum(request_units), 0)::integer as units from public.ai_usage_logs where student_id = $1 and feature = 'tutor'",
      [OTHER],
    );
    const expandStages = await db.query("select stage from public.student_tutor_ai_stages where run_id = $1 order by stage", [expandRun]);
    check(
      "expansion and the answer share one allowance unit and two stage rows",
      expandBegin.ok && expandMark.ok && expandSave.ok && expandAnswer.ok && expandAnswerSave.ok && parent.rows[0].status === "reserved" && expandLogs.rows[0].rows === 1 && expandLogs.rows[0].units === 1 && expandStages.rows.map((row) => row.stage).join(",") === "answer,expansion",
      expandSave.error ?? expandAnswerSave.error ?? "",
    );

    const unknownRun = "67000000-0000-4000-8000-000000000204";
    const unknownBegin = await asService(db, BEGIN, beginArgs(OTHER, unknownRun, "unknown question"));
    if (unknownBegin.ok) await asService(db, "select public.student_tutor_mark_dispatched($1,$2)", [OTHER, unknownRun]);
    const unknownHash = sha("unknown");
    const unknownSave = await asService(db, "select public.student_tutor_complete($1,$2,$3::jsonb) as value", [
      OTHER,
      unknownRun,
      JSON.stringify(outcome("unknown", unknownHash, { answerStatus: null, answerText: null, citationIds: [] })),
    ]);
    const unknownAgain = await asService(db, BEGIN, beginArgs(OTHER, "67000000-0000-4000-8000-000000000298", "unknown question"));
    check("an unknown result is resumed and not replaced", unknownSave.ok && unknownAgain.ok && unknownAgain.rows[0].value.status === "unknown" && unknownAgain.rows[0].value.runId === unknownRun, unknownSave.error ?? unknownAgain.error ?? "");

    const removed = await db.query("delete from public.student_tutor_ai_runs where id = $1", [RUN]).then(() => ({ ok: true })).catch((error) => ({ ok: false, error: error.message }));
    check("a finished run cannot be deleted", !removed.ok && String(removed.error).includes("TUTOR_AI_IMMUTABLE"), removed.error ?? "");

    const editor = await asUser(db, EDITOR, "select public.admin_begin_tutor_ai_answer($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as value", [
      "GH", "wassce", MATHS, "shs", "en", sha("admin still works"), sha("admin:input"), "fake", "fake-tutor-v1", "67000000-0000-4000-8000-000000000401",
    ]);
    check("the admin tutor reservation still works", editor.ok && editor.rows[0].value.status === "reserved", editor.error ?? "");

    const lateSource = "67000000-0000-4000-8000-000000000321";
    const lateVersion = "67000000-0000-4000-8000-000000000322";
    const lateSection = "67000000-0000-4000-8000-000000000363";
    await db.query(
      `insert into public.tutor_knowledge_sources (id, country_code, curriculum_code, subject_id, level_code, language_code, document_title, resource_kind, created_by)
       values ($1, 'GH', 'wassce', $2, 'shs', 'en', 'Z late teaching note', 'teaching_explanation', $3)`,
      [lateSource, MATHS, EDITOR],
    );
    await db.query(
      `insert into public.tutor_knowledge_versions (id, source_id, version_number, status, provenance_label, content_sha256, created_by)
       values ($1, $2, 1, 'draft', 'Late teaching note', $3, $4)`,
      [lateVersion, lateSource, sha("late-scope"), EDITOR],
    );
    for (let index = 0; index < 40; index += 1) {
      await db.query(
        `insert into public.tutor_knowledge_sections (version_id, section_order, section_label, page_start, page_end, body_text)
         values ($1, $2, $3, 1, 1, 'Coastal erosion moves sediment along the shore.')`,
        [lateVersion, index, `Filler ${index}`],
      );
    }
    await db.query(
      `insert into public.tutor_knowledge_sections (id, version_id, section_order, section_label, page_start, page_end, body_text)
       values ($1, $2, 40, 'Photosynthesis', 12, 13, 'Plants make food using light in their leaves.')`,
      [lateSection, lateVersion],
    );
    await db.query(
      `update public.tutor_knowledge_versions set status = 'approved', approved_by = $2, approved_at = now() where id = $1`,
      [lateVersion, EDITOR],
    );
    const lateSearch = await asService(db, "select public.student_tutor_search_scope($1,'GH','wassce',$2,'shs','en',$3,false) as value", [STUDENT, MATHS, "plants food light"]);
    const lateHits = lateSearch.ok ? lateSearch.rows[0].value.teaching.map((item) => item.sectionId) : [];
    const lateHit = lateSearch.ok ? lateSearch.rows[0].value.teaching.find((item) => item.sectionId === lateSection) : null;
    check(
      "a relevant teaching section after 40 earlier sections is still found",
      lateSearch.ok && lateHits.includes(lateSection) && lateHit && lateHit.pageStart === 12 && lateHit.pageEnd === 13 && lateHit.text.includes("leaves"),
      lateSearch.error ?? lateHits.join(","),
    );

    const syllabusMany = "67000000-0000-4000-8000-000000000371";
    const syllabusManyVersion = "67000000-0000-4000-8000-000000000372";
    await db.query(
      `insert into public.tutor_knowledge_sources (id, country_code, curriculum_code, subject_id, level_code, language_code, document_title, resource_kind, created_by)
       values ($1, 'GH', 'wassce', $2, 'shs', 'en', 'Many syllabus objectives', 'syllabus_objective', $3)`,
      [syllabusMany, MATHS, EDITOR],
    );
    await db.query(
      `insert into public.tutor_knowledge_versions (id, source_id, version_number, status, provenance_label, content_sha256, created_by)
       values ($1, $2, 1, 'draft', 'Many syllabus notes', $3, $4)`,
      [syllabusManyVersion, syllabusMany, sha("syllabus-many"), EDITOR],
    );
    for (let index = 0; index < 45; index += 1) {
      await db.query(
        `insert into public.tutor_knowledge_sections (version_id, section_order, section_label, page_start, page_end, body_text)
         values ($1, $2, $3, 4, 4, 'Plants make food using light in their leaves.')`,
        [syllabusManyVersion, index, `Objective ${index}`],
      );
    }
    await db.query(
      `update public.tutor_knowledge_versions set status = 'approved', approved_by = $2, approved_at = now() where id = $1`,
      [syllabusManyVersion, EDITOR],
    );
    const crowded = await asService(db, "select public.student_tutor_search_scope($1,'GH','wassce',$2,'shs','en',$3,false) as value", [STUDENT, MATHS, "plants food light"]);
    const crowdedValue = crowded.ok ? crowded.rows[0].value : null;
    check(
      "many syllabus sections do not take the teaching passages",
      crowded.ok && crowdedValue.teaching.some((item) => item.sectionId === lateSection) && crowdedValue.teaching.every((item) => item.resourceKind === "teaching_explanation") && crowdedValue.syllabus.length === 2 && crowdedValue.syllabusOmitted === true && crowdedValue.syllabus.every((item) => item.resourceKind === "syllabus_objective"),
      crowded.error ?? "",
    );

    await db.query(
      `update public.tutor_knowledge_versions
       set status = 'withdrawn', withdrawn_by = $2, withdrawn_at = now(), withdrawal_reason = 'Removed from the pilot scope.'
       where id = $1`,
      [version, EDITOR],
    );
    const withdrawnRead = await asService(db, "select public.student_tutor_read_citations($1,'GH','wassce',$2,'shs','en',$3::jsonb,true) as value", [STUDENT, MATHS, JSON.stringify([section])]);
    const withdrawnSearch = await asService(db, "select public.student_tutor_search_scope($1,'GH','wassce',$2,'shs','en',$3,true) as value", [STUDENT, MATHS, "plants food light"]);
    const withdrawnBody = JSON.stringify(withdrawnRead.ok ? withdrawnRead.rows[0].value : {});
    check(
      "a withdrawn citation is not returned as current support",
      withdrawnRead.ok && withdrawnRead.rows[0].value.sections.length === 0 && !withdrawnBody.includes("Isolated teaching") && withdrawnSearch.ok && withdrawnSearch.rows[0].value.teaching.every((item) => item.sectionId !== section),
      withdrawnRead.error ?? withdrawnSearch.error ?? "",
    );
    const savedRun = await asService(db, "select public.student_tutor_read_run($1,$2) as value", [STUDENT, RUN]);
    const stolenRun = await asService(db, "select public.student_tutor_read_run($1,$2) as value", [OTHER, RUN]);
    const studentRun = await asUser(db, STUDENT, "select public.student_tutor_read_run($1,$2)", [STUDENT, RUN]);
    check(
      "the saved run stays on the server and another student cannot read it",
      savedRun.ok && savedRun.rows[0].value.status === "succeeded" && !stolenRun.ok && String(stolenRun.error).includes("TUTOR_FORBIDDEN") && !studentRun.ok && studentRun.code === "42501",
      stolenRun.error ?? studentRun.error ?? "",
    );

    const retryRun = "67000000-0000-4000-8000-000000000221";
    const retryBegin = await asService(db, BEGIN, beginArgs(EXPIRE, retryRun, "retry expansion"));
    const retryMark = await asService(db, "select public.student_tutor_mark_expansion_dispatched($1,$2) as value", [EXPIRE, retryRun]);
    const retryHash = sha("expansion-unknown");
    const retryOutcome = outcome("unknown", retryHash, { providerDetail: "socket timeout", phrases: [], answerStatus: null, answerText: null, citationIds: [], providerCalled: false });
    const retrySave = await asService(db, "select public.student_tutor_complete_expansion($1,$2,$3::jsonb) as value", [EXPIRE, retryRun, JSON.stringify(retryOutcome)]);
    const retryAgain = await asService(db, "select public.student_tutor_complete_expansion($1,$2,$3::jsonb) as value", [EXPIRE, retryRun, JSON.stringify(retryOutcome)]);
    const reconciled = await asService(db, "select public.student_tutor_reconcile_expansion($1,$2,$3::jsonb) as value", [
      EXPIRE,
      retryRun,
      JSON.stringify(outcome("succeeded", sha("expansion-reconciled"), { phrases: ["plants make food"], errorCode: null, providerDetail: null, providerCalled: false, answerStatus: null, answerText: null })),
    ]);
    const retryStage = await db.query(
      "select status, uncertainty_detail, uncertainty_error_code, provider_detail, phrases from public.student_tutor_ai_stages where run_id = $1 and stage = 'expansion'",
      [retryRun],
    );
    const retryLogs = await db.query("select count(*)::integer as rows, coalesce(sum(request_units), 0)::integer as units from public.ai_usage_logs where student_id = $1", [EXPIRE]);
    check(
      "expansion completion retries and reconciliation keep one unit and the original diagnostic",
      retryBegin.ok && retryMark.ok && retryMark.rows[0].value.acquired === true && retrySave.ok && retryAgain.ok && retryAgain.rows[0].value.idempotent === true && reconciled.ok && reconciled.rows[0].value.idempotent === false && retryStage.rows[0].status === "succeeded" && retryStage.rows[0].uncertainty_detail === "socket timeout" && retryStage.rows[0].uncertainty_error_code === "timeout" && retryStage.rows[0].provider_detail === "socket timeout" && retryLogs.rows[0].rows === 1 && retryLogs.rows[0].units === 1,
      retrySave.error ?? retryAgain.error ?? reconciled.error ?? "",
    );

    const expireRun = "67000000-0000-4000-8000-000000000222";
    const heldRun = "67000000-0000-4000-8000-000000000223";
    const expireBegin = await asService(db, BEGIN, beginArgs(EXPIRE, expireRun, "expire during the call"));
    const heldBegin = await asService(db, BEGIN, beginArgs(EXPIRE, heldRun, "held for dispatch"));
    const expireDispatch = await asService(db, "select public.student_tutor_mark_dispatched($1,$2) as value", [EXPIRE, expireRun]);
    await db.query("update public.subscriptions set expires_at = now() - interval '1 minute' where student_id = $1", [EXPIRE]);
    const expireHash = sha("after-expiry");
    const expireSave = await asService(db, "select public.student_tutor_complete($1,$2,$3::jsonb) as value", [EXPIRE, expireRun, JSON.stringify(outcome("succeeded", expireHash, { citationIds: [lateSection] }))]);
    const expireAgain = await asService(db, "select public.student_tutor_complete($1,$2,$3::jsonb) as value", [EXPIRE, expireRun, JSON.stringify(outcome("succeeded", expireHash, { citationIds: [lateSection] }))]);
    const expireThird = await asService(db, "select public.student_tutor_complete($1,$2,$3::jsonb) as value", [EXPIRE, expireRun, JSON.stringify(outcome("succeeded", expireHash, { citationIds: [lateSection] }))]);
    const expireDispatchBlocked = await asService(db, "select public.student_tutor_mark_dispatched($1,$2) as value", [EXPIRE, heldRun]);
    const expireBeginBlocked = await asService(db, BEGIN, beginArgs(EXPIRE, "67000000-0000-4000-8000-000000000224", "after expiry"));
    const expireRead = await asService(db, "select public.student_tutor_read_citations($1,'GH','wassce',$2,'shs','en',$3::jsonb,false) as value", [EXPIRE, MATHS, JSON.stringify([lateSection])]);
    const expireLogs = await db.query("select response_status, count(*)::integer as rows, coalesce(sum(request_units), 0)::integer as units from public.ai_usage_logs where student_id = $1 group by response_status", [EXPIRE]);
    const expireReturned = JSON.stringify(expireSave.ok ? expireSave.rows[0].value : {});
    check(
      "a dispatched result can be saved after expiry without another call or a student read",
      expireBegin.ok && heldBegin.ok && expireDispatch.ok && expireSave.ok && expireSave.rows[0].value.idempotent === false && expireAgain.ok && expireAgain.rows[0].value.idempotent === true && !expireDispatchBlocked.ok && String(expireDispatchBlocked.error).includes("TUTOR_NOT_ENTITLED") && !expireBeginBlocked.ok && String(expireBeginBlocked.error).includes("TUTOR_NOT_ENTITLED") && !expireRead.ok && !expireReturned.includes("answerText") && expireLogs.rows.reduce((sum, row) => sum + row.units, 0) === 3,
      expireSave.error ?? expireAgain.error ?? expireDispatchBlocked.error ?? expireRead.error ?? "",
    );
    const retryUnits = await db.query(
      "select count(*)::integer as rows, coalesce(sum(request_units), 0)::integer as units from public.ai_usage_logs where student_id = $1 and counts_allowance",
      [EXPIRE],
    );
    const savedUsage = await db.query(
      "select logs.response_status from public.student_tutor_ai_runs runs join public.ai_usage_logs logs on logs.id = runs.usage_log_id where runs.id = $1",
      [expireRun],
    );
    const incurred = await asService(
      db,
      "select public.ai_usage_record_outcome($1, $2::public.ai_feature, $3::public.ai_response_status, 1) as value",
      [EXPIRE, "mock-feedback", "error"],
    );
    const plainAfterExpiry = await asService(
      db,
      "insert into public.ai_usage_logs (student_id, feature, request_units, response_status) values ($1, 'similar-question', 1, 'success')",
      [EXPIRE],
    );
    const countedAfterOutcome = await db.query(
      "select coalesce(sum(request_units), 0)::integer as units from public.ai_usage_logs where student_id = $1 and counts_allowance",
      [EXPIRE],
    );
    const outcomeRow = await db.query("select counts_allowance, response_status from public.ai_usage_logs where id = $1", [
      incurred.ok ? incurred.rows[0].value : null,
    ]);
    check(
      "completion retries do not add usage units",
      expireAgain.ok && expireThird.ok && expireThird.rows[0].value.idempotent === true && retryUnits.rows[0].rows === 3 && retryUnits.rows[0].units === 3,
      expireThird.error ?? "",
    );
    check(
      "a reserved operation can record its outcome after entitlement expires",
      savedUsage.rows[0]?.response_status === "success" && incurred.ok && outcomeRow.rows[0]?.counts_allowance === false && outcomeRow.rows[0]?.response_status === "error" && countedAfterOutcome.rows[0].units === 3 && !plainAfterExpiry.ok && String(plainAfterExpiry.error).includes("TUTOR_NOT_ENTITLED"),
      incurred.error ?? plainAfterExpiry.error ?? "",
    );
    await db.query("update public.profiles set is_active = false where id = $1", [EXPIRE]);
    const inactiveComplete = await asService(db, "select public.student_tutor_complete($1,$2,$3::jsonb) as value", [EXPIRE, expireRun, JSON.stringify(outcome("succeeded", expireHash, { citationIds: [lateSection] }))]);
    check("an identical completion still succeeds after the account is deactivated", inactiveComplete.ok && inactiveComplete.rows[0].value.idempotent === true, inactiveComplete.error ?? "");
    const outcomeAfterDeactivation = await asService(
      db,
      "select public.ai_usage_record_outcome($1, $2::public.ai_feature, $3::public.ai_response_status, 1) as value",
      [EXPIRE, "study-recommendation", "success"],
    );
    const countedAfterDeactivation = await db.query(
      "select coalesce(sum(request_units), 0)::integer as units from public.ai_usage_logs where student_id = $1 and counts_allowance",
      [EXPIRE],
    );
    check(
      "an incurred outcome can still be recorded after the account is deactivated",
      outcomeAfterDeactivation.ok && countedAfterDeactivation.rows[0].units === 3,
      outcomeAfterDeactivation.error ?? "",
    );

    const claimedOptOut = await db.query(
      `insert into public.ai_usage_logs (student_id, feature, request_units, response_status, counts_allowance)
       values ($1, 'similar-question', 1, 'success', false)
       returning counts_allowance`,
      [WRITERS],
    );
    const studyInsert = await db.query(
      `insert into public.ai_usage_logs (student_id, feature, request_units, response_status)
       values ($1, 'study-recommendation', 1, 'success')
       returning counts_allowance`,
      [WRITERS],
    );
    const writerCap = await asService(
      db,
      "insert into public.ai_usage_logs (student_id, feature, request_units, response_status) values ($1, 'mock-feedback', 1, 'success')",
      [WRITERS],
    );
    const writerOutcome = await asService(
      db,
      "select public.ai_usage_record_outcome($1, $2::public.ai_feature, $3::public.ai_response_status, 1) as value",
      [WRITERS, "mock-feedback", "rate_limited"],
    );
    const writerCounted = await db.query(
      "select coalesce(sum(request_units), 0)::integer as units from public.ai_usage_logs where student_id = $1 and counts_allowance",
      [WRITERS],
    );
    const writerOutcomeRow = await db.query("select counts_allowance from public.ai_usage_logs where id = $1", [
      writerOutcome.ok ? writerOutcome.rows[0].value : null,
    ]);
    const writerDenied = await asUser(db, WRITERS, "select public.ai_usage_record_outcome($1, $2::public.ai_feature, $3::public.ai_response_status, 1)", [
      WRITERS,
      "tutor",
      "success",
    ]);
    const markingRows = await db.query("select count(*)::integer as total from public.theory_ai_marking_runs");
    check(
      "existing AI usage writers remain compatible",
      claimedOptOut.rows[0].counts_allowance === true && studyInsert.rows[0].counts_allowance === true && !writerCap.ok && String(writerCap.error).includes("TUTOR_AI_LIMIT") && writerOutcome.ok && writerOutcomeRow.rows[0].counts_allowance === false && writerCounted.rows[0].units === 2 && !writerDenied.ok && writerDenied.code === "42501" && markingRows.rows[0].total === 0,
      writerCap.error ?? writerOutcome.error ?? writerDenied.error ?? "",
    );

    await db.query(
      `insert into public.ai_usage_logs (student_id, feature, request_units, response_status)
       values ($1, 'mock-feedback', 1, 'success')`,
      [SHARED],
    );
    const sharedLeft = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_067" });
    const sharedRight = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_067" });
    await sharedLeft.connect();
    await sharedRight.connect();
    const [sharedA, sharedB] = await Promise.all([
      asService(sharedLeft, BEGIN, beginArgs(SHARED, "67000000-0000-4000-8000-000000000231", "shared one")),
      asService(sharedRight, BEGIN, beginArgs(SHARED, "67000000-0000-4000-8000-000000000232", "shared two")),
    ]);
    await sharedLeft.end();
    await sharedRight.end();
    const sharedErrors = [sharedA, sharedB].filter((item) => !item.ok).map((item) => item.error ?? "");
    const sharedUnits = await db.query("select coalesce(sum(request_units), 0)::integer as units from public.ai_usage_logs where student_id = $1", [SHARED]);
    const sharedRuns = await db.query("select count(*)::integer as total from public.student_tutor_ai_runs where student_id = $1", [SHARED]);
    check(
      "the last shared allowance slot accepts one tutor operation beside other AI usage",
      [sharedA, sharedB].filter((item) => item.ok).length === 1 && sharedErrors.some((error) => error.includes("TUTOR_AI_LIMIT")) && sharedUnits.rows[0].units === 2 && sharedRuns.rows[0].total === 1,
      sharedErrors.join(" | "),
    );

    const mixLeft = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_067" });
    const mixRight = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_067" });
    await mixLeft.connect();
    await mixRight.connect();
    const [mixTutor, mixFeedback] = await Promise.all([
      asService(mixLeft, BEGIN, beginArgs(MIX, "67000000-0000-4000-8000-000000000241", "mix tutor")),
      asService(
        mixRight,
        "insert into public.ai_usage_logs (student_id, feature, request_units, response_status) values ($1, 'mock-feedback', 1, 'success')",
        [MIX],
      ),
    ]);
    await mixLeft.end();
    await mixRight.end();
    const mixErrors = [mixTutor, mixFeedback].filter((item) => !item.ok).map((item) => item.error ?? "");
    const mixUnits = await db.query(
      "select coalesce(sum(request_units), 0)::integer as units from public.ai_usage_logs where student_id = $1 and counts_allowance",
      [MIX],
    );
    check(
      "concurrent different AI features cannot exceed the shared allowance",
      [mixTutor, mixFeedback].filter((item) => item.ok).length === 1 && mixErrors.some((error) => error.includes("TUTOR_AI_LIMIT")) && mixUnits.rows[0].units === 1,
      mixErrors.join(" | "),
    );

    const holder = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_067" });
    await holder.connect();
    await holder.query("select pg_catalog.pg_advisory_lock(pg_catalog.hashtextextended('student-ai:' || $1::text, 0))", [BUSY]);
    await db.query("set statement_timeout = '8s'");
    const busyStarted = Date.now();
    let busyInsert;
    try {
      busyInsert = await asService(
        db,
        "insert into public.ai_usage_logs (student_id, feature, request_units, response_status) values ($1, 'similar-question', 1, 'error')",
        [BUSY],
      );
    } finally {
      await holder.query("select pg_catalog.pg_advisory_unlock(pg_catalog.hashtextextended('student-ai:' || $1::text, 0))", [BUSY]).catch(() => undefined);
      await holder.end().catch(() => undefined);
      await db.query("set statement_timeout = 0").catch(() => undefined);
    }
    const busyElapsed = Date.now() - busyStarted;
    const busyRetry = await db.query(
      "insert into public.ai_usage_logs (student_id, feature, request_units, response_status) values ($1, 'similar-question', 1, 'error') returning counts_allowance",
      [BUSY],
    );
    const busyUnits = await db.query(
      "select coalesce(sum(request_units), 0)::integer as units from public.ai_usage_logs where student_id = $1 and counts_allowance",
      [BUSY],
    );
    check(
      "a held allowance lock returns a recoverable busy result within the configured bound",
      busyInsert && !busyInsert.ok && String(busyInsert.error).includes("TUTOR_BUSY") && busyElapsed >= 1500 && busyElapsed < 7000 && busyRetry.rows[0].counts_allowance === true && busyUnits.rows[0].units === 1,
      `${busyElapsed}ms ${busyInsert?.error ?? ""}`,
    );

    const left = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_067" });
    const right = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_067" });
    await left.connect();
    await right.connect();
    const [raceA, raceB] = await Promise.all([
      asService(left, BEGIN, beginArgs(RACE, "67000000-0000-4000-8000-000000000211", "race one")),
      asService(right, BEGIN, beginArgs(RACE, "67000000-0000-4000-8000-000000000212", "race two")),
    ]);
    await left.end();
    await right.end();
    const raceErrors = [raceA, raceB].filter((item) => !item.ok).map((item) => item.error ?? "");
    const raceRuns = await db.query("select count(*)::integer as total from public.student_tutor_ai_runs where student_id = $1", [RACE]);
    check(
      "concurrent reservations keep a one-question allowance",
      [raceA, raceB].filter((item) => item.ok).length === 1 && raceErrors.some((error) => error.includes("TUTOR_AI_LIMIT")),
      raceErrors.join(" | "),
    );
    check("the race created one operation", raceRuns.rows[0].total === 1);
  } finally {
    await db.end().catch(() => {});
    if (!stopped) {
      stopped = true;
      await postgres.stop();
    }
  }
  const failed = results.filter((item) => !item).length;
  console.log(`${results.length - failed}/${results.length} passed`);
  if (failed) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
