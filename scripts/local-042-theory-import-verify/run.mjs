/**
 * Isolated proof for migration 042 (theory import storage).
 * Replays the local migrations on disposable Postgres and uses synthetic rows only.
 * It does not read client documents, connect to Supabase, or change a live database.
 *
 *   node scripts/local-042-theory-import-verify/run.mjs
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
const port = 55462;
const pg = createRequire(path.join(deps, "package.json"))("pg");

const EDITOR = "42000000-0000-4000-8000-000000000001";
const OTHER = "42000000-0000-4000-8000-000000000002";
const VIEWER = "42000000-0000-4000-8000-000000000003";
const STUDENT = "42000000-0000-4000-8000-000000000004";
const SUBJECT = "44444444-4444-4444-8444-444444444444";
const OBJECTIVE_PAPER = "42000000-0000-4000-8000-000000000010";
const THEORY_PAPER = "42000000-0000-4000-8000-000000000011";
const THEORY_PAPER_2 = "42000000-0000-4000-8000-000000000012";
const ENGLISH_THEORY_PAPER = "42000000-0000-4000-8000-000000000013";
const BATCH = "42000000-0000-4000-8000-000000000020";
const OBJECTIVE_BATCH = "42000000-0000-4000-8000-000000000021";
const RESET_BATCH = "42000000-0000-4000-8000-000000000022";
const THEORY_RESET_BATCH = "42000000-0000-4000-8000-000000000023";
const OBJECTIVE_ITEM = "42000000-0000-4000-8000-000000000030";
const OBJECTIVE_CORRECT = "42000000-0000-4000-8000-000000000031";
const OBJECTIVE_REMOVE = "42000000-0000-4000-8000-000000000032";
const OBJECTIVE_UNSAVED = "42000000-0000-4000-8000-000000000033";
const RESET_ITEM = "42000000-0000-4000-8000-000000000034";
const ENGLISH = "11111111-1111-4111-8111-111111111111";

const results = [];
function check(name, condition, detail = "") {
  results.push(Boolean(condition));
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${!condition && detail ? ` — ${detail}` : ""}`);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function chain(levels) {
  let parts = [];
  for (let level = levels; level >= 1; level -= 1) {
    parts = [{
      stableKey: Array.from({ length: level }, () => "a").join("/"),
      label: "a",
      prompt: `Level ${level}`,
      order: 1,
      marks: null,
      parts,
    }];
  }
  return parts;
}

function tree(prompt, suggestionText) {
  return {
    prompt,
    sourceLabel: "2",
    parts: [
      {
        stableKey: "a",
        label: "a",
        prompt: "State two reasons.",
        order: 1,
        marks: null,
        parts: [
          {
            stableKey: "a/i",
            label: "i",
            prompt: "First reason.",
            order: 1,
            marks: null,
            parts: [],
            suggestion: { blocks: [{ kind: "paragraph", text: suggestionText }] },
          },
          {
            stableKey: "a/ii",
            label: "ii",
            prompt: "Second reason.",
            order: 2,
            marks: null,
            parts: [],
          },
        ],
      },
    ],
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
  const postgres = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: "postgres",
    password: "postgres",
    port,
    persistent: false,
  });
  await postgres.initialise();
  await postgres.start();
  const admin = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "postgres" });
  await admin.connect();
  await admin.query("create database eps_042 with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'");
  await admin.end();
  const db = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_042" });
  await db.connect();

  try {
    await replay(db);
    for (const [id, email] of [
      [EDITOR, "editor042@test"],
      [OTHER, "other042@test"],
      [VIEWER, "viewer042@test"],
      [STUDENT, "student042@test"],
    ]) {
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
      `insert into public.admin_teams (id, name, created_by)
       values ('42000000-0000-4000-8000-000000000040', 'Reviewers', $1)`,
      [EDITOR],
    );
    await db.query(
      `insert into public.admin_memberships (user_id, level, team_id, permissions, created_by)
       values ($1, 'client_admin', '42000000-0000-4000-8000-000000000040', '{content.view}', $2)`,
      [VIEWER, EDITOR],
    );
    await db.query(
      `insert into public.exam_papers (
         id, subject_id, title, exam_body, examination, year, paper_number, paper_type, country_code, status, created_by, updated_by
       ) values
       ($1, $3, 'Social Studies objective', 'WAEC', 'WASSCE', 2025, '1', 'objective', 'GH', 'draft', $4, $4),
       ($2, $3, 'Social Studies theory', 'WAEC', 'WASSCE', 2025, '2', 'theory', 'GH', 'draft', $4, $4),
       ($5, $3, 'Social Studies theory 2', 'WAEC', 'WASSCE', 2025, '3', 'theory', 'GH', 'draft', $4, $4),
       ($6, $7, 'English theory', 'WAEC', 'WASSCE', 2025, '1', 'theory', 'GH', 'draft', $4, $4)`,
      [OBJECTIVE_PAPER, THEORY_PAPER, SUBJECT, EDITOR, THEORY_PAPER_2, ENGLISH_THEORY_PAPER, ENGLISH],
    );
    await db.query(
      `insert into public.import_batches (id, created_by, status, source_filename, source_bytes, source_sha256, exam_paper_id)
       values ($1, $2, 'in_review', 'synthetic-theory.docx', 1200, $3, $4)`,
      [BATCH, EDITOR, "a".repeat(64), OBJECTIVE_PAPER],
    );

    const clean = tree("Discuss the role of a chief.", "A chief settles disputes.");
    const flagged = tree("Discuss one individual contribution.", "A nation contributed.");
    const cleanExtracted = clone(clean);
    cleanExtracted.suggestion = {
      blocks: [{ kind: "paragraph", text: "Root suggested answer." }],
      approved: true,
    };
    cleanExtracted.approvals = { "a/i": true, root: { by: OTHER, at: "2000-01-01T00:00:00Z", revision: "forged" } };
    cleanExtracted.rubric = [{ partKey: "a/i", pointText: "Forged point", marks: 9 }];
    cleanExtracted.rubricApproval = { by: OTHER, at: "2000-01-01T00:00:00Z", revision: "forged" };
    cleanExtracted.parts[0].parts[0].suggestion.approved = true;
    const cleanWorking = clone(clean);
    cleanWorking.suggestion = { blocks: [{ kind: "paragraph", text: "Edited root answer." }] };
    const sections = [
      { ordinal: 1, kind: "objective", sourceLabel: "OBJECTIVE", detected: { durationMinutes: null, marks: null, selectionRule: null } },
      { ordinal: 2, kind: "theory", sourceLabel: "THEORY", sourceTitle: "Theory", detected: { durationMinutes: null, marks: null, selectionRule: null } },
    ];
    const items = [
      { sequence: 1, sourceNumber: 1, sectionOrdinal: 2, extracted: { ...flagged, sourceLabel: "1" }, warnings: [{ code: "prompt_answer_scope_mismatch", severity: "warning", message: "Individual prompt, nation answer heading." }] },
      { sequence: 2, sourceNumber: 2, sectionOrdinal: 2, extracted: cleanExtracted, working: cleanWorking, warnings: [] },
    ];
    items[0].extracted.parts[0].suggestion = undefined;

    const staged = await rpc(db, EDITOR, "admin_stage_theory_import", [BATCH, JSON.stringify(sections), JSON.stringify(items)], ["uuid", "jsonb", "jsonb"]);
    check("stage accepts ordered sections", staged.ok && staged.data.sections.length === 2, staged.error);
    const stagedAgain = await rpc(db, EDITOR, "admin_stage_theory_import", [BATCH, JSON.stringify(sections), JSON.stringify(items)], ["uuid", "jsonb", "jsonb"]);
    check("repeated stage does not duplicate", stagedAgain.ok && stagedAgain.data.replayed === true && stagedAgain.data.items[1].id === staged.data.items[1].id, stagedAgain.error);
    const stagedRow = await db.query(
      `select
         extracted ? 'approvals' as extracted_approvals,
         extracted ? 'rubric' as extracted_rubric,
         extracted #>> '{suggestion,approved}' as extracted_approved,
         extracted #>> '{suggestion,blocks,0,text}' as extracted_root,
         working #>> '{parts,0,parts,0,suggestion,approved}' as part_approved,
         working -> 'approvals' as approvals,
         working -> 'rubric' as rubric,
         working ? 'rubricApproval' as rubric_approval,
         working #>> '{suggestion,blocks,0,text}' as working_root
       from public.import_batch_items
       where id = $1`,
      [staged.data.items[1].id],
    );
    check(
      "staging ignores forged approvals and rubric",
      stagedRow.rows[0].extracted_approvals === false
        && stagedRow.rows[0].extracted_rubric === false
        && stagedRow.rows[0].extracted_approved === null
        && stagedRow.rows[0].part_approved === null
        && JSON.stringify(stagedRow.rows[0].approvals) === "{}"
        && JSON.stringify(stagedRow.rows[0].rubric) === "[]"
        && stagedRow.rows[0].rubric_approval === false
        && stagedRow.rows[0].extracted_root === "Root suggested answer."
        && stagedRow.rows[0].working_root === "Edited root answer.",
    );

    const sectionRows = await db.query(
      `select kind, ordinal, detected, exam_paper_id from public.import_batch_sections where batch_id = $1 order by ordinal`,
      [BATCH],
    );
    check(
      "section source order is objective then theory",
      sectionRows.rows.map((row) => row.kind).join(",") === "objective,theory",
    );
    check(
      "detected duration, marks and selection rule stay unknown",
      sectionRows.rows.every((row) => row.detected.durationMinutes === null && row.detected.marks === null && row.detected.selectionRule === null),
    );

    const viewer = await rpc(db, VIEWER, "admin_stage_theory_import", [BATCH, JSON.stringify(sections), "[]"], ["uuid", "jsonb", "jsonb"]);
    check("viewer without edit permission is denied", !viewer.ok && viewer.code === "42501", viewer.error);
    const theorySection = staged.data.sections.find((row) => row.kind === "theory").id;
    const otherLink = await rpc(db, OTHER, "admin_link_import_section_paper", [theorySection, THEORY_PAPER], ["uuid", "uuid"]);
    check("another admin cannot link this batch", !otherLink.ok && otherLink.code === "42501", otherLink.error);
    const linked = await rpc(db, EDITOR, "admin_link_import_section_paper", [theorySection, THEORY_PAPER], ["uuid", "uuid"]);
    const objectiveSection = staged.data.sections.find((row) => row.kind === "objective").id;
    const objectiveLinked = await rpc(db, EDITOR, "admin_link_import_section_paper", [objectiveSection, OBJECTIVE_PAPER], ["uuid", "uuid"]);
    check("sections link to separate papers", linked.ok && objectiveLinked.ok, linked.error || objectiveLinked.error);

    const papers = await db.query(
      `select id, duration_minutes, question_selection_rule from public.exam_papers where id = any($1::uuid[])`,
      [[OBJECTIVE_PAPER, THEORY_PAPER]],
    );
    check(
      "linking a section does not fill paper duration or selection rule",
      papers.rows.every((row) => row.duration_minutes === null && row.question_selection_rule === null),
    );

    const flaggedId = staged.data.items[0].id;
    const cleanId = staged.data.items[1].id;
    const correctedTree = tree("Discuss the role of a chief in the community.", "A chief settles disputes.");
    correctedTree.suggestion = { blocks: [{ kind: "paragraph", text: "Edited root answer." }] };
    const corrected = await rpc(
      db,
      EDITOR,
      "admin_correct_theory_import_item",
      [cleanId, await itemVersion(db, cleanId), JSON.stringify(correctedTree)],
      ["uuid", "timestamptz", "jsonb"],
    );
    check("correction returns a new version", corrected.ok, corrected.error);
    const preserved = await db.query(`select extracted ->> 'prompt' as extracted, working ->> 'prompt' as working from public.import_batch_items where id = $1`, [cleanId]);
    check(
      "correction keeps the extracted prompt",
      preserved.rows[0].extracted === "Discuss the role of a chief." && preserved.rows[0].working.startsWith("Discuss the role of a chief in"),
    );
    let tamper = { ok: false, error: "" };
    try {
      await db.query("begin");
      await db.query("select set_config('eps.import_item_internal', '1', true)");
      await db.query(`update public.import_batch_items set extracted = extracted || '{"tampered":true}'::jsonb where id = $1`, [cleanId]);
      await db.query("commit");
      tamper = { ok: true };
    } catch (error) {
      await db.query("rollback");
      tamper = { ok: false, error: error.message };
    }
    check("extracted JSON cannot be overwritten", !tamper.ok && tamper.error.includes("IMPORT_EXTRACT_IMMUTABLE"), tamper.error);

    const blocked = await rpc(db, EDITOR, "admin_save_theory_import_item", [flaggedId, await itemVersion(db, flaggedId)], ["uuid", "timestamptz"]);
    check("unapproved theory item is not saved", !blocked.ok && blocked.error.includes("THEORY_ITEM_NOT_APPROVED"), blocked.error);
    const flaggedApproved = await rpc(db, EDITOR, "admin_approve_theory_import_item", [flaggedId, await itemVersion(db, flaggedId)], ["uuid", "timestamptz"]);
    check("approving the item does not clear the scope warning", flaggedApproved.ok, flaggedApproved.error);
    const scopeBlocked = await rpc(db, EDITOR, "admin_save_theory_import_item", [flaggedId, await itemVersion(db, flaggedId)], ["uuid", "timestamptz"]);
    check("individual/nation warning blocks save", !scopeBlocked.ok && scopeBlocked.error.includes("THEORY_SCOPE_UNRESOLVED"), scopeBlocked.error);
    const unresolved = await db.query(
      `select resolved_warnings, extracted #>> '{parts,0,parts,0,suggestion,blocks,0,text}' as suggestion
       from public.import_batch_items where id = $1`,
      [flaggedId],
    );
    check(
      "the scope discrepancy is not auto-resolved",
      unresolved.rows[0].suggestion === "A nation contributed." && JSON.stringify(unresolved.rows[0].resolved_warnings) === "[]",
    );

    const suggestionBeforeSave = await rpc(
      db,
      EDITOR,
      "admin_approve_theory_suggestion",
      [cleanId, await itemVersion(db, cleanId), "a/i"],
      ["uuid", "timestamptz", "text"],
    );
    check("suggestion can be approved before the first bank save", suggestionBeforeSave.ok, suggestionBeforeSave.error);
    const stampBefore = await db.query(
      `select working -> 'approvals' -> 'a/i' as entry from public.import_batch_items where id = $1`,
      [cleanId],
    );
    const siblingTree = clone(correctedTree);
    siblingTree.parts[0].parts[1].prompt = "Second reason, with the first left untouched.";
    siblingTree.approvals = { "a/i": true };
    siblingTree.rubric = [{ partKey: "a/i", pointText: "Forged after approval", marks: 4 }];
    const siblingCorrected = await rpc(
      db,
      EDITOR,
      "admin_correct_theory_import_item",
      [cleanId, await itemVersion(db, cleanId), JSON.stringify(siblingTree)],
      ["uuid", "timestamptz", "jsonb"],
    );
    const stampAfterSibling = await db.query(
      `select working -> 'approvals' -> 'a/i' as entry, working -> 'rubric' as rubric
       from public.import_batch_items where id = $1`,
      [cleanId],
    );
    check(
      "an unrelated prompt keeps the original approver and time",
      siblingCorrected.ok
        && stampAfterSibling.rows[0].entry.by === stampBefore.rows[0].entry.by
        && stampAfterSibling.rows[0].entry.at === stampBefore.rows[0].entry.at
        && stampAfterSibling.rows[0].entry.revision === stampBefore.rows[0].entry.revision
        && stampAfterSibling.rows[0].entry.by === EDITOR
        && JSON.stringify(stampAfterSibling.rows[0].rubric) === "[]",
      siblingCorrected.error,
    );
    const changedSuggestion = clone(siblingTree);
    delete changedSuggestion.approvals;
    delete changedSuggestion.rubric;
    changedSuggestion.parts[0].parts[0].suggestion = { blocks: [{ kind: "paragraph", text: "A chief also settles disputes." }] };
    const suggestionCleared = await rpc(
      db,
      EDITOR,
      "admin_correct_theory_import_item",
      [cleanId, await itemVersion(db, cleanId), JSON.stringify(changedSuggestion)],
      ["uuid", "timestamptz", "jsonb"],
    );
    const clearedRow = await db.query(
      `select working -> 'approvals' ? 'a/i' as still_approved from public.import_batch_items where id = $1`,
      [cleanId],
    );
    check(
      "changing the approved suggestion clears that approval before save",
      suggestionCleared.ok && clearedRow.rows[0].still_approved === false,
      suggestionCleared.error,
    );
    const suggestionAgain = await rpc(
      db,
      EDITOR,
      "admin_approve_theory_suggestion",
      [cleanId, await itemVersion(db, cleanId), "a/i"],
      ["uuid", "timestamptz", "text"],
    );
    check("the suggestion can be approved again for the edited text", suggestionAgain.ok, suggestionAgain.error);
    const stampSaved = await db.query(
      `select working -> 'approvals' -> 'a/i' ->> 'at' as at from public.import_batch_items where id = $1`,
      [cleanId],
    );

    const approved = await rpc(db, EDITOR, "admin_approve_theory_import_item", [cleanId, await itemVersion(db, cleanId)], ["uuid", "timestamptz"]);
    check("item approval is separate from suggestion approval", approved.ok, approved.error);
    const saved = await rpc(db, EDITOR, "admin_save_theory_import_item", [cleanId, await itemVersion(db, cleanId)], ["uuid", "timestamptz"]);
    check("approved theory item saves", saved.ok, saved.error);
    const questionId = saved.data;
    const parts = await db.query(
      `select child.stable_key, child.source_label, child.display_order, child.marks, parent.stable_key as parent_key
       from public.theory_question_parts child
       left join public.theory_question_parts parent on parent.id = child.parent_part_id
       where child.question_id = $1
       order by child.display_order, child.stable_key`,
      [questionId],
    );
    check(
      "nested parts keep source order and labels",
      parts.rows.map((row) => `${row.stable_key}:${row.source_label}:${row.parent_key ?? ""}`).join(",") === "a:a:,a/i:i:a,a/ii:ii:a",
    );
    check("part marks stay unknown", parts.rows.every((row) => row.marks === null));
    const before = await db.query(
      `select id, stable_key from public.theory_question_parts where question_id = $1 order by stable_key`,
      [questionId],
    );
    const suggestion = await db.query(
      `select
         s.approval_status,
         s.approved_by::text as approved_by,
         s.approved_at = (i.working #>> '{approvals,a/i,at}')::timestamptz as same_time,
         s.approved_at < i.updated_at as approved_before_save,
         s.extracted_content #>> '{blocks,0,text}' as extracted,
         s.working_content #>> '{blocks,0,text}' as working
       from public.theory_suggested_solutions s
       join public.import_batch_items i on i.saved_question_id = s.question_id
       where s.question_id = $1 and s.stable_key = 'a/i'`,
      [questionId],
    );
    const rootSuggestion = await db.query(
      `select approval_status, extracted_content #>> '{blocks,0,text}' as extracted, working_content #>> '{blocks,0,text}' as working
       from public.theory_suggested_solutions where question_id = $1 and stable_key = ''`,
      [questionId],
    );
    const model = await db.query(`select model_answer from public.questions where id = $1`, [questionId]);
    const rubricCount = await db.query(`select count(*)::int as n from public.theory_marking_points where question_id = $1`, [questionId]);
    check(
      "pre-save approval is copied and working text is not stored as the extraction",
      suggestion.rows[0]?.approval_status === "approved"
        && suggestion.rows[0].approved_by === EDITOR
        && suggestion.rows[0].same_time === true
        && suggestion.rows[0].approved_before_save === true
        && suggestion.rows[0].extracted === "A chief settles disputes."
        && suggestion.rows[0].working === "A chief also settles disputes."
        && rootSuggestion.rows[0]?.approval_status === "unapproved"
        && rootSuggestion.rows[0].extracted === "Root suggested answer."
        && rootSuggestion.rows[0].working === "Edited root answer."
        && model.rows[0].model_answer === null
        && rubricCount.rows[0].n === 0,
    );

    const suggestionApproved = await rpc(
      db,
      EDITOR,
      "admin_approve_theory_suggestion",
      [cleanId, await itemVersion(db, cleanId), "a/i"],
      ["uuid", "timestamptz", "text"],
    );
    check("suggestion approval is explicit", suggestionApproved.ok, suggestionApproved.error);
    const stampKept = await db.query(
      `select working -> 'approvals' -> 'a/i' ->> 'at' as at from public.import_batch_items where id = $1`,
      [cleanId],
    );
    check(
      "approving the same revision keeps the original time",
      stampKept.rows[0].at === stampSaved.rows[0].at,
    );
    const rootApproved = await rpc(
      db,
      EDITOR,
      "admin_approve_theory_suggestion",
      [cleanId, await itemVersion(db, cleanId), "root"],
      ["uuid", "timestamptz", "text"],
    );
    const rootPromptChanged = clone(changedSuggestion);
    rootPromptChanged.prompt = "Discuss the role of a chief in the community today.";
    const rootCleared = await rpc(
      db,
      EDITOR,
      "admin_correct_theory_import_item",
      [cleanId, await itemVersion(db, cleanId), JSON.stringify(rootPromptChanged)],
      ["uuid", "timestamptz", "jsonb"],
    );
    const rootState = await db.query(
      `select working -> 'approvals' ? 'root' as root_approved, working -> 'approvals' ? 'a/i' as part_approved
       from public.import_batch_items where id = $1`,
      [cleanId],
    );
    check(
      "a parent prompt clears its own suggestion and descendant approvals",
      rootApproved.ok && rootCleared.ok && rootState.rows[0].root_approved === false && rootState.rows[0].part_approved === false,
      rootCleared.error,
    );
    const partPromptChanged = clone(rootPromptChanged);
    partPromptChanged.parts[0].parts[0].prompt = "First reason, revised.";
    const partCleared = await rpc(
      db,
      EDITOR,
      "admin_correct_theory_import_item",
      [cleanId, await itemVersion(db, cleanId), JSON.stringify(partPromptChanged)],
      ["uuid", "timestamptz", "jsonb"],
    );
    const clearedBank = await db.query(
      `select
         s.approval_status,
         s.approved_by is not null as attributed,
         s.working_content #>> '{blocks,0,text}' as working,
         s.extracted_content #>> '{blocks,0,text}' as extracted,
         part.prompt,
         q.question_text,
         i.working -> 'approvals' ? 'a/i' as staging_approved
       from public.theory_suggested_solutions s
       join public.import_batch_items i on i.saved_question_id = s.question_id
       join public.questions q on q.id = s.question_id
       join public.theory_question_parts part on part.question_id = s.question_id and part.stable_key = 'a/i'
       where s.question_id = $1 and s.stable_key = 'a/i'`,
      [questionId],
    );
    check(
      "correction clears staging approval and leaves the saved bank row unchanged",
      partCleared.ok
        && clearedBank.rows[0].staging_approved === false
        && clearedBank.rows[0].approval_status === "approved"
        && clearedBank.rows[0].attributed
        && clearedBank.rows[0].working === "A chief also settles disputes."
        && clearedBank.rows[0].extracted === "A chief settles disputes."
        && clearedBank.rows[0].prompt === "First reason."
        && clearedBank.rows[0].question_text === "Discuss the role of a chief in the community.",
      partCleared.error,
    );
    const suggestionReapproved = await rpc(
      db,
      EDITOR,
      "admin_approve_theory_suggestion",
      [cleanId, await itemVersion(db, cleanId), "a/i"],
      ["uuid", "timestamptz", "text"],
    );
    check("re-approval records a new review", suggestionReapproved.ok, suggestionReapproved.error);
    const rubricSet = await rpc(
      db,
      EDITOR,
      "admin_set_theory_import_rubric",
      [cleanId, await itemVersion(db, cleanId), JSON.stringify([{ partKey: "a/i", pointText: "Names one valid reason.", marks: 2 }])],
      ["uuid", "timestamptz", "jsonb"],
    );
    check("a rubric requires explicit marks", rubricSet.ok, rubricSet.error);
    const savedAgain = await rpc(db, EDITOR, "admin_save_theory_import_item", [cleanId, await itemVersion(db, cleanId)], ["uuid", "timestamptz"]);
    check("repeated save reuses the question", savedAgain.ok && savedAgain.data === questionId, savedAgain.error);
    const after = await db.query(
      `select id, stable_key from public.theory_question_parts where question_id = $1 order by stable_key`,
      [questionId],
    );
    check(
      "repeated save does not duplicate parts",
      after.rows.length === 3 && after.rows.every((row, index) => row.id === before.rows[index].id),
    );
    const approvedSuggestion = await db.query(
      `select
         s.approval_status,
         s.approved_by is not null as attributed,
         s.approved_at = (i.working #>> '{approvals,a/i,at}')::timestamptz as same_time,
         (i.working #>> '{approvals,a/i,at}') is distinct from $2 as new_time,
         s.extracted_content #>> '{blocks,0,text}' as extracted
       from public.theory_suggested_solutions s
       join public.import_batch_items i on i.saved_question_id = s.question_id
       where s.question_id = $1 and s.stable_key = 'a/i'`,
      [questionId, stampSaved.rows[0].at],
    );
    const rubric = await db.query(
      `select point.point_text, point.marks, point.approved_by is not null as approved, part.stable_key
       from public.theory_marking_points point
       join public.theory_question_parts part on part.id = point.part_id
       where point.question_id = $1`,
      [questionId],
    );
    const modelAfter = await db.query(`select model_answer from public.questions where id = $1`, [questionId]);
    check(
      "approval is recorded without turning the suggestion into the rubric",
      approvedSuggestion.rows[0].approval_status === "approved"
        && approvedSuggestion.rows[0].attributed
        && approvedSuggestion.rows[0].same_time === true
        && approvedSuggestion.rows[0].new_time === true
        && approvedSuggestion.rows[0].extracted === "A chief settles disputes."
        && rubric.rows.length === 1
        && rubric.rows[0].point_text === "Names one valid reason."
        && Number(rubric.rows[0].marks) === 2
        && rubric.rows[0].stable_key === "a/i"
        && modelAfter.rows[0].model_answer === null,
    );
    const membership = await db.query(
      `select paper_id, source_number, display_order, marks, section
       from public.exam_paper_questions where question_id = $1`,
      [questionId],
    );
    check(
      "theory membership keeps unknown marks and its own paper",
      membership.rows.length === 1
        && membership.rows[0].paper_id === THEORY_PAPER
        && membership.rows[0].source_number === 2
        && membership.rows[0].marks === null
        && membership.rows[0].section === "THEORY",
    );

    const studentRead = await as(db, STUDENT, "select count(*)::int as n from public.theory_suggested_solutions");
    const studentWrite = await as(
      db,
      STUDENT,
      `insert into public.theory_suggested_solutions (question_id, stable_key, extracted_content, working_content)
       values ($1, 'x', '{}'::jsonb, '{}'::jsonb)`,
      [questionId],
    );
    check("student cannot read or write suggestions", studentRead.ok && studentRead.rows[0].n === 0 && !studentWrite.ok);

    const objectiveWorking = {
      questionText: "Which method settles a dispute outside court?",
      options: [
        { label: "A", text: "Litigation" },
        { label: "B", text: "Arbitration" },
        { label: "C", text: "Instigation" },
        { label: "D", text: "Revolution" },
      ],
      correctOptionLabel: "B",
      explanation: "Arbitration is the extracted answer.",
      sourceLabel: "3.",
    };
    const objectiveExtracted = {
      ...objectiveWorking,
      reviewStatus: "needs_confirmation",
      answer: { status: "candidate", label: "B" },
      warnings: [],
    };
    await db.query("begin");
    await db.query("select set_config('eps.import_item_internal', '1', true)");
    await db.query(
      `insert into public.import_batch_items (
         id, batch_id, sequence, source_number, extracted, working, answer_confirmed, review_state, warnings
       ) values ($1, $2, 3, 3, $3::jsonb, $4::jsonb, true, 'pending', '[]'::jsonb)`,
      [OBJECTIVE_ITEM, BATCH, JSON.stringify(objectiveExtracted), JSON.stringify(objectiveWorking)],
    );
    await db.query("commit");
    const objectiveSaved = await rpc(
      db,
      EDITOR,
      "admin_save_import_item",
      [OBJECTIVE_ITEM, await itemVersion(db, OBJECTIVE_ITEM), JSON.stringify(objectiveWorking), true],
      ["uuid", "timestamptz", "jsonb", "boolean"],
    );
    const objectiveQuestion = objectiveSaved.ok ? objectiveSaved.data.savedQuestionId : null;
    const objectiveRow = await db.query(
      `select q.question_type, count(o.id)::int as options, count(part.id)::int as parts, epq.paper_id
       from public.questions q
       left join public.question_options o on o.question_id = q.id
       left join public.theory_question_parts part on part.question_id = q.id
       left join public.exam_paper_questions epq on epq.question_id = q.id
       where q.id = $1
       group by q.question_type, epq.paper_id`,
      [objectiveQuestion],
    );
    const objectiveFunction = await db.query(
      `select pg_get_functiondef('public.admin_save_import_batch_item(uuid)'::regprocedure) as body`,
    );
    check(
      "objective import still saves an objective question",
      objectiveSaved.ok
        && objectiveSaved.data.reviewState === "saved"
        && objectiveRow.rows[0]?.question_type === "objective"
        && objectiveRow.rows[0]?.options === 4
        && objectiveRow.rows[0]?.parts === 0
        && objectiveRow.rows[0]?.paper_id === OBJECTIVE_PAPER
        && objectiveFunction.rows[0].body.includes("'objective'")
        && !objectiveFunction.rows[0].body.includes("theory_question_parts"),
      objectiveSaved.error,
    );

    const deepEnough = {
      prompt: "A supported tree.",
      sourceLabel: "8",
      parts: chain(8),
    };
    const deepStaged = await rpc(
      db,
      EDITOR,
      "admin_stage_theory_import",
      [BATCH, JSON.stringify(sections), JSON.stringify([{ sequence: 8, sourceNumber: 8, sectionOrdinal: 2, extracted: deepEnough, warnings: [] }])],
      ["uuid", "jsonb", "jsonb"],
    );
    const tooDeep = await rpc(
      db,
      EDITOR,
      "admin_stage_theory_import",
      [BATCH, JSON.stringify(sections), JSON.stringify([{ sequence: 9, sourceNumber: 9, sectionOrdinal: 2, extracted: { prompt: "Too deep.", sourceLabel: "9", parts: chain(9) }, warnings: [] }])],
      ["uuid", "jsonb", "jsonb"],
    );
    check(
      "trees deeper than eight parts are rejected",
      deepStaged.ok && !tooDeep.ok && tooDeep.error.includes("THEORY_TREE_TOO_DEEP"),
      tooDeep.error,
    );
    const emptyRoot = clone(clean);
    emptyRoot.suggestion = { blocks: [] };
    const blankRoot = clone(clean);
    blankRoot.suggestion = { blocks: [{ kind: "paragraph", text: " " }] };
    const emptyPart = clone(clean);
    emptyPart.parts[0].parts[0].suggestion = { blocks: [] };
    const badRoot = await rpc(
      db,
      EDITOR,
      "admin_stage_theory_import",
      [BATCH, JSON.stringify(sections), JSON.stringify([{ sequence: 11, sourceNumber: 11, sectionOrdinal: 2, extracted: emptyRoot, warnings: [] }])],
      ["uuid", "jsonb", "jsonb"],
    );
    const badRootText = await rpc(
      db,
      EDITOR,
      "admin_stage_theory_import",
      [BATCH, JSON.stringify(sections), JSON.stringify([{ sequence: 12, sourceNumber: 12, sectionOrdinal: 2, extracted: blankRoot, warnings: [] }])],
      ["uuid", "jsonb", "jsonb"],
    );
    const badPart = await rpc(
      db,
      EDITOR,
      "admin_stage_theory_import",
      [BATCH, JSON.stringify(sections), JSON.stringify([{ sequence: 13, sourceNumber: 13, sectionOrdinal: 2, extracted: emptyPart, warnings: [] }])],
      ["uuid", "jsonb", "jsonb"],
    );
    check(
      "root and part suggestions use the same validation",
      !badRoot.ok && badRoot.error.includes("THEORY_INVALID_SUGGESTION")
        && !badRootText.ok && badRootText.error.includes("THEORY_INVALID_SUGGESTION")
        && !badPart.ok && badPart.error.includes("THEORY_INVALID_SUGGESTION"),
      badRoot.error || badRootText.error || badPart.error,
    );

    const relink = await rpc(db, EDITOR, "admin_link_import_section_paper", [theorySection, THEORY_PAPER_2], ["uuid", "uuid"]);
    const stillLinked = await db.query(`select exam_paper_id from public.import_batch_sections where id = $1`, [theorySection]);
    check(
      "a section with saved items cannot move to another paper",
      !relink.ok && relink.error.includes("IMPORT_SECTION_LOCKED") && stillLinked.rows[0].exam_paper_id === THEORY_PAPER,
      relink.error,
    );
    await db.query("begin");
    await db.query("select set_config('eps.import_item_internal', '1', true)");
    await db.query(`update public.import_batch_sections set exam_paper_id = $2 where id = $1`, [theorySection, OBJECTIVE_PAPER]);
    await db.query("commit");
    const wrongKind = await rpc(db, EDITOR, "admin_save_theory_import_item", [cleanId, await itemVersion(db, cleanId)], ["uuid", "timestamptz"]);
    await db.query("begin");
    await db.query("select set_config('eps.import_item_internal', '1', true)");
    await db.query(`update public.import_batch_sections set exam_paper_id = $2 where id = $1`, [theorySection, ENGLISH_THEORY_PAPER]);
    await db.query("commit");
    const wrongSubject = await rpc(db, EDITOR, "admin_save_theory_import_item", [cleanId, await itemVersion(db, cleanId)], ["uuid", "timestamptz"]);
    await db.query("begin");
    await db.query("select set_config('eps.import_item_internal', '1', true)");
    await db.query(`update public.import_batch_sections set exam_paper_id = $2 where id = $1`, [theorySection, THEORY_PAPER]);
    await db.query("commit");
    check(
      "save checks the section paper again",
      !wrongKind.ok && wrongKind.error.includes("IMPORT_SECTION_PAPER_KIND")
        && !wrongSubject.ok && wrongSubject.error.includes("IMPORT_SECTION_SUBJECT"),
      wrongKind.error || wrongSubject.error,
    );

    const promptBeforeLock = await db.query(`select question_text from public.questions where id = $1`, [questionId]);
    await db.query(`update public.questions set status = 'published' where id = $1`, [questionId]);
    const publishedQuestion = await rpc(db, EDITOR, "admin_save_theory_import_item", [cleanId, await itemVersion(db, cleanId)], ["uuid", "timestamptz"]);
    const publishedText = await db.query(`select question_text, status from public.questions where id = $1`, [questionId]);
    await db.query(`update public.questions set status = 'archived' where id = $1`, [questionId]);
    const archivedQuestion = await rpc(db, EDITOR, "admin_save_theory_import_item", [cleanId, await itemVersion(db, cleanId)], ["uuid", "timestamptz"]);
    const archivedText = await db.query(`select question_text from public.questions where id = $1`, [questionId]);
    await db.query(`update public.questions set status = 'draft' where id = $1`, [questionId]);
    await db.query(`update public.exam_papers set status = 'published' where id = $1`, [THEORY_PAPER]);
    const publishedPaper = await rpc(db, EDITOR, "admin_save_theory_import_item", [cleanId, await itemVersion(db, cleanId)], ["uuid", "timestamptz"]);
    await db.query(`update public.exam_papers set status = 'archived' where id = $1`, [THEORY_PAPER]);
    const archivedPaper = await rpc(db, EDITOR, "admin_save_theory_import_item", [cleanId, await itemVersion(db, cleanId)], ["uuid", "timestamptz"]);
    await db.query(`update public.exam_papers set status = 'draft' where id = $1`, [THEORY_PAPER]);
    const saveBody = await db.query(
      `select pg_get_functiondef('public.admin_save_theory_import_item(uuid, timestamptz)'::regprocedure) as body`,
    );
    const questionLock = saveBody.rows[0].body.indexOf("from public.questions");
    const paperLock = saveBody.rows[0].body.indexOf("from public.exam_papers");
    check(
      "published and archived questions and papers stay unchanged",
      !publishedQuestion.ok && publishedQuestion.error.includes("IMPORT_QUESTION_PROTECTED")
        && publishedText.rows[0].question_text === promptBeforeLock.rows[0].question_text
        && !archivedQuestion.ok && archivedQuestion.error.includes("IMPORT_QUESTION_PROTECTED")
        && archivedText.rows[0].question_text === promptBeforeLock.rows[0].question_text
        && !publishedPaper.ok && publishedPaper.error.includes("PAPER_NOT_DRAFT")
        && !archivedPaper.ok && archivedPaper.error.includes("PAPER_ARCHIVED")
        && questionLock > 0 && questionLock < paperLock,
      publishedQuestion.error || archivedQuestion.error || publishedPaper.error || archivedPaper.error,
    );

    const pendingTree = tree("A pending theory item.", "Pending answer.");
    const pendingStaged = await rpc(
      db,
      EDITOR,
      "admin_stage_theory_import",
      [BATCH, JSON.stringify(sections), JSON.stringify([{ sequence: 4, sourceNumber: 4, sectionOrdinal: 2, extracted: pendingTree, warnings: [] }])],
      ["uuid", "jsonb", "jsonb"],
    );
    const pendingId = pendingStaged.ok ? pendingStaged.data.items.find((row) => row.sequence === 4).id : null;
    const legacyUpdate = await rpc(
      db,
      EDITOR,
      "admin_update_import_batch_item",
      [pendingId, pendingId ? await itemVersion(db, pendingId) : null, JSON.stringify(pendingTree), "approved", null, null, false, "correction", null, null],
      ["uuid", "timestamptz", "jsonb", "text", "text", "uuid", "boolean", "text", "text", "text[]"],
    );
    const legacyResolved = await rpc(
      db,
      EDITOR,
      "admin_resolve_import_item_warning",
      [flaggedId, await itemVersion(db, flaggedId), "prompt_answer_scope_mismatch", "legacy"],
      ["uuid", "timestamptz", "text", "text"],
    );
    const legacySave = await rpc(
      db,
      EDITOR,
      "admin_save_import_item",
      [pendingId, pendingId ? await itemVersion(db, pendingId) : null, JSON.stringify(pendingTree), true, null, null, null],
      ["uuid", "timestamptz", "jsonb", "boolean", "text[]", "text", "uuid"],
    );
    const legacyDirect = await rpc(db, EDITOR, "admin_save_import_batch_item", [pendingId], ["uuid"]);
    const legacyRemove = await rpc(db, EDITOR, "admin_remove_import_item", [pendingId, false], ["uuid", "boolean"]);
    let legacyFlag = { ok: false, error: "" };
    try {
      await db.query("begin");
      await db.query("select set_config('eps.import_item_internal', '1', true)");
      await db.query(`update public.import_batch_items set review_state = 'approved' where id = $1`, [pendingId]);
      await db.query("commit");
      legacyFlag = { ok: true };
    } catch (error) {
      await db.query("rollback");
      legacyFlag = { ok: false, error: error.message };
    }
    const pendingLeft = await db.query(
      `select review_state, saved_question_id, resolved_warnings from public.import_batch_items where id = $1`,
      [pendingId],
    );
    const flaggedLeft = await db.query(`select resolved_warnings from public.import_batch_items where id = $1`, [flaggedId]);
    check(
      "legacy import updates cannot approve or save a theory item",
      pendingStaged.ok
        && !legacyUpdate.ok && legacyUpdate.error.includes("THEORY_IMPORT_RPC_REQUIRED")
        && !legacyResolved.ok && legacyResolved.error.includes("THEORY_IMPORT_RPC_REQUIRED")
        && !legacySave.ok && legacySave.error.includes("THEORY_IMPORT_RPC_REQUIRED")
        && !legacyDirect.ok
        && pendingLeft.rows[0].saved_question_id === null
        && !legacyRemove.ok && legacyRemove.error.includes("THEORY_IMPORT_RPC_REQUIRED")
        && !legacyFlag.ok && legacyFlag.error.includes("THEORY_IMPORT_RPC_REQUIRED")
        && pendingLeft.rows[0].review_state === "pending"
        && pendingLeft.rows[0].saved_question_id === null
        && JSON.stringify(flaggedLeft.rows[0].resolved_warnings) === "[]",
      legacyUpdate.error || legacySave.error || legacyRemove.error || legacyFlag.error,
    );
    const bypassWorking = {
      questionText: "Theory bypass attempt that must not become an objective question.",
      options: [
        { label: "A", text: "No" },
        { label: "B", text: "Still no" },
      ],
      correctOptionLabel: "A",
      explanation: "This working copy is not a theory tree.",
    };
    await db.query("begin");
    await db.query("select set_config('eps.import_item_internal', '1', true)");
    await db.query("select set_config('eps.theory_import_internal', '1', true)");
    await db.query(
      `update public.import_batch_items
       set review_state = 'approved', answer_confirmed = true, working = $2::jsonb
       where id = $1`,
      [pendingId, JSON.stringify(bypassWorking)],
    );
    await db.query("commit");
    const bypassSave = await rpc(db, EDITOR, "admin_save_import_batch_item", [pendingId], ["uuid"]);
    const bypassLeft = await db.query(
      `select saved_question_id from public.import_batch_items where id = $1`,
      [pendingId],
    );
    const bypassQuestion = await db.query(
      `select count(*)::int as n from public.questions where question_text = $1`,
      [bypassWorking.questionText],
    );
    check(
      "an approved theory row still cannot be saved by the objective function",
      !bypassSave.ok
        && bypassSave.error.includes("THEORY_IMPORT_RPC_REQUIRED")
        && bypassLeft.rows[0].saved_question_id === null
        && bypassQuestion.rows[0].n === 0,
      bypassSave.error,
    );

    await db.query(
      `insert into public.import_batches (id, created_by, status, source_filename, source_bytes, source_sha256, exam_paper_id)
       values
       ($1, $2, 'in_review', 'synthetic-objective.docx', 800, $3, $4),
       ($5, $2, 'in_review', 'synthetic-reset.docx', 800, $6, $4)`,
      [OBJECTIVE_BATCH, EDITOR, "b".repeat(64), OBJECTIVE_PAPER, RESET_BATCH, "d".repeat(64)],
    );
    const objectivePayload = {
      questionText: "Which method settles a dispute outside court?",
      options: [
        { label: "A", text: "Litigation" },
        { label: "B", text: "Arbitration" },
        { label: "C", text: "Instigation" },
        { label: "D", text: "Revolution" },
      ],
      correctOptionLabel: "B",
      explanation: "Arbitration is the extracted answer.",
      sourceLabel: "4.",
    };
    await db.query("begin");
    await db.query("select set_config('eps.import_item_internal', '1', true)");
    await db.query(
      `insert into public.import_batch_items (
         id, batch_id, sequence, source_number, extracted, working, answer_confirmed, review_state, warnings
       ) values
       ($1, $2, 1, 1, $3::jsonb, $3::jsonb, true, 'pending', '[]'::jsonb),
       ($4, $2, 2, 2, $3::jsonb, $3::jsonb, true, 'pending', '[]'::jsonb),
       ($5, $2, 3, 3, $3::jsonb, $3::jsonb, true, 'pending', '[]'::jsonb),
       ($6, $7, 1, 1, $3::jsonb, $3::jsonb, true, 'pending', '[]'::jsonb)`,
      [OBJECTIVE_CORRECT, OBJECTIVE_BATCH, JSON.stringify(objectivePayload), OBJECTIVE_REMOVE, OBJECTIVE_UNSAVED, RESET_ITEM, RESET_BATCH],
    );
    await db.query("commit");
    const correctedObjective = { ...objectivePayload, questionText: "Which method settles a dispute without a court?" };
    const objectiveCorrected = await rpc(
      db,
      EDITOR,
      "admin_update_import_batch_item",
      [OBJECTIVE_CORRECT, await itemVersion(db, OBJECTIVE_CORRECT), JSON.stringify(correctedObjective), "pending", null, null, true, "correction", null, null],
      ["uuid", "timestamptz", "jsonb", "text", "text", "uuid", "boolean", "text", "text", "text[]"],
    );
    const objectiveSavedSecond = await rpc(
      db,
      EDITOR,
      "admin_save_import_item",
      [OBJECTIVE_REMOVE, await itemVersion(db, OBJECTIVE_REMOVE), JSON.stringify(objectivePayload), true, null, null, null],
      ["uuid", "timestamptz", "jsonb", "boolean", "text[]", "text", "uuid"],
    );
    const objectiveCorrectedAgain = await rpc(
      db,
      EDITOR,
      "admin_update_import_batch_item",
      [OBJECTIVE_CORRECT, await itemVersion(db, OBJECTIVE_CORRECT), JSON.stringify({ ...correctedObjective, explanation: "Still arbitration." }), "pending", null, null, true, "correction", null, null],
      ["uuid", "timestamptz", "jsonb", "text", "text", "uuid", "boolean", "text", "text", "text[]"],
    );
    const objectiveRemoved = await rpc(db, EDITOR, "admin_remove_import_item", [OBJECTIVE_REMOVE, true], ["uuid", "boolean"]);
    const unsavedRemoved = await rpc(db, EDITOR, "admin_remove_import_item", [OBJECTIVE_UNSAVED, false], ["uuid", "boolean"]);
    const objectiveReset = await rpc(db, EDITOR, "admin_reset_import_batch_items", [RESET_BATCH], ["uuid"]);
    const objectiveLeft = await db.query(
      `select working ->> 'questionText' as working, extracted ->> 'questionText' as extracted
       from public.import_batch_items where id = $1`,
      [OBJECTIVE_CORRECT],
    );
    const removedLeft = await db.query(
      `select count(*)::int as n from public.import_batch_items where id = any($1::uuid[])`,
      [[OBJECTIVE_REMOVE, OBJECTIVE_UNSAVED, RESET_ITEM]],
    );
    const removedQuestion = objectiveSavedSecond.ok
      ? await db.query(`select count(*)::int as n from public.questions where id = $1`, [objectiveSavedSecond.data.savedQuestionId])
      : { rows: [{ n: 1 }] };
    check(
      "objective correction, save, removal and reset still work",
      objectiveCorrected.ok
        && objectiveSavedSecond.ok
        && objectiveCorrectedAgain.ok
        && objectiveRemoved.ok
        && unsavedRemoved.ok
        && objectiveReset.ok
        && objectiveLeft.rows[0].working === "Which method settles a dispute without a court?"
        && objectiveLeft.rows[0].extracted === objectivePayload.questionText
        && removedLeft.rows[0].n === 0
        && removedQuestion.rows[0].n === 0,
      objectiveCorrected.error || objectiveSavedSecond.error || objectiveRemoved.error || objectiveReset.error,
    );

    await db.query(
      `insert into public.import_batches (id, created_by, status, source_filename, source_bytes, source_sha256)
       values ($1, $2, 'in_review', 'synthetic-theory-reset.docx', 400, $3)`,
      [THEORY_RESET_BATCH, EDITOR, "c".repeat(64)],
    );
    const theoryResetStaged = await rpc(
      db,
      EDITOR,
      "admin_stage_theory_import",
      [
        THEORY_RESET_BATCH,
        JSON.stringify([{ ordinal: 1, kind: "theory", sourceLabel: "THEORY", detected: { durationMinutes: null, marks: null, selectionRule: null } }]),
        JSON.stringify([{ sequence: 1, sourceNumber: 1, sectionOrdinal: 1, extracted: pendingTree, warnings: [] }]),
      ],
      ["uuid", "jsonb", "jsonb"],
    );
    const theoryReset = await rpc(db, EDITOR, "admin_reset_import_batch_items", [THEORY_RESET_BATCH], ["uuid"]);
    const theoryResetLeft = await db.query(
      `select count(*)::int as n from public.import_batch_items where batch_id = $1`,
      [THEORY_RESET_BATCH],
    );
    check(
      "reset cannot delete theory items through the objective path",
      theoryResetStaged.ok && !theoryReset.ok && theoryReset.error.includes("THEORY_IMPORT_RPC_REQUIRED") && theoryResetLeft.rows[0].n === 1,
      theoryReset.error,
    );

    const branches = {
      prompt: "Parent question.",
      sourceLabel: "20",
      parts: [
        {
          stableKey: "a",
          label: "a",
          prompt: "Branch A.",
          order: 1,
          marks: null,
          parts: [{
            stableKey: "a/i",
            label: "i",
            prompt: "Detail A.",
            order: 1,
            marks: null,
            parts: [],
            suggestion: { blocks: [{ kind: "paragraph", text: "Answer A." }] },
          }],
        },
        {
          stableKey: "b",
          label: "b",
          prompt: "Branch B.",
          order: 2,
          marks: null,
          parts: [{
            stableKey: "b/i",
            label: "i",
            prompt: "Detail B.",
            order: 1,
            marks: null,
            parts: [],
            suggestion: { blocks: [{ kind: "paragraph", text: "Answer B." }] },
          }],
        },
      ],
    };
    const branchStaged = await rpc(
      db,
      EDITOR,
      "admin_stage_theory_import",
      [BATCH, JSON.stringify(sections), JSON.stringify([{ sequence: 20, sourceNumber: 20, sectionOrdinal: 2, extracted: branches, warnings: [] }])],
      ["uuid", "jsonb", "jsonb"],
    );
    const branchId = branchStaged.ok ? branchStaged.data.items.find((row) => row.sequence === 20).id : null;
    const approveBranchA = branchId
      ? await rpc(db, EDITOR, "admin_approve_theory_suggestion", [branchId, await itemVersion(db, branchId), "a/i"], ["uuid", "timestamptz", "text"])
      : { ok: false, error: "not staged" };
    const approveBranchB = branchId
      ? await rpc(db, EDITOR, "admin_approve_theory_suggestion", [branchId, await itemVersion(db, branchId), "b/i"], ["uuid", "timestamptz", "text"])
      : { ok: false, error: "not staged" };
    const branchBefore = await db.query(
      `select working -> 'approvals' -> 'b/i' as entry from public.import_batch_items where id = $1`,
      [branchId],
    );
    const ancestorEdit = clone(branches);
    ancestorEdit.parts[0].prompt = "Branch A revised.";
    const ancestorCorrected = branchId
      ? await rpc(db, EDITOR, "admin_correct_theory_import_item", [branchId, await itemVersion(db, branchId), JSON.stringify(ancestorEdit)], ["uuid", "timestamptz", "jsonb"])
      : { ok: false, error: "not staged" };
    const ancestorState = await db.query(
      `select
         working -> 'approvals' ? 'a/i' as a_approved,
         working -> 'approvals' -> 'b/i' as b_entry
       from public.import_batch_items where id = $1`,
      [branchId],
    );
    check(
      "a parent prompt clears descendant approvals and leaves the other branch",
      branchStaged.ok && approveBranchA.ok && approveBranchB.ok && ancestorCorrected.ok
        && ancestorState.rows[0].a_approved === false
        && ancestorState.rows[0].b_entry.by === branchBefore.rows[0].entry.by
        && ancestorState.rows[0].b_entry.at === branchBefore.rows[0].entry.at
        && ancestorState.rows[0].b_entry.revision === branchBefore.rows[0].entry.revision,
      ancestorCorrected.error || approveBranchA.error,
    );

    const rubricPoints = [{ partKey: "b/i", pointText: "Names branch B.", marks: 3 }];
    const branchRubric = await rpc(
      db,
      EDITOR,
      "admin_set_theory_import_rubric",
      [branchId, await itemVersion(db, branchId), JSON.stringify(rubricPoints)],
      ["uuid", "timestamptz", "jsonb"],
    );
    const rubricStamp = await db.query(
      `select working -> 'rubricApproval' as entry from public.import_batch_items where id = $1`,
      [branchId],
    );
    const sameRubric = await rpc(
      db,
      EDITOR,
      "admin_set_theory_import_rubric",
      [branchId, await itemVersion(db, branchId), JSON.stringify(rubricPoints)],
      ["uuid", "timestamptz", "jsonb"],
    );
    const rubricStampKept = await db.query(
      `select working -> 'rubricApproval' as entry from public.import_batch_items where id = $1`,
      [branchId],
    );
    const suggestionOnly = clone(ancestorEdit);
    suggestionOnly.parts[0].parts[0].suggestion = { blocks: [{ kind: "paragraph", text: "Answer A revised." }] };
    const suggestionOnlyCorrected = await rpc(
      db,
      EDITOR,
      "admin_correct_theory_import_item",
      [branchId, await itemVersion(db, branchId), JSON.stringify(suggestionOnly)],
      ["uuid", "timestamptz", "jsonb"],
    );
    const rubricAfterSuggestion = await db.query(
      `select working -> 'rubricApproval' as entry from public.import_batch_items where id = $1`,
      [branchId],
    );
    check(
      "the same rubric and a suggestion-only edit keep the rubric approver and time",
      branchRubric.ok && sameRubric.ok && suggestionOnlyCorrected.ok
        && rubricStamp.rows[0].entry.by === EDITOR
        && rubricStampKept.rows[0].entry.at === rubricStamp.rows[0].entry.at
        && rubricAfterSuggestion.rows[0].entry.at === rubricStamp.rows[0].entry.at
        && rubricAfterSuggestion.rows[0].entry.revision === rubricStamp.rows[0].entry.revision,
      branchRubric.error || suggestionOnlyCorrected.error,
    );
    const rubricPromptEdit = clone(suggestionOnly);
    rubricPromptEdit.parts[1].prompt = "Branch B revised.";
    const rubricPromptCleared = await rpc(
      db,
      EDITOR,
      "admin_correct_theory_import_item",
      [branchId, await itemVersion(db, branchId), JSON.stringify(rubricPromptEdit)],
      ["uuid", "timestamptz", "jsonb"],
    );
    const rubricCleared = await db.query(
      `select working ? 'rubricApproval' as approved from public.import_batch_items where id = $1`,
      [branchId],
    );
    const renewedRubric = await rpc(
      db,
      EDITOR,
      "admin_set_theory_import_rubric",
      [branchId, await itemVersion(db, branchId), JSON.stringify([{ partKey: "b/i", pointText: "Names branch B.", marks: 4 }])],
      ["uuid", "timestamptz", "jsonb"],
    );
    const renewedStamp = await db.query(
      `select working -> 'rubricApproval' ->> 'at' as at from public.import_batch_items where id = $1`,
      [branchId],
    );
    check(
      "a rubric prompt or point change requires a new rubric approval",
      rubricPromptCleared.ok && rubricCleared.rows[0].approved === false && renewedRubric.ok
        && renewedStamp.rows[0].at !== rubricStamp.rows[0].entry.at,
      rubricPromptCleared.error || renewedRubric.error,
    );
    const branchApproved = await rpc(db, EDITOR, "admin_approve_theory_import_item", [branchId, await itemVersion(db, branchId)], ["uuid", "timestamptz"]);
    const branchSaved = await rpc(db, EDITOR, "admin_save_theory_import_item", [branchId, await itemVersion(db, branchId)], ["uuid", "timestamptz"]);
    const savedRubric = await db.query(
      `select
         point.approved_by::text as approved_by,
         point.approved_at = (i.working #>> '{rubricApproval,at}')::timestamptz as same_time,
         point.approved_at < i.updated_at as approved_before_save,
         point.point_text,
         point.marks
       from public.theory_marking_points point
       join public.import_batch_items i on i.saved_question_id = point.question_id
       where i.id = $1`,
      [branchId],
    );
    check(
      "save keeps the rubric approver and time",
      branchApproved.ok && branchSaved.ok
        && savedRubric.rows.length === 1
        && savedRubric.rows[0].approved_by === EDITOR
        && savedRubric.rows[0].same_time === true
        && savedRubric.rows[0].approved_before_save === true
        && savedRubric.rows[0].point_text === "Names branch B."
        && Number(savedRubric.rows[0].marks) === 4,
      branchSaved.error,
    );

    const bankBeforeCorrection = await db.query(
      `select
         q.question_text,
         part.prompt,
         s.working_content #>> '{blocks,0,text}' as suggestion,
         s.approval_status,
         point.point_text,
         point.marks,
         point.approved_by::text as approved_by
       from public.questions q
       join public.import_batch_items i on i.saved_question_id = q.id
       join public.theory_question_parts part on part.question_id = q.id and part.stable_key = 'b/i'
       join public.theory_suggested_solutions s on s.question_id = q.id and s.stable_key = 'b/i'
       join public.theory_marking_points point on point.question_id = q.id
       where i.id = $1`,
      [branchId],
    );
    const unsavedCorrection = clone(rubricPromptEdit);
    unsavedCorrection.prompt = "Parent question revised before save.";
    unsavedCorrection.parts[1].parts[0].prompt = "Detail B revised before save.";
    const correctedWithoutSave = await rpc(
      db,
      EDITOR,
      "admin_correct_theory_import_item",
      [branchId, await itemVersion(db, branchId), JSON.stringify(unsavedCorrection)],
      ["uuid", "timestamptz", "jsonb"],
    );
    const bankAfterCorrection = await db.query(
      `select
         q.question_text,
         part.prompt,
         s.working_content #>> '{blocks,0,text}' as suggestion,
         s.approval_status,
         point.point_text,
         point.marks::text as marks,
         point.approved_by::text as approved_by
       from public.questions q
       join public.import_batch_items i on i.saved_question_id = q.id
       join public.theory_question_parts part on part.question_id = q.id and part.stable_key = 'b/i'
       join public.theory_suggested_solutions s on s.question_id = q.id and s.stable_key = 'b/i'
       join public.theory_marking_points point on point.question_id = q.id
       where i.id = $1`,
      [branchId],
    );
    check(
      "correction without save leaves bank prompt, parts, suggestions and rubric together",
      correctedWithoutSave.ok
        && bankAfterCorrection.rows[0].question_text === bankBeforeCorrection.rows[0].question_text
        && bankAfterCorrection.rows[0].prompt === bankBeforeCorrection.rows[0].prompt
        && bankAfterCorrection.rows[0].suggestion === bankBeforeCorrection.rows[0].suggestion
        && bankAfterCorrection.rows[0].approval_status === bankBeforeCorrection.rows[0].approval_status
        && bankAfterCorrection.rows[0].point_text === bankBeforeCorrection.rows[0].point_text
        && Number(bankAfterCorrection.rows[0].marks) === Number(bankBeforeCorrection.rows[0].marks)
        && bankAfterCorrection.rows[0].approved_by === bankBeforeCorrection.rows[0].approved_by,
      correctedWithoutSave.error,
    );
    await db.query("begin");
    await db.query("select set_config('eps.import_item_internal', '1', true)");
    await db.query("select set_config('eps.theory_import_internal', '1', true)");
    await db.query(
      `update public.import_batch_items
       set working = jsonb_set(working, '{rubric}', $2::jsonb, true)
       where id = $1`,
      [branchId, JSON.stringify([{ partKey: "b/i", pointText: "This point must not land", marks: 0 }])],
    );
    await db.query("commit");
    const atomicSave = await rpc(db, EDITOR, "admin_save_theory_import_item", [branchId, await itemVersion(db, branchId)], ["uuid", "timestamptz"]);
    const bankAfterFailure = await db.query(
      `select
         q.question_text,
         part.prompt,
         s.working_content #>> '{blocks,0,text}' as suggestion,
         s.approval_status,
         point.point_text,
         point.marks::text as marks,
         point.approved_by::text as approved_by
       from public.questions q
       join public.import_batch_items i on i.saved_question_id = q.id
       join public.theory_question_parts part on part.question_id = q.id and part.stable_key = 'b/i'
       join public.theory_suggested_solutions s on s.question_id = q.id and s.stable_key = 'b/i'
       join public.theory_marking_points point on point.question_id = q.id
       where i.id = $1`,
      [branchId],
    );
    check(
      "a failed save does not leave part of the bank updated",
      !atomicSave.ok
        && bankAfterFailure.rows[0].question_text === bankBeforeCorrection.rows[0].question_text
        && bankAfterFailure.rows[0].prompt === bankBeforeCorrection.rows[0].prompt
        && bankAfterFailure.rows[0].suggestion === bankBeforeCorrection.rows[0].suggestion
        && bankAfterFailure.rows[0].approval_status === bankBeforeCorrection.rows[0].approval_status
        && bankAfterFailure.rows[0].point_text === bankBeforeCorrection.rows[0].point_text
        && Number(bankAfterFailure.rows[0].marks) === Number(bankBeforeCorrection.rows[0].marks)
        && bankAfterFailure.rows[0].approved_by === bankBeforeCorrection.rows[0].approved_by,
      atomicSave.error,
    );

    const history = await db.query(
      `select action from public.admin_audit_logs
       where entity_id = any($1::uuid[])
       order by created_at`,
      [[BATCH, cleanId, flaggedId, theorySection]],
    );
    const actions = history.rows.map((row) => row.action);
    check(
      "stage, correction, approval and save are audited",
      ["theory_import_stage", "theory_import_correct", "theory_import_approve_item", "theory_import_approve_suggestion", "theory_import_set_rubric", "theory_import_save"]
        .every((action) => actions.includes(action)),
      actions.join(","),
    );

    const failed = results.filter((pass) => !pass).length;
    console.log(`${results.length - failed}/${results.length} PASS`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    await db.end();
    await Promise.race([
      postgres.stop(),
      new Promise((resolve) => setTimeout(resolve, 8000)),
    ]);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
