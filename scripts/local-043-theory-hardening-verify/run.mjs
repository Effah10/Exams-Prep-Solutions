/**
 * Isolated proof for theory import hardening (migration after 042).
 * Replays local migrations on disposable Postgres. Synthetic rows only.
 *
 *   node scripts/local-043-theory-hardening-verify/run.mjs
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
const port = 55464;
const pg = createRequire(path.join(deps, "package.json"))("pg");

const EDITOR = "43000000-0000-4000-8000-000000000001";
const OTHER = "43000000-0000-4000-8000-000000000002";
const VIEWER = "43000000-0000-4000-8000-000000000003";
const SUBJECT = "44444444-4444-4444-8444-444444444444";
const OBJECTIVE_PAPER = "43000000-0000-4000-8000-000000000010";
const THEORY_PAPER = "43000000-0000-4000-8000-000000000011";
const INCOMPLETE = "43000000-0000-4000-8000-000000000012";
const BATCH = "43000000-0000-4000-8000-000000000020";
const OBJECTIVE_BATCH = "43000000-0000-4000-8000-000000000021";

const results = [];
function check(name, condition, detail = "") {
  results.push(Boolean(condition));
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${!condition && detail ? ` — ${detail}` : ""}`);
}

function tree(prompt, suggestion) {
  return {
    prompt,
    sourceLabel: "1",
    parts: [],
    suggestion: { blocks: [{ text: suggestion }] },
  };
}

async function as(db, userId, sql, params = []) {
  await db.query("begin");
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    await db.query("select set_config('request.jwt.claim.role', 'authenticated', true)");
    await db.query("set local role authenticated");
    const out = await db.query(sql, params);
    await db.query("commit");
    return { ok: true, rows: out.rows };
  } catch (error) {
    await db.query("rollback");
    return { ok: false, code: error.code, error: error.message };
  }
}

async function itemVersion(db, id) {
  const row = await db.query(`select updated_at::text as updated_at from public.import_batch_items where id = $1`, [id]);
  return row.rows[0].updated_at;
}

async function rpc(db, userId, fn, args, casts = []) {
  const placeholders = args.map((_, index) => `$${index + 1}${casts[index] ? `::${casts[index]}` : ""}`).join(", ");
  const out = await as(db, userId, `select public.${fn}(${placeholders}) as value`, args);
  return out.ok ? { ok: true, data: out.rows[0].value } : out;
}

async function replay(db) {
  const storageStub = path.join(root, "scripts", "local-013-grants-verify", "storage_stub.sql");
  await db.query(fs.readFileSync(path.join(root, "scripts", "local-011-verify", "auth_stub.sql"), "utf8"));
  await db.query(`
    alter table auth.users add column if not exists raw_app_meta_data jsonb not null default '{}'::jsonb;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  `);
  for (const file of fs.readdirSync(migrations).filter((name) => name.endsWith(".sql")).sort()) {
    if (file.includes("_013_")) await db.query(fs.readFileSync(storageStub, "utf8"));
    try {
      await db.query(fs.readFileSync(path.join(migrations, file), "utf8"));
    } catch (error) {
      throw new Error(`${file}: ${error.message}`);
    }
  }
}

async function main() {
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  const entry = path.join(deps, "node_modules", "embedded-postgres", "dist", "index.js");
  const mod = await import(pathToFileURL(entry).href);
  const EmbeddedPostgres = mod.default ?? mod;
  const postgres = new EmbeddedPostgres({ databaseDir: dataDir, user: "postgres", password: "postgres", port, persistent: false });
  await postgres.initialise();
  await postgres.start();
  const admin = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "postgres" });
  await admin.connect();
  await admin.query("create database eps_043 with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'");
  await admin.end();
  const db = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_043" });
  await db.connect();

  try {
    await replay(db);
    for (const [id, email] of [[EDITOR, "editor043@test"], [OTHER, "other043@test"], [VIEWER, "viewer043@test"]]) {
      await db.query("insert into auth.users (id, email) values ($1, $2)", [id, email]);
    }
    await db.query("update public.profiles set role = 'admin' where id = any($1::uuid[])", [[EDITOR, OTHER, VIEWER]]);
    await db.query("begin");
    await db.query("select set_config('request.jwt.claim.sub', '', true)");
    await db.query("select set_config('request.jwt.claim.role', 'service_role', true)");
    await db.query("set local role service_role");
    await db.query("select public.admin_bootstrap_membership($1, 'super_admin')", [EDITOR]);
    await db.query("select public.admin_bootstrap_membership($1, 'super_admin')", [OTHER]);
    await db.query("commit");
    await db.query(
      `insert into public.admin_teams (id, name, created_by) values ('43000000-0000-4000-8000-000000000040', 'Reviewers', $1)`,
      [EDITOR],
    );
    await db.query(
      `insert into public.admin_memberships (user_id, level, team_id, permissions, created_by)
       values ($1, 'client_admin', '43000000-0000-4000-8000-000000000040', '{content.view}', $2)`,
      [VIEWER, EDITOR],
    );
    await db.query(
      `insert into public.exam_papers (
         id, subject_id, title, exam_body, examination, year, paper_number, paper_type, country_code, status, created_by, updated_by
       ) values
       ($1, $4, 'Objective paper', 'WAEC', 'WASSCE', 2025, '1', 'objective', 'GH', 'draft', $5, $5),
       ($2, $4, 'Theory paper', 'WAEC', 'WASSCE', 2025, '2', 'theory', 'GH', 'draft', $5, $5),
       ($3, $4, 'Incomplete theory', null, null, 2024, '1', 'theory', null, 'draft', $5, $5)`,
      [OBJECTIVE_PAPER, THEORY_PAPER, INCOMPLETE, SUBJECT, EDITOR],
    );

    const duplicate = await db.query(
      `insert into public.exam_papers (
         subject_id, title, year, paper_number, paper_type, status, created_by, updated_by
       ) values ($1, 'Duplicate incomplete', 2024, '1', 'theory', 'draft', $2, $2)`,
      [SUBJECT, EDITOR],
    ).then(() => ({ ok: true })).catch((error) => ({ ok: false, error: error.message }));
    check("a second incomplete paper with the same identity is refused", !duplicate.ok && duplicate.error.includes("PAPER_IDENTITY_DUPLICATE"), duplicate.error);
    const renamed = await db.query(`update public.exam_papers set title = 'Incomplete theory draft' where id = $1`, [INCOMPLETE]);
    check("editing an existing paper title still works", renamed.rowCount === 1);
    const otherType = await db.query(
      `insert into public.exam_papers (
         subject_id, title, year, paper_number, paper_type, status, created_by, updated_by
       ) values ($1, 'Incomplete objective', 2024, '1', 'objective', 'draft', $2, $2) returning id`,
      [SUBJECT, EDITOR],
    ).then((result) => ({ ok: true, id: result.rows[0].id })).catch((error) => ({ ok: false, error: error.message }));
    check("objective and theory papers may share a number when the exam body is unknown", otherType.ok, otherType.error);

    await db.query(
      `insert into public.import_batches (id, created_by, status, source_filename, source_bytes, source_sha256, exam_paper_id)
       values ($1, $2, 'in_review', 'mixed.docx', 100, $3, $4)`,
      [BATCH, EDITOR, "c".repeat(64), THEORY_PAPER],
    );
    const sections = [
      { ordinal: 1, kind: "objective", sourceLabel: "OBJECTIVE", detected: { durationMinutes: null, marks: null, selectionRule: null } },
      { ordinal: 2, kind: "theory", sourceLabel: "THEORY", detected: { durationMinutes: null, marks: null, selectionRule: null } },
    ];
    const flagged = tree("Discuss one individual contribution.", "A nation contributed.");
    const staged = await rpc(
      db,
      EDITOR,
      "admin_stage_theory_import",
      [BATCH, JSON.stringify(sections), JSON.stringify([{
        sequence: 2,
        sourceNumber: 1,
        sectionOrdinal: 2,
        extracted: flagged,
        warnings: [{ code: "prompt_answer_scope_mismatch", severity: "warning", message: "Individual prompt, nation answer heading." }],
      }])],
      ["uuid", "jsonb", "jsonb"],
    );
    const theoryId = staged.ok ? staged.data.items[0].id : null;
    const theorySection = staged.ok ? staged.data.sections.find((section) => section.kind === "theory").id : null;
    const objectiveSection = staged.ok ? staged.data.sections.find((section) => section.kind === "objective").id : null;
    check("mixed batch stages both sections", staged.ok && theoryId && objectiveSection, staged.error);

    const earlyRecord = await rpc(db, EDITOR, "admin_record_theory_scope_correction", [theoryId, await itemVersion(db, theoryId)], ["uuid", "timestamptz"]);
    const stillOpen = await db.query(`select resolved_warnings, extracted ->> 'prompt' as prompt from public.import_batch_items where id = $1`, [theoryId]);
    check(
      "the scope warning cannot be dismissed before the working copy changes",
      !earlyRecord.ok && earlyRecord.error.includes("THEORY_SCOPE_UNCHANGED") && JSON.stringify(stillOpen.rows[0].resolved_warnings) === "[]" && stillOpen.rows[0].prompt.startsWith("Discuss one individual"),
      earlyRecord.error,
    );

    const stillConflicting = tree("Discuss one individual effort.", "A nation contributed.");
    const conflictEdit = await rpc(
      db,
      EDITOR,
      "admin_correct_theory_import_item",
      [theoryId, await itemVersion(db, theoryId), JSON.stringify(stillConflicting)],
      ["uuid", "timestamptz", "jsonb"],
    );
    const stillPresent = conflictEdit.ok
      ? await rpc(db, EDITOR, "admin_record_theory_scope_correction", [theoryId, await itemVersion(db, theoryId)], ["uuid", "timestamptz"])
      : conflictEdit;
    check("a wording change that keeps the conflict does not resolve it", !stillPresent.ok && stillPresent.error.includes("THEORY_SCOPE_STILL_PRESENT"), stillPresent.error);

    const corrected = tree("Discuss one contribution.", "A nation contributed.");
    const savedCorrection = await rpc(
      db,
      EDITOR,
      "admin_correct_theory_import_item",
      [theoryId, await itemVersion(db, theoryId), JSON.stringify(corrected)],
      ["uuid", "timestamptz", "jsonb"],
    );
    const recorded = savedCorrection.ok
      ? await rpc(db, EDITOR, "admin_record_theory_scope_correction", [theoryId, await itemVersion(db, theoryId)], ["uuid", "timestamptz"])
      : savedCorrection;
    const afterRecord = await db.query(
      `select extracted ->> 'prompt' as extracted, working ->> 'prompt' as working, resolved_warnings,
              questions.model_answer
       from public.import_batch_items item
       left join public.questions on false
       where item.id = $1`,
      [theoryId],
    );
    check(
      "an explicit correction resolves the scope conflict and keeps the extraction",
      recorded.ok
        && afterRecord.rows[0].extracted.startsWith("Discuss one individual")
        && afterRecord.rows[0].working === "Discuss one contribution."
        && JSON.stringify(afterRecord.rows[0].resolved_warnings) === '["prompt_answer_scope_mismatch"]',
      recorded.error,
    );

    const linked = await rpc(db, EDITOR, "admin_link_import_section_paper", [theorySection, THEORY_PAPER], ["uuid", "uuid"]);
    const approved = linked.ok
      ? await rpc(db, EDITOR, "admin_approve_theory_import_item", [theoryId, await itemVersion(db, theoryId)], ["uuid", "timestamptz"])
      : linked;
    const saved = approved.ok
      ? await rpc(db, EDITOR, "admin_commit_theory_import_item", [theoryId, await itemVersion(db, theoryId)], ["uuid", "timestamptz"])
      : approved;
    const savedAgain = saved.ok
      ? await rpc(db, EDITOR, "admin_commit_theory_import_item", [theoryId, await itemVersion(db, theoryId)], ["uuid", "timestamptz"])
      : saved;
    const bank = saved.ok
      ? await db.query(`select model_answer, question_text from public.questions where id = $1`, [saved.data])
      : { rows: [] };
    check(
      "repeated save keeps one question and does not store the suggestion as the model answer",
      saved.ok && savedAgain.ok && saved.data === savedAgain.data && bank.rows[0].model_answer === null && bank.rows[0].question_text === "Discuss one contribution.",
      saved.error || savedAgain.error,
    );

    const reopened = tree("Discuss one individual contribution.", "A nation contributed.");
    const reconflict = await rpc(
      db,
      EDITOR,
      "admin_correct_theory_import_item",
      [theoryId, await itemVersion(db, theoryId), JSON.stringify(reopened)],
      ["uuid", "timestamptz", "jsonb"],
    );
    const blockedAgain = reconflict.ok
      ? await rpc(db, EDITOR, "admin_commit_theory_import_item", [theoryId, await itemVersion(db, theoryId)], ["uuid", "timestamptz"])
      : reconflict;
    check("putting the conflict back blocks save again", !blockedAgain.ok && blockedAgain.error.includes("THEORY_SCOPE_UNRESOLVED"), blockedAgain.error);

    const viewerReset = await rpc(db, VIEWER, "admin_reset_theory_import_item", [theoryId, await itemVersion(db, theoryId)], ["uuid", "timestamptz"]);
    const otherRemove = await rpc(db, OTHER, "admin_remove_theory_import_item", [theoryId, false], ["uuid", "boolean"]);
    check("reset and removal stay with the batch owner who can edit content", !viewerReset.ok && viewerReset.error.includes("ADMIN_PERMISSION_DENIED") && !otherRemove.ok && otherRemove.error.includes("ADMIN_PERMISSION_DENIED"), viewerReset.error || otherRemove.error);

    const savedReset = await rpc(db, EDITOR, "admin_reset_theory_import_item", [theoryId, await itemVersion(db, theoryId)], ["uuid", "timestamptz"]);
    const questionStill = await db.query(`select count(*)::int as n from public.questions where id = $1`, [saved.data]);
    check("reset refuses a saved theory item and leaves the bank question", !savedReset.ok && savedReset.error.includes("THEORY_RESET_SAVED") && questionStill.rows[0].n === 1, savedReset.error);

    const legacyRemove = await rpc(db, EDITOR, "admin_remove_import_item", [theoryId, true], ["uuid", "boolean"]);
    check("the objective remove path still cannot delete a theory row", !legacyRemove.ok && legacyRemove.error.includes("THEORY_IMPORT_RPC_REQUIRED"), legacyRemove.error);
    const kept = await rpc(db, EDITOR, "admin_remove_theory_import_item", [theoryId, false], ["uuid", "boolean"]);
    const keptQuestion = await db.query(`select count(*)::int as n from public.questions where id = $1`, [saved.data]);
    const stagingGone = await db.query(`select count(*)::int as n from public.import_batch_items where id = $1`, [theoryId]);
    check("removing a saved theory item without the draft option keeps the bank question", kept.ok && kept.data.deletedDraft === false && keptQuestion.rows[0].n === 1 && stagingGone.rows[0].n === 0, kept.error);

    const unsavedTree = tree("State one benefit.", "Training builds a skill.");
    const unsavedStaged = await rpc(
      db,
      EDITOR,
      "admin_stage_theory_import",
      [BATCH, JSON.stringify(sections), JSON.stringify([{ sequence: 3, sourceNumber: 2, sectionOrdinal: 2, extracted: unsavedTree, warnings: [] }])],
      ["uuid", "jsonb", "jsonb"],
    );
    const unsavedId = unsavedStaged.ok ? unsavedStaged.data.items.find((item) => item.sequence === 3).id : null;
    const edited = await rpc(
      db,
      EDITOR,
      "admin_correct_theory_import_item",
      [unsavedId, await itemVersion(db, unsavedId), JSON.stringify(tree("State one edited benefit.", "Training builds a skill."))],
      ["uuid", "timestamptz", "jsonb"],
    );
    const reset = edited.ok
      ? await rpc(db, EDITOR, "admin_reset_theory_import_item", [unsavedId, await itemVersion(db, unsavedId)], ["uuid", "timestamptz"])
      : edited;
    const restored = await db.query(`select working ->> 'prompt' as working, extracted ->> 'prompt' as extracted from public.import_batch_items where id = $1`, [unsavedId]);
    check(
      "reset puts an unsaved theory item back to the extracted prompt",
      reset.ok && restored.rows[0].working === "State one benefit." && restored.rows[0].extracted === "State one benefit.",
      reset.error,
    );
    const removedUnsaved = await rpc(db, EDITOR, "admin_remove_theory_import_item", [unsavedId, false], ["uuid", "boolean"]);
    const unsavedLeft = await db.query(`select count(*)::int as n from public.import_batch_items where id = $1`, [unsavedId]);
    check("an abandoned unsaved theory item can be removed", removedUnsaved.ok && unsavedLeft.rows[0].n === 0, removedUnsaved.error);

    const objectivePayload = {
      questionText: "Which practice promotes unity?",
      options: [
        { label: "A", text: "Conflict" },
        { label: "B", text: "Tolerance" },
      ],
      correctOptionLabel: "B",
      explanation: "Tolerance.",
      sourceLabel: "4.",
    };
    await db.query("begin");
    await db.query("select set_config('eps.import_item_internal', '1', true)");
    await db.query(
      `insert into public.import_batch_items (
         batch_id, sequence, source_number, extracted, working, answer_confirmed, review_state, warnings
       ) values ($1, 1, 4, $2::jsonb, $2::jsonb, true, 'pending', '[]'::jsonb)`,
      [BATCH, JSON.stringify(objectivePayload)],
    );
    await db.query("commit");
    const attached = await rpc(db, EDITOR, "admin_attach_objective_import_section", [BATCH, 1, [1]], ["uuid", "integer", "integer[]"]);
    const attachedRow = await db.query(
      `select item_kind, section_id::text as section_id from public.import_batch_items where batch_id = $1 and sequence = 1`,
      [BATCH],
    );
    const objectiveLinked = await rpc(db, EDITOR, "admin_link_import_section_paper", [objectiveSection, OBJECTIVE_PAPER], ["uuid", "uuid"]);
    const objectiveItem = await db.query(`select id from public.import_batch_items where batch_id = $1 and sequence = 1`, [BATCH]);
    const objectiveSaved = objectiveLinked.ok
      ? await rpc(
        db,
        EDITOR,
        "admin_save_import_item",
        [objectiveItem.rows[0].id, await itemVersion(db, objectiveItem.rows[0].id), JSON.stringify(objectivePayload), true, null, null, null],
        ["uuid", "timestamptz", "jsonb", "boolean", "text[]", "text", "uuid"],
      )
      : objectiveLinked;
    const membership = objectiveSaved.ok
      ? await db.query(
        `select paper_id::text as paper_id from public.exam_paper_questions where question_id = $1`,
        [objectiveSaved.data.savedQuestionId],
      )
      : { rows: [] };
    check(
      "a mixed objective item is saved on its section paper, not the batch theory paper",
      attached.ok
        && attachedRow.rows[0].item_kind === "objective"
        && attachedRow.rows[0].section_id === objectiveSection
        && objectiveSaved.ok
        && membership.rows.length === 1
        && membership.rows[0].paper_id === OBJECTIVE_PAPER,
      attached.error || objectiveSaved.error,
    );

    await db.query(
      `insert into public.import_batches (id, created_by, status, source_filename, source_bytes, source_sha256, exam_paper_id)
       values ($1, $2, 'in_review', 'objective-only.docx', 80, $3, $4)`,
      [OBJECTIVE_BATCH, EDITOR, "d".repeat(64), OBJECTIVE_PAPER],
    );
    await db.query("begin");
    await db.query("select set_config('eps.import_item_internal', '1', true)");
    await db.query(
      `insert into public.import_batch_items (
         id, batch_id, sequence, source_number, extracted, working, answer_confirmed, review_state, warnings
       ) values ('43000000-0000-4000-8000-000000000030', $1, 1, 8, $2::jsonb, $2::jsonb, true, 'pending', '[]'::jsonb)`,
      [OBJECTIVE_BATCH, JSON.stringify({ ...objectivePayload, questionText: "Which duty supports the community?" })],
    );
    await db.query("commit");
    const objectiveOnly = await rpc(
      db,
      EDITOR,
      "admin_save_import_item",
      ["43000000-0000-4000-8000-000000000030", await itemVersion(db, "43000000-0000-4000-8000-000000000030"), JSON.stringify({ ...objectivePayload, questionText: "Which duty supports the community?" }), true, null, null, null],
      ["uuid", "timestamptz", "jsonb", "boolean", "text[]", "text", "uuid"],
    );
    const objectiveOnlyPaper = objectiveOnly.ok
      ? await db.query(`select paper_id::text as paper_id from public.exam_paper_questions where question_id = $1`, [objectiveOnly.data.savedQuestionId])
      : { rows: [] };
    check(
      "an objective-only item with no section still saves to the batch paper",
      objectiveOnly.ok && objectiveOnlyPaper.rows[0]?.paper_id === OBJECTIVE_PAPER,
      objectiveOnly.error,
    );
  } finally {
    await db.end();
    await postgres.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }

  const failed = results.filter((passed) => !passed).length;
  console.log(`${results.length - failed}/${results.length} passed`);
  if (failed) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
