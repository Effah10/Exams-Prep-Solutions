/**
 * Isolated proof for the tutor source desk.
 * Replays through the original 054, then applies 055 on the same database.
 * No remote database.
 *
 *   node scripts/local-054-tutor-source-desk-verify/run.mjs
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..", "..");
const migrations = path.join(root, "supabase", "migrations");
const deps = path.join(root, "scripts", "local-016-ticket-reads-verify");
const dataDir = path.join(__dirname, ".pgdata");
const port = 55474;
const pg = createRequire(path.join(deps, "package.json"))("pg");

const PUBLISHER = "54000000-0000-4000-8000-000000000001";
const EDITOR = "54000000-0000-4000-8000-000000000002";
const VIEWER = "54000000-0000-4000-8000-000000000003";
const ADA = "54000000-0000-4000-8000-000000000004";
const MATHS = "22222222-2222-4222-8222-222222222222";
const FILE = `--- page 2-3 ---
# Leaves
Plants make food using light in their leaves. ALPHAMARKER is a synthetic marker.

--- page ---
# Roots
Roots take in water. NOPAGE is the unnumbered section.
`;
const FILE_HEX = Buffer.from(FILE, "utf8").toString("hex");
const FILE_SHA = createHash("sha256").update(Buffer.from(FILE, "utf8")).digest("hex");

const results = [];
function check(name, condition, detail = "") {
  results.push(Boolean(condition));
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${!condition && detail ? ` — ${detail}` : ""}`);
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

async function rpc(db, userId, fn, args = [], casts = []) {
  const placeholders = args.map((_, index) => `$${index + 1}${casts[index] ? `::${casts[index]}` : ""}`).join(", ");
  const out = await as(db, userId, `select public.${fn}(${placeholders}) as value`, args);
  return out.ok ? { ok: true, data: out.rows[0].value } : out;
}

const LIST_055 = "20261021160000_055_tutor_source_list_pages.sql";
const DESK_056 = "20261021180000_056_tutor_incomplete_drafts.sql";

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

async function replay(db, { skip = [] } = {}) {
  await db.query(fs.readFileSync(path.join(root, "scripts", "local-011-verify", "auth_stub.sql"), "utf8"));
  await db.query(`
    alter table auth.users add column if not exists raw_app_meta_data jsonb not null default '{}'::jsonb;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  `);
  for (const file of fs.readdirSync(migrations).filter((name) => name.endsWith(".sql")).sort()) {
    if (skip.includes(file)) continue;
    await applyMigration(db, file);
  }
}

async function listSignatures(db) {
  const out = await db.query(`
    select p.pronargs::int as args
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_list_tutor_knowledge'
    order by p.pronargs
  `);
  return out.rows.map((row) => row.args);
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
  await admin.query("create database eps_054 with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'");
  await admin.end();
  const db = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_054" });
  await db.connect();
  try {
    await replay(db, { skip: [LIST_055, DESK_056] });
    for (const [id, email, name, role] of [
      [PUBLISHER, "publisher054@test.local", "Publisher Admin", "admin"],
      [EDITOR, "editor054@test.local", "Editor Admin", "admin"],
      [VIEWER, "viewer054@test.local", "Viewer Admin", "admin"],
      [ADA, "ada054@test.local", "Ada Mensah", "student"],
    ]) {
      await db.query("insert into auth.users (id, email) values ($1, $2)", [id, email]);
      await db.query("update public.profiles set role = $3, is_active = true, country_code = 'GH', full_name = $2 where id = $1", [id, name, role]);
    }
    await db.query(
      `insert into public.admin_memberships (user_id, level, status, permissions, delegable, created_by)
       values ($1, 'super_admin', 'active', '{}', '{}', $1)`,
      [PUBLISHER],
    );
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

    const denied = await as(db, ADA, "select count(*) from public.tutor_knowledge_originals");
    check("a student cannot select original files", !denied.ok, JSON.stringify(denied));
    const viewerStage = await rpc(db, VIEWER, "admin_stage_tutor_original", ["synthetic-plant.txt", FILE_HEX], ["text", "text"]);
    check("a viewer cannot stage a file", !viewerStage.ok && String(viewerStage.error).includes("TUTOR_FORBIDDEN"), JSON.stringify(viewerStage));

    const staged = await rpc(db, EDITOR, "admin_stage_tutor_original", ["synthetic-plant.txt", FILE_HEX], ["text", "text"]);
    check(
      "an editor can stage the original file",
      staged.ok && staged.data.contentSha256 === FILE_SHA && staged.data.byteSize === Buffer.byteLength(FILE),
      JSON.stringify(staged.data || staged.error),
    );
    const stored = await db.query("select octet_length(original_bytes) as bytes, content_sha256, convert_from(original_bytes, 'UTF8') as text from public.tutor_knowledge_originals where id = $1", [staged.data.originalId]);
    check(
      "the original bytes stay intact",
      stored.rows[0].bytes === Buffer.byteLength(FILE) && stored.rows[0].content_sha256 === FILE_SHA && stored.rows[0].text === FILE,
      JSON.stringify(stored.rows[0]),
    );
    const read = await rpc(db, VIEWER, "admin_read_tutor_original", [staged.data.originalId], ["uuid"]);
    check(
      "a viewer can read the text without a second invented page field",
      read.ok && read.data.text === FILE && read.data.byteSize === Buffer.byteLength(FILE) && !("pageStart" in read.data),
      JSON.stringify(read.data || read.error),
    );
    const before = await listSignatures(db);
    check("054 leaves one eight-argument list function", before.length === 1 && before[0] === 8, JSON.stringify(before));
    const listed054 = await rpc(db, VIEWER, "admin_list_tutor_knowledge", ["", "", null, "", "", "", "staged", "synthetic-plant"], ["text", "text", "uuid", "text", "text", "text", "text", "text"]);
    check(
      "the applied 054 list returns the staged file without a total",
      listed054.ok && listed054.data.total === undefined && listed054.data.items.length === 1 && listed054.data.items[0].status === "staged" && listed054.data.items[0].originalByteSize === Buffer.byteLength(FILE),
      JSON.stringify(listed054.data || listed054.error),
    );
    const missingPage = await rpc(db, VIEWER, "admin_list_tutor_knowledge", ["", "", null, "", "", "", "staged", "synthetic-plant", 1, 1], ["text", "text", "uuid", "text", "text", "text", "text", "text", "integer", "integer"]);
    check(
      "a ten-argument call does not exist on the applied 054 function",
      !missingPage.ok && String(missingPage.error).includes("does not exist"),
      JSON.stringify(missingPage),
    );
    const originalsBefore = await db.query("select count(*)::int as count from public.tutor_knowledge_originals");
    await applyMigration(db, LIST_055);
    await applyMigration(db, DESK_056);
    const after = await listSignatures(db);
    const originalsAfter = await db.query("select count(*)::int as count from public.tutor_knowledge_originals");
    check(
      "055 replaces that function with one ten-argument signature and keeps the staged file",
      after.length === 1 && after[0] === 10 && originalsAfter.rows[0].count === originalsBefore.rows[0].count,
      JSON.stringify({ after, before: originalsBefore.rows[0].count, afterCount: originalsAfter.rows[0].count }),
    );
    const privileges = await db.query(`
      select
        has_function_privilege('public', p.oid, 'execute') as public,
        has_function_privilege('anon', p.oid, 'execute') as anon,
        has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
        has_function_privilege('service_role', p.oid, 'execute') as service_role
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'admin_list_tutor_knowledge'
    `);
    check(
      "055 grants the paged list only to authenticated",
      privileges.rows.length === 1 && privileges.rows[0].authenticated === true && privileges.rows[0].public === false && privileges.rows[0].anon === false && privileges.rows[0].service_role === false,
      JSON.stringify(privileges.rows),
    );
    const listed = await rpc(db, VIEWER, "admin_list_tutor_knowledge", ["", "", null, "", "", "", "staged", "synthetic-plant"], ["text", "text", "uuid", "text", "text", "text", "text", "text"]);
    check(
      "an eight-argument call uses the new function without ambiguity",
      listed.ok && listed.data.total === 1 && listed.data.items.length === 1 && listed.data.items[0].originalId === staged.data.originalId,
      JSON.stringify(listed.data || listed.error),
    );
    const past = await rpc(db, VIEWER, "admin_list_tutor_knowledge", ["", "", null, "", "", "", "staged", "synthetic-plant", 1, 1], ["text", "text", "uuid", "text", "text", "text", "text", "text", "integer", "integer"]);
    check(
      "a page past the real total is empty and does not invent rows",
      past.ok && past.data.total === 1 && past.data.items.length === 0,
      JSON.stringify(past.data || past.error),
    );
    const badLimit = await rpc(db, VIEWER, "admin_list_tutor_knowledge", ["", "", null, "", "", "", "", "", 0, 0], ["text", "text", "uuid", "text", "text", "text", "text", "text", "integer", "integer"]);
    check("a zero page size is refused", !badLimit.ok && String(badLimit.error).includes("TUTOR_INVALID"), JSON.stringify(badLimit));

    const sharedTitle = "shared-label.txt";
    const sharedBody = JSON.stringify([{ sectionLabel: "Shared", pageStart: null, pageEnd: null, bodyText: "Shared section text for the page order check." }]);
    const sharedIds = [];
    for (const country of ["GH", "NG", "SL", "LR", "GM"]) {
      const saved = await rpc(
        db,
        EDITOR,
        "admin_save_tutor_knowledge_draft",
        [null, country, "wassce", MATHS, "shs", "en", sharedTitle, "teaching_explanation", "Synthetic client note, not a downloaded curriculum", null, null, sharedBody, null],
        ["uuid", "text", "text", "uuid", "text", "text", "text", "text", "text", "text", "text", "jsonb", "text"],
      );
      sharedIds.push(saved.ok ? saved.data.sourceId : null);
    }
    for (let index = 0; index < 5; index += 1) {
      const stagedFile = await rpc(db, EDITOR, "admin_stage_tutor_original", [sharedTitle, Buffer.from(`shared file ${index}\n`, "utf8").toString("hex")], ["text", "text"]);
      sharedIds.push(stagedFile.ok ? stagedFile.data.originalId : null);
    }
    const listShared = async () => {
      const rows = [];
      let total = null;
      for (let offset = 0; offset < 20; offset += 2) {
        const page = await rpc(db, VIEWER, "admin_list_tutor_knowledge", ["", "", null, "", "", "", "", "shared-label", 2, offset], ["text", "text", "uuid", "text", "text", "text", "text", "text", "integer", "integer"]);
        if (!page.ok) return { ok: false, error: page.error };
        const again = await rpc(db, VIEWER, "admin_list_tutor_knowledge", ["", "", null, "", "", "", "", "shared-label", 2, offset], ["text", "text", "uuid", "text", "text", "text", "text", "text", "integer", "integer"]);
        if (!again.ok || JSON.stringify(page.data.items) !== JSON.stringify(again.data.items)) return { ok: false, error: "page changed between requests" };
        total = page.data.total;
        rows.push(...page.data.items);
        if (rows.length >= total) break;
      }
      return { ok: true, total, ids: rows.map((row) => row.sourceId ?? row.originalId) };
    };
    const firstPass = await listShared();
    const secondPass = await listShared();
    const expectedOrder = sharedIds.filter(Boolean).sort();
    check(
      "identical titles and filenames stay in one order across page boundaries",
      firstPass.ok && secondPass.ok && firstPass.total === 10 && firstPass.ids.length === 10 && new Set(firstPass.ids).size === 10 && firstPass.ids.join() === expectedOrder.join() && firstPass.ids.join() === secondPass.ids.join(),
      JSON.stringify({ firstPass, secondPass, expectedOrder }),
    );

    const twin = await rpc(
      db,
      EDITOR,
      "admin_save_tutor_knowledge_draft",
      [null, "GH", "wassce", MATHS, "shs", "en", "twin-source-note", "teaching_explanation", "Synthetic client note, not a downloaded curriculum", null, null, sharedBody, null],
      ["uuid", "text", "text", "uuid", "text", "text", "text", "text", "text", "text", "text", "jsonb", "text"],
    );
    const twinBodies = {
      "05500000-0000-4000-8000-000000000010": { body: "older same time\n", at: "2026-01-01T00:00:00Z" },
      "05500000-0000-4000-8000-000000000020": { body: "newer same time\n", at: "2026-01-01T00:00:00Z" },
      "05500000-0000-4000-8000-000000000001": { body: "later time smaller id\n", at: "2026-02-01T00:00:00Z" },
    };
    if (twin.ok) {
      for (const [id, file] of Object.entries(twinBodies)) {
        const bytes = Buffer.from(file.body, "utf8");
        await db.query(
          `insert into public.tutor_knowledge_originals
            (id, created_by, source_id, filename, mime_type, byte_size, content_sha256, original_bytes, created_at)
           values ($1, $2, $3, 'twin.txt', 'text/plain', $4, $5, $6, $7)`,
          [id, EDITOR, twin.data.sourceId, bytes.length, createHash("sha256").update(bytes).digest("hex"), bytes, file.at],
        );
      }
    }
    const twinList = await rpc(db, VIEWER, "admin_list_tutor_knowledge", ["", "", null, "", "", "", "", "twin-source-note", 20, 0], ["text", "text", "uuid", "text", "text", "text", "text", "text", "integer", "integer"]);
    const winningSha = createHash("sha256").update(Buffer.from("later time smaller id\n", "utf8")).digest("hex");
    const tied = await rpc(
      db,
      EDITOR,
      "admin_save_tutor_knowledge_draft",
      [null, "NG", "wassce", MATHS, "shs", "en", "tied-time-note", "teaching_explanation", "Synthetic client note, not a downloaded curriculum", null, null, sharedBody, null],
      ["uuid", "text", "text", "uuid", "text", "text", "text", "text", "text", "text", "text", "jsonb", "text"],
    );
    const tiedBodies = {
      "05500000-0000-4000-8000-000000000030": { body: "older same time\n", at: "2026-01-01T00:00:00Z" },
      "05500000-0000-4000-8000-000000000040": { body: "newer same time\n", at: "2026-01-01T00:00:00Z" },
    };
    if (tied.ok) {
      for (const [id, file] of Object.entries(tiedBodies)) {
        const bytes = Buffer.from(file.body, "utf8");
        await db.query(
          `insert into public.tutor_knowledge_originals
            (id, created_by, source_id, filename, mime_type, byte_size, content_sha256, original_bytes, created_at)
           values ($1, $2, $3, 'tied.txt', 'text/plain', $4, $5, $6, $7)`,
          [id, EDITOR, tied.data.sourceId, bytes.length, createHash("sha256").update(bytes).digest("hex"), bytes, file.at],
        );
      }
    }
    const tiedList = await rpc(db, VIEWER, "admin_list_tutor_knowledge", ["", "", null, "", "", "", "", "tied-time-note", 20, 0], ["text", "text", "uuid", "text", "text", "text", "text", "text", "integer", "integer"]);
    const tiedSha = createHash("sha256").update(Buffer.from("newer same time\n", "utf8")).digest("hex");
    check(
      "the latest original is the newest time, then the greatest id",
      twin.ok && twinList.ok && twinList.data.total === 1 && twinList.data.items[0].originalId === "05500000-0000-4000-8000-000000000001" && twinList.data.items[0].originalSha256 === winningSha && tied.ok && tiedList.ok && tiedList.data.total === 1 && tiedList.data.items[0].originalId === "05500000-0000-4000-8000-000000000040" && tiedList.data.items[0].originalSha256 === tiedSha,
      JSON.stringify({ twin: twinList.data || twinList.error || twin.error, tied: tiedList.data || tiedList.error || tied.error }),
    );

    const sections = JSON.stringify([
      { sectionLabel: "Leaves", pageStart: 2, pageEnd: 3, bodyText: "Plants make food using light in their leaves. ALPHAMARKER is a synthetic marker." },
      { sectionLabel: "Roots", pageStart: null, pageEnd: null, bodyText: "Roots take in water. NOPAGE is the unnumbered section." },
    ]);
    const draft = await rpc(
      db,
      EDITOR,
      "admin_save_tutor_knowledge_draft",
      [null, "GH", "wassce", MATHS, "shs", "en", "Synthetic plant note", "teaching_explanation", "Synthetic client note, not a downloaded curriculum", null, null, sections, null],
      ["uuid", "text", "text", "uuid", "text", "text", "text", "text", "text", "text", "text", "jsonb", "text"],
    );
    check("the first draft save uses no revision", draft.ok && draft.data.status === "draft" && /^[a-f0-9]{64}$/.test(draft.data.contentSha256), JSON.stringify(draft.data || draft.error));
    const linked = await rpc(db, EDITOR, "admin_link_tutor_original", [staged.data.originalId, draft.data.sourceId], ["uuid", "uuid"]);
    check("the original file links to the source", linked.ok && linked.data.sourceId === draft.data.sourceId, JSON.stringify(linked.data || linked.error));
    const loaded = await rpc(db, EDITOR, "admin_read_tutor_knowledge_version", [draft.data.versionId], ["uuid"]);
    check(
      "reload keeps the blank page and the saved revision",
      loaded.ok && loaded.data.contentSha256 === draft.data.contentSha256 && loaded.data.sections[1].pageStart === null && loaded.data.sections[1].pageEnd === null && loaded.data.sections[0].pageStart === 2,
      JSON.stringify(loaded.data || loaded.error),
    );
    const editorTwo = await rpc(
      db,
      EDITOR,
      "admin_save_tutor_knowledge_draft",
      [draft.data.sourceId, "GH", "wassce", MATHS, "shs", "en", "Synthetic plant note", "teaching_explanation", "Synthetic client note, not a downloaded curriculum", "Second staff note", null, sections, draft.data.contentSha256],
      ["uuid", "text", "text", "uuid", "text", "text", "text", "text", "text", "text", "text", "jsonb", "text"],
    );
    const staleAfter = await rpc(
      db,
      PUBLISHER,
      "admin_save_tutor_knowledge_draft",
      [draft.data.sourceId, "GH", "wassce", MATHS, "shs", "en", "Synthetic plant note", "teaching_explanation", "Synthetic client note, not a downloaded curriculum", null, null, JSON.stringify([{ sectionLabel: "Leaves", pageStart: 2, pageEnd: 3, bodyText: "STALEWRITE must not land." }]), draft.data.contentSha256],
      ["uuid", "text", "text", "uuid", "text", "text", "text", "text", "text", "text", "text", "jsonb", "text"],
    );
    check("a second editor can save the loaded revision", editorTwo.ok && editorTwo.data.contentSha256 !== draft.data.contentSha256, JSON.stringify(editorTwo.data || editorTwo.error));
    check("a stale draft save is refused", !staleAfter.ok && String(staleAfter.error).includes("TUTOR_STALE"), JSON.stringify(staleAfter));
    const afterStale = await rpc(db, VIEWER, "admin_read_tutor_knowledge_version", [draft.data.versionId], ["uuid"]);
    check(
      "the stale save did not replace the draft",
      afterStale.ok && afterStale.data.sections[0].bodyText.includes("ALPHAMARKER") && !JSON.stringify(afterStale.data).includes("STALEWRITE"),
      JSON.stringify(afterStale.data || afterStale.error),
    );
    const staleApprove = await rpc(db, PUBLISHER, "admin_approve_tutor_knowledge_version", [draft.data.versionId, draft.data.contentSha256], ["uuid", "text"]);
    check("approval of the old revision is refused", !staleApprove.ok && String(staleApprove.error).includes("TUTOR_STALE"), JSON.stringify(staleApprove));
    const approved = await rpc(db, PUBLISHER, "admin_approve_tutor_knowledge_version", [draft.data.versionId, editorTwo.data.contentSha256], ["uuid", "text"]);
    check("approval of the displayed revision succeeds", approved.ok && approved.data.status === "approved", JSON.stringify(approved.data || approved.error));
    const rewritten = await db.query("update public.tutor_knowledge_sections set body_text = 'rewritten approved text' where version_id = $1", [draft.data.versionId]).then(() => ({ ok: true })).catch((error) => ({ ok: false, error: error.message }));
    check("approved text cannot be overwritten", !rewritten.ok && rewritten.error.includes("TUTOR_IMMUTABLE"), JSON.stringify(rewritten));

    const correction = await rpc(
      db,
      EDITOR,
      "admin_save_tutor_knowledge_draft",
      [draft.data.sourceId, "GH", "wassce", MATHS, "shs", "en", "Synthetic plant note", "teaching_explanation", "Synthetic client note, not a downloaded curriculum", null, null, JSON.stringify([{ sectionLabel: "Leaves", pageStart: 2, pageEnd: 3, bodyText: "CORRECTIONMARKER is a new draft." }]), null],
      ["uuid", "text", "text", "uuid", "text", "text", "text", "text", "text", "text", "text", "jsonb", "text"],
    );
    const approvedStill = await rpc(db, VIEWER, "admin_read_tutor_knowledge_version", [draft.data.versionId], ["uuid"]);
    check(
      "a correction is a new draft and the approved text stays",
      correction.ok && correction.data.versionNumber === 2 && correction.data.versionId !== draft.data.versionId && approvedStill.data.sections[0].bodyText.includes("ALPHAMARKER") && !approvedStill.data.sections[0].bodyText.includes("CORRECTIONMARKER"),
      JSON.stringify({ correction: correction.data || correction.error, approvedStill: approvedStill.data }),
    );
    const preview = await rpc(db, VIEWER, "admin_list_approved_tutor_sections", ["GH", "wassce", MATHS, "shs", "en"], ["text", "text", "uuid", "text", "text"]);
    const previewText = JSON.stringify(preview.data);
    check(
      "the retrieval preview sees only the approved passage",
      preview.ok && previewText.includes("ALPHAMARKER") && !previewText.includes("CORRECTIONMARKER") && !previewText.includes("STAFF"),
      previewText,
    );
    const flows = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/desk-flow.ts")).href);
    const { extractTutorPlainText } = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/extract.ts")).href);
    const { tutorReloadSections } = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/desk-state.ts")).href);
    async function appRpc(userId) {
      return async (fn, args) => {
        const keys = Object.keys(args);
        const values = keys.map((key) => (args[key] !== null && typeof args[key] === "object" ? JSON.stringify(args[key]) : args[key]));
        const assignments = keys.map((key, index) => {
          const cast = key === "p_sections" ? "jsonb" : /_id$/.test(key) ? "uuid" : "text";
          return `${key} := $${index + 1}::${cast}`;
        });
        const out = await as(db, userId, `select public.${fn}(${assignments.join(", ")}) as value`, values);
        return out.ok ? { data: out.rows[0].value, error: null } : { data: null, error: { message: String(out.error) } };
      };
    }
    let previewCalls = 0;
    const searched = await flows.previewTutorDeskFlow(async (fn, args) => {
      previewCalls += 1;
      return appRpc(VIEWER).then((call) => call(fn, args));
    }, {
      countryCode: "GH",
      curriculumCode: "wassce",
      subjectId: MATHS,
      levelCode: "shs",
      languageCode: "en",
      versionNumber: null,
      purpose: "teaching",
      query: "ALPHAMARKER",
    });
    check(
      "Test source search through the application flow returns the approved passage",
      searched.status === "ok" && searched.approvedCount > 0 && searched.preview.answer === null && searched.preview.passages.some((passage) => passage.text.includes("ALPHAMARKER") && passage.documentTitle === "Synthetic plant note"),
      JSON.stringify(searched),
    );
    const drainSections = JSON.stringify([
      { sectionLabel: "Drains", pageStart: 4, pageEnd: 5, bodyText: "Rainwater pools when blocked drains stay closed." },
      { sectionLabel: "Accidental", pageStart: null, pageEnd: null, bodyText: "ACCIDENTAL SECTION should not remain." },
    ]);
    const drainDraft = await rpc(
      db,
      EDITOR,
      "admin_save_tutor_knowledge_draft",
      [null, "GH", "wassce", MATHS, "shs", "en", "Synthetic drain note", "teaching_explanation", "Synthetic client note, not a downloaded curriculum", null, null, drainSections, null],
      ["uuid", "text", "text", "uuid", "text", "text", "text", "text", "text", "text", "text", "jsonb", "text"],
    );
    const drainBeforeApproval = await flows.previewTutorDeskFlow(await appRpc(VIEWER), {
      countryCode: "GH",
      curriculumCode: "wassce",
      subjectId: MATHS,
      levelCode: "shs",
      languageCode: "en",
      resourceKind: "teaching_explanation",
      versionNumber: null,
      purpose: "teaching",
      query: "blocked drains",
    });
    check(
      "a draft containing blocked drains is not returned as approved content",
      drainDraft.ok && drainBeforeApproval.status === "ok" && !JSON.stringify(drainBeforeApproval).includes("blocked drains"),
      JSON.stringify(drainBeforeApproval),
    );
    const drainSaved = await rpc(
      db,
      EDITOR,
      "admin_save_tutor_knowledge_draft",
      [drainDraft.data.sourceId, "GH", "wassce", MATHS, "shs", "en", "Synthetic drain note", "teaching_explanation", "Synthetic client note, not a downloaded curriculum", null, null, JSON.stringify([{ sectionLabel: "Drains", pageStart: 4, pageEnd: 5, bodyText: "Rainwater pools when blocked drains stay closed." }]), drainDraft.data.contentSha256],
      ["uuid", "text", "text", "uuid", "text", "text", "text", "text", "text", "text", "text", "jsonb", "text"],
    );
    const drainRead = await rpc(db, VIEWER, "admin_read_tutor_knowledge_version", [drainSaved.data?.versionId], ["uuid"]);
    check(
      "saving a removed section changes the revision and keeps the remaining page reference",
      drainSaved.ok && drainSaved.data.contentSha256 !== drainDraft.data.contentSha256 && drainRead.ok && drainRead.data.sections.length === 1 && drainRead.data.sections[0].pageStart === 4 && drainRead.data.sections[0].pageEnd === 5 && !JSON.stringify(drainRead.data).includes("ACCIDENTAL"),
      JSON.stringify({ saved: drainSaved.data || drainSaved.error, read: drainRead.data || drainRead.error }),
    );
    const drainApproved = await rpc(db, PUBLISHER, "admin_approve_tutor_knowledge_version", [drainSaved.data.versionId, drainSaved.data.contentSha256], ["uuid", "text"]);
    const syllabus = await rpc(
      db,
      EDITOR,
      "admin_save_tutor_knowledge_draft",
      [null, "GH", "wassce", MATHS, "shs", "en", "Synthetic syllabus drain", "syllabus_objective", "Synthetic client note, not a downloaded curriculum", null, null, JSON.stringify([{ sectionLabel: "Syllabus", pageStart: 9, pageEnd: 9, bodyText: "blocked drains appear only in the syllabus note." }]), null],
      ["uuid", "text", "text", "uuid", "text", "text", "text", "text", "text", "text", "text", "jsonb", "text"],
    );
    const syllabusApproved = syllabus.ok ? await rpc(db, PUBLISHER, "admin_approve_tutor_knowledge_version", [syllabus.data.versionId, syllabus.data.contentSha256], ["uuid", "text"]) : syllabus;
    const drainSearch = await flows.previewTutorDeskFlow(await appRpc(VIEWER), {
      countryCode: "GH",
      curriculumCode: "wassce",
      subjectId: MATHS,
      levelCode: "shs",
      languageCode: "en",
      resourceKind: "teaching_explanation",
      versionNumber: null,
      purpose: "teaching",
      query: "blocked drains",
    });
    const drainHit = drainSearch.status === "ok" ? drainSearch.preview.passages.find((passage) => passage.text.includes("blocked drains")) : null;
    check(
      "approved search for blocked drains uses the saved teaching scope and its page reference",
      drainApproved.ok && syllabusApproved.ok && drainSearch.status === "ok" && drainHit?.documentTitle === "Synthetic drain note" && drainHit.pageStart === 4 && drainHit.pageEnd === 5 && !drainSearch.preview.passages.some((passage) => passage.text.includes("syllabus note")) && drainSearch.preview.answer === null,
      JSON.stringify(drainSearch),
    );
    const drainMiss = await flows.previewTutorDeskFlow(await appRpc(VIEWER), {
      countryCode: "GH",
      curriculumCode: "wassce",
      subjectId: MATHS,
      levelCode: "shs",
      languageCode: "en",
      resourceKind: "teaching_explanation",
      versionNumber: null,
      purpose: "teaching",
      query: "zzzzunique",
    });
    check(
      "a query with no shared words reports no passages while approved content still exists",
      drainMiss.status === "ok" && drainMiss.approvedCount > 0 && drainMiss.preview.passages.length === 0,
      JSON.stringify(drainMiss),
    );
    const logged = [];
    const originalError = console.error;
    console.error = (...args) => {
      logged.push(args.map((item) => String(item)).join(" "));
    };
    let failedSearch;
    try {
      failedSearch = await flows.previewTutorDeskFlow(async () => ({ data: null, error: { message: "TUTOR_UNAVAILABLE connection reset" } }), {
        countryCode: "GH",
        curriculumCode: "wassce",
        subjectId: MATHS,
        levelCode: "shs",
        languageCode: "en",
        resourceKind: "teaching_explanation",
        versionNumber: null,
        purpose: "teaching",
        query: "blocked drains",
      });
    } finally {
      console.error = originalError;
    }
    check(
      "a search failure is returned and logged without the query text",
      failedSearch.status === "error" && failedSearch.code !== "ok" && logged.some((line) => line.includes("TUTOR_UNAVAILABLE")) && logged.every((line) => !line.includes("blocked drains")),
      JSON.stringify({ failedSearch, logged }),
    );
    const drainWithdrawn = drainSaved.ok
      ? await rpc(db, PUBLISHER, "admin_withdraw_tutor_knowledge_version", [drainSaved.data.versionId, "Synthetic withdrawal for the drain check"], ["uuid", "text"])
      : { ok: false };
    const syllabusWithdrawn = syllabus.ok
      ? await rpc(db, PUBLISHER, "admin_withdraw_tutor_knowledge_version", [syllabus.data.versionId, "Synthetic withdrawal for the syllabus check"], ["uuid", "text"])
      : { ok: false };
    check("the synthetic search sources are withdrawn after the check", drainWithdrawn.ok && syllabusWithdrawn.ok, JSON.stringify({ drainWithdrawn, syllabusWithdrawn }));
    const withdrawn = await rpc(db, PUBLISHER, "admin_withdraw_tutor_knowledge_version", [draft.data.versionId, "Synthetic withdrawal for the desk check"], ["uuid", "text"]);
    check("a publisher can withdraw the approved version", withdrawn.ok && withdrawn.data.status === "withdrawn", JSON.stringify(withdrawn.data || withdrawn.error));
    const bytesAfter = await db.query("select convert_from(original_bytes, 'UTF8') as text from public.tutor_knowledge_originals where id = $1", [staged.data.originalId]);
    check("withdrawal does not alter the original file", bytesAfter.rows[0].text === FILE, bytesAfter.rows[0].text);
    const byteEdit = await db.query("update public.tutor_knowledge_originals set original_bytes = 'changed' where id = $1", [staged.data.originalId]).then(() => ({ ok: true })).catch((error) => ({ ok: false, error: error.message }));
    check("the original bytes cannot be replaced", !byteEdit.ok && byteEdit.error.includes("TUTOR_IMMUTABLE"), JSON.stringify(byteEdit));
    const studentRead = await rpc(db, ADA, "admin_read_tutor_original", [staged.data.originalId], ["uuid"]);
    check("a student cannot read the original file", !studentRead.ok && String(studentRead.error).includes("TUTOR_FORBIDDEN"), JSON.stringify(studentRead));

    const audits = await db.query(
      `select action, metadata::text as metadata from public.admin_audit_logs
       where action in ('stage_tutor_knowledge_original', 'link_tutor_knowledge_original', 'approve_tutor_knowledge_version', 'withdraw_tutor_knowledge_version')`,
    );
    const actions = new Set(audits.rows.map((row) => row.action));
    check(
      "staging, linking, approval and withdrawal are audited without the file text",
      actions.has("stage_tutor_knowledge_original") && actions.has("link_tutor_knowledge_original") && actions.has("approve_tutor_knowledge_version") && actions.has("withdraw_tutor_knowledge_version") && audits.rows.every((row) => !row.metadata.includes("ALPHAMARKER")),
      JSON.stringify([...actions]),
    );

    const incompleteHex = Buffer.from("Incomplete tutor note.\n", "utf8").toString("hex");
    const incomplete = await rpc(db, EDITOR, "admin_stage_tutor_original", ["incomplete.txt", incompleteHex], ["text", "text"]);
    const workspace = await rpc(
      db,
      EDITOR,
      "admin_save_tutor_workspace",
      [incomplete.data?.originalId ?? null, "Incomplete note", null, null, null, null, null, null, null, null, null, JSON.stringify([{ sectionLabel: "", pageStart: null, pageEnd: null, bodyText: "Incomplete tutor note." }]), null],
      ["uuid", "text", "uuid", "text", "text", "text", "text", "text", "text", "text", "text", "jsonb", "text"],
    );
    const workspaceRow = incomplete.ok
      ? await db.query("select country_code, subject_id, provenance_label from public.tutor_knowledge_workspaces where original_id = $1", [incomplete.data.originalId])
      : { rows: [] };
    check(
      "an incomplete draft is stored without a country, subject or invented provenance",
      incomplete.ok && workspace.ok && workspace.data.stored === "workspace" && workspaceRow.rows[0]?.country_code === null && workspaceRow.rows[0]?.subject_id === null && workspaceRow.rows[0]?.provenance_label === null,
      JSON.stringify({ incomplete, workspace, workspaceRow: workspaceRow.rows[0] }),
    );
    const staleWorkspace = await rpc(
      db,
      EDITOR,
      "admin_save_tutor_workspace",
      [incomplete.data?.originalId ?? null, "Incomplete note", null, null, null, null, null, null, null, null, null, "[]", null],
      ["uuid", "text", "uuid", "text", "text", "text", "text", "text", "text", "text", "text", "jsonb", "text"],
    );
    check("a repeated incomplete save without the stored revision is refused", !staleWorkspace.ok && String(staleWorkspace.error).includes("TUTOR_STALE"), JSON.stringify(staleWorkspace));
    const reloaded = await rpc(db, VIEWER, "admin_read_tutor_workspace", [incomplete.data?.originalId ?? null], ["uuid"]);
    check(
      "reloading an incomplete draft returns the same title, text and revision",
      reloaded.ok && reloaded.data?.documentTitle === "Incomplete note" && reloaded.data?.contentSha256 === workspace.data?.contentSha256 && reloaded.data?.sections?.[0]?.bodyText === "Incomplete tutor note." && reloaded.data?.countryCode === null && reloaded.data?.subjectId === null && reloaded.data?.provenanceLabel === null,
      JSON.stringify(reloaded.data || reloaded.error),
    );
    const viewerSave = await rpc(
      db,
      VIEWER,
      "admin_save_tutor_workspace",
      [incomplete.data?.originalId ?? null, "Viewer overwrite", null, null, null, null, null, null, null, null, null, "[]", null],
      ["uuid", "text", "uuid", "text", "text", "text", "text", "text", "text", "text", "text", "jsonb", "text"],
    );
    check("a viewer cannot save an incomplete draft", !viewerSave.ok && String(viewerSave.error).includes("TUTOR_FORBIDDEN"), JSON.stringify(viewerSave));
    const replacementHex = Buffer.from("Replacement note.\n", "utf8").toString("hex");
    const replaced = await rpc(
      db,
      EDITOR,
      "admin_replace_unlinked_tutor_original",
      [incomplete.data?.originalId ?? null, "replacement.md", replacementHex],
      ["uuid", "text", "text"],
    );
    const oldGone = await db.query("select count(*)::int as count from public.tutor_knowledge_originals where id = $1", [incomplete.data?.originalId ?? null]);
    const moved = replaced.ok ? await rpc(db, VIEWER, "admin_read_tutor_workspace", [replaced.data.originalId], ["uuid"]) : { ok: false, data: null };
    const newBytes = replaced.ok
      ? await db.query("select convert_from(original_bytes, 'UTF8') as text from public.tutor_knowledge_originals where id = $1", [replaced.data.originalId])
      : { rows: [] };
    check(
      "replacing an unlinked file keeps the title, clears the old extraction and changes the revision",
      replaced.ok && oldGone.rows[0].count === 0 && moved.ok && moved.data?.documentTitle === "Incomplete note" && moved.data?.contentSha256 !== workspace.data?.contentSha256 && moved.data?.extractionReviewed === false && Array.isArray(moved.data?.sections) && moved.data.sections.length === 0 && !JSON.stringify(moved.data).includes("Incomplete tutor note") && newBytes.rows[0]?.text === "Replacement note.\n",
      JSON.stringify({ replaced, oldGone: oldGone.rows[0], moved: moved.data }),
    );
    const reloadedSections = tutorReloadSections({
      workspace: moved.ok ? { extractionReviewed: moved.data.extractionReviewed === true, sections: moved.data.sections } : null,
      extracted: extractTutorPlainText(newBytes.rows[0]?.text ?? "").sections,
    });
    check(
      "reloading the replacement shows the new file text",
      reloadedSections.some((section) => section.bodyText.includes("Replacement note")) && !reloadedSections.some((section) => section.bodyText.includes("Incomplete tutor note")),
      JSON.stringify(reloadedSections),
    );
    const linkedReplace = await rpc(
      db,
      EDITOR,
      "admin_replace_unlinked_tutor_original",
      [staged.data.originalId, "overwrite.txt", replacementHex],
      ["uuid", "text", "text"],
    );
    const linkedBytes = await db.query("select convert_from(original_bytes, 'UTF8') as text from public.tutor_knowledge_originals where id = $1", [staged.data.originalId]);
    check(
      "replacing a preserved original is refused and its bytes stay",
      !linkedReplace.ok && String(linkedReplace.error).includes("TUTOR_PROTECTED") && linkedBytes.rows[0]?.text === FILE,
      JSON.stringify({ linkedReplace, text: linkedBytes.rows[0]?.text }),
    );
    const emptyPreview = await rpc(db, VIEWER, "admin_list_approved_tutor_sections", ["GH", "wassce", MATHS, "shs", "en"], ["text", "text", "uuid", "text", "text"]);
    check(
      "a scope with no approved content returns an empty list",
      emptyPreview.ok && Array.isArray(emptyPreview.data?.sections) && emptyPreview.data.sections.length === 0,
      JSON.stringify(emptyPreview.data || emptyPreview.error),
    );
    const removed = await rpc(db, EDITOR, "admin_delete_unlinked_tutor_original", [replaced.data?.originalId ?? null], ["uuid"]);
    const removedAgain = await rpc(db, EDITOR, "admin_delete_unlinked_tutor_original", [replaced.data?.originalId ?? null], ["uuid"]);
    const gone = await db.query("select count(*)::int as count from public.tutor_knowledge_originals where id = $1", [replaced.data?.originalId ?? null]);
    check(
      "deleting an unlinked file once removes it and a repeat does not invent an error",
      removed.ok && removed.data.outcome === "deleted" && removedAgain.ok && removedAgain.data.outcome === "already_removed" && gone.rows[0].count === 0,
      JSON.stringify({ removed, removedAgain, gone: gone.rows[0] }),
    );
    const protectedDelete = await rpc(db, EDITOR, "admin_delete_tutor_draft_source", [draft.data.sourceId], ["uuid"]);
    const stillThere = await db.query("select status from public.tutor_knowledge_versions where id = $1", [draft.data.versionId]);
    check(
      "a withdrawn source is not permanently deleted",
      !protectedDelete.ok && String(protectedDelete.error).includes("TUTOR_PROTECTED") && stillThere.rows[0]?.status === "withdrawn",
      JSON.stringify({ protectedDelete, stillThere: stillThere.rows }),
    );
    const disposable = await rpc(
      db,
      EDITOR,
      "admin_save_tutor_knowledge_draft",
      [null, "SL", "wassce", MATHS, "shs", "en", "Disposable draft", "teaching_explanation", "Synthetic client note, not a downloaded curriculum", null, null, JSON.stringify([{ sectionLabel: "Note", pageStart: null, pageEnd: null, bodyText: "A draft that was never approved." }]), null],
      ["uuid", "text", "text", "uuid", "text", "text", "text", "text", "text", "text", "text", "jsonb", "text"],
    );
    const deletedDraft = await rpc(db, EDITOR, "admin_delete_tutor_draft_source", [disposable.data?.sourceId ?? null], ["uuid"]);
    const draftGone = await db.query("select count(*)::int as count from public.tutor_knowledge_sources where id = $1", [disposable.data?.sourceId ?? null]);
    check(
      "a draft that was never approved can be deleted with its sections",
      disposable.ok && deletedDraft.ok && deletedDraft.data.outcome === "deleted" && draftGone.rows[0].count === 0,
      JSON.stringify({ disposable, deletedDraft, draftGone: draftGone.rows[0] }),
    );
    const directDelete = await db.query("delete from public.tutor_knowledge_originals where id = $1", [staged.data.originalId]).then(() => ({ ok: true })).catch((error) => ({ ok: false, error: error.message }));
    check("a direct delete of a preserved original is still refused", !directDelete.ok && directDelete.error.includes("TUTOR_IMMUTABLE"), JSON.stringify(directDelete));

    const raced = await rpc(
      db,
      EDITOR,
      "admin_save_tutor_knowledge_draft",
      [null, "GM", "wassce", MATHS, "shs", "en", "Race draft", "teaching_explanation", "Synthetic client note, not a downloaded curriculum", null, null, JSON.stringify([{ sectionLabel: "Note", pageStart: null, pageEnd: null, bodyText: "A draft held while another session approves it." }]), null],
      ["uuid", "text", "text", "uuid", "text", "text", "text", "text", "text", "text", "text", "jsonb", "text"],
    );
    const viewerDelete = await rpc(db, VIEWER, "admin_delete_tutor_draft_source", [raced.data?.sourceId ?? null], ["uuid"]);
    check("a viewer cannot delete a draft source", raced.ok && !viewerDelete.ok && String(viewerDelete.error).includes("TUTOR_FORBIDDEN"), JSON.stringify(viewerDelete));
    const locker = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_054" });
    await locker.connect();
    let busyDelete = { ok: false, error: "lock was not taken" };
    try {
      await locker.query("begin");
      await locker.query("select id from public.tutor_knowledge_sources where id = $1 for update", [raced.data?.sourceId ?? null]);
      busyDelete = await rpc(db, EDITOR, "admin_delete_tutor_draft_source", [raced.data?.sourceId ?? null], ["uuid"]);
    } finally {
      await locker.query("rollback").catch(() => undefined);
      await locker.end().catch(() => undefined);
    }
    const stillRaced = await db.query("select count(*)::int as count from public.tutor_knowledge_sources where id = $1", [raced.data?.sourceId ?? null]);
    check(
      "a delete waiting on a lock stops as busy and keeps the draft",
      raced.ok && !busyDelete.ok && String(busyDelete.error).includes("TUTOR_BUSY") && stillRaced.rows[0].count === 1,
      JSON.stringify({ busyDelete, stillRaced: stillRaced.rows[0] }),
    );
    const discard = await db.query(
      `select count(*)::int as count from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'admin_discard_tutor_workspace'`,
    );
    check("workspace cleanup is not a separate public function", discard.rows[0].count === 0, JSON.stringify(discard.rows[0]));

    const convertHex = Buffer.from("Convert this note.\n", "utf8").toString("hex");
    const convertFile = await rpc(db, EDITOR, "admin_stage_tutor_original", ["convert.txt", convertHex], ["text", "text"]);
    const convertSection = [{ sectionLabel: "Note", pageStart: null, pageEnd: null, bodyText: "First reviewed text." }];
    const convertInput = {
      originalId: convertFile.data?.originalId ?? null,
      documentTitle: "Convert draft",
      subjectId: null,
      resourceKind: null,
      countryCode: null,
      curriculumCode: null,
      levelCode: null,
      languageCode: null,
      provenanceLabel: null,
      provenanceNote: null,
      sourceUri: null,
      sections: convertSection,
      expectedRevision: null,
    };
    const convertSaved = convertFile.ok ? await flows.saveTutorWorkspaceFlow(await appRpc(EDITOR), convertInput) : { status: "error" };
    const convertRead = convertSaved.status === "ok"
      ? await rpc(db, VIEWER, "admin_read_tutor_workspace", [convertFile.data.originalId], ["uuid"])
      : { ok: false, data: null };
    check(
      "Save through the application flow stores the incomplete draft and the same revision",
      convertSaved.status === "ok" && convertRead.ok && convertRead.data?.documentTitle === "Convert draft" && convertRead.data?.contentSha256 === convertSaved.contentSha256 && convertRead.data?.countryCode === null && convertRead.data?.sections?.[0]?.bodyText === "First reviewed text." && convertRead.data?.extractionReviewed === true,
      JSON.stringify({ convertSaved, convertRead: convertRead.data }),
    );
    const newerInput = { ...convertInput, sections: [{ sectionLabel: "Note", pageStart: null, pageEnd: null, bodyText: "Newer editor text." }], expectedRevision: convertSaved.contentSha256 ?? null };
    const newerSaved = await flows.saveTutorWorkspaceFlow(await appRpc(EDITOR), newerInput);
    const staleConvert = await flows.convertTutorWorkspaceFlow(await appRpc(EDITOR), {
      sourceId: null,
      countryCode: "BJ",
      curriculumCode: "wassce",
      subjectId: MATHS,
      levelCode: "shs",
      languageCode: "en",
      documentTitle: "Convert draft",
      resourceKind: "teaching_explanation",
      provenanceLabel: "Synthetic client note, not a downloaded curriculum",
      provenanceNote: null,
      sourceUri: null,
      sections: convertSection,
      expectedRevision: convertSaved.contentSha256 ?? null,
    }, convertFile.data?.originalId ?? "");
    const afterStaleConvert = await rpc(db, VIEWER, "admin_read_tutor_workspace", [convertFile.data?.originalId ?? null], ["uuid"]);
    const staleSource = await db.query("select count(*)::int as count from public.tutor_knowledge_sources where document_title = 'Convert draft'");
    check(
      "a conversion of the old revision is refused and the newer text stays",
      newerSaved.status === "ok" && staleConvert.status === "error" && staleConvert.code === "stale" && afterStaleConvert.data?.sections?.[0]?.bodyText === "Newer editor text." && afterStaleConvert.data?.contentSha256 === newerSaved.contentSha256 && staleSource.rows[0].count === 0,
      JSON.stringify({ newerSaved, staleConvert, afterStaleConvert: afterStaleConvert.data, staleSource: staleSource.rows[0] }),
    );
    const unreviewed = await db.query(
      "update public.tutor_knowledge_workspaces set extraction_reviewed = false where original_id = $1",
      [convertFile.data?.originalId ?? null],
    ).then(() => ({ ok: true })).catch((error) => ({ ok: false, error: error.message }));
    const blockedConvert = await rpc(
      db,
      EDITOR,
      "admin_convert_tutor_workspace",
      [convertFile.data?.originalId ?? null, "Convert draft", MATHS, "teaching_explanation", "BJ", "wassce", "shs", "en", "Synthetic client note, not a downloaded curriculum", null, null, JSON.stringify([{ sectionLabel: "Note", pageStart: null, pageEnd: null, bodyText: "Newer editor text." }]), newerSaved.contentSha256 ?? null],
      ["uuid", "text", "uuid", "text", "text", "text", "text", "text", "text", "text", "text", "jsonb", "text"],
    );
    await db.query("update public.tutor_knowledge_workspaces set extraction_reviewed = true where original_id = $1", [convertFile.data?.originalId ?? null]);
    const reviewSources = await db.query("select count(*)::int as count from public.tutor_knowledge_sources where document_title = 'Convert draft'");
    check(
      "conversion is refused until the replacement extraction is saved",
      unreviewed.ok && !blockedConvert.ok && String(blockedConvert.error).includes("TUTOR_REVIEW") && reviewSources.rows[0].count === 0,
      JSON.stringify({ blockedConvert, reviewSources: reviewSources.rows[0] }),
    );
    const emptyLabel = await flows.saveTutorWorkspaceFlow(await appRpc(EDITOR), {
      originalId: convertFile.data?.originalId ?? null,
      documentTitle: "Convert draft",
      subjectId: MATHS,
      resourceKind: "teaching_explanation",
      countryCode: "BJ",
      curriculumCode: "wassce",
      levelCode: "shs",
      languageCode: "en",
      provenanceLabel: "Synthetic client note, not a downloaded curriculum",
      provenanceNote: null,
      sourceUri: null,
      sections: [{ sectionLabel: "", pageStart: null, pageEnd: null, bodyText: "Label missing on purpose." }],
      expectedRevision: newerSaved.contentSha256 ?? null,
    });
    const failedConvert = emptyLabel.status === "ok"
      ? await rpc(
        db,
        EDITOR,
        "admin_convert_tutor_workspace",
        [convertFile.data.originalId, "Convert draft", MATHS, "teaching_explanation", "BJ", "wassce", "shs", "en", "Synthetic client note, not a downloaded curriculum", null, null, JSON.stringify([{ sectionLabel: "", pageStart: null, pageEnd: null, bodyText: "Label missing on purpose." }]), emptyLabel.contentSha256],
        ["uuid", "text", "uuid", "text", "text", "text", "text", "text", "text", "text", "text", "jsonb", "text"],
      )
      : { ok: false, error: "save failed" };
    const failedLink = await db.query("select source_id from public.tutor_knowledge_originals where id = $1", [convertFile.data?.originalId ?? null]);
    const failedWorkspace = await rpc(db, VIEWER, "admin_read_tutor_workspace", [convertFile.data?.originalId ?? null], ["uuid"]);
    const failedSources = await db.query("select count(*)::int as count from public.tutor_knowledge_sources where document_title = 'Convert draft'");
    check(
      "a failed conversion leaves the file unlinked and the draft in place",
      emptyLabel.status === "ok" && !failedConvert.ok && String(failedConvert.error).includes("TUTOR_INVALID") && failedLink.rows[0]?.source_id === null && failedWorkspace.data?.sections?.[0]?.bodyText === "Label missing on purpose." && failedSources.rows[0].count === 0,
      JSON.stringify({ emptyLabel, failedConvert, failedLink: failedLink.rows[0], failedWorkspace: failedWorkspace.data }),
    );
    const readySave = await flows.saveTutorWorkspaceFlow(await appRpc(EDITOR), {
      originalId: convertFile.data.originalId,
      documentTitle: "Convert draft",
      subjectId: MATHS,
      resourceKind: "teaching_explanation",
      countryCode: "BJ",
      curriculumCode: "wassce",
      levelCode: "shs",
      languageCode: "en",
      provenanceLabel: "Synthetic client note, not a downloaded curriculum",
      provenanceNote: null,
      sourceUri: null,
      sections: [{ sectionLabel: "Note", pageStart: null, pageEnd: null, bodyText: "Ready for conversion." }],
      expectedRevision: emptyLabel.contentSha256 ?? null,
    });
    const converted = readySave.status === "ok"
      ? await flows.convertTutorWorkspaceFlow(await appRpc(EDITOR), {
        sourceId: null,
        countryCode: "BJ",
        curriculumCode: "wassce",
        subjectId: MATHS,
        levelCode: "shs",
        languageCode: "en",
        documentTitle: "Convert draft",
        resourceKind: "teaching_explanation",
        provenanceLabel: "Synthetic client note, not a downloaded curriculum",
        provenanceNote: null,
        sourceUri: null,
        sections: [{ sectionLabel: "Note", pageStart: null, pageEnd: null, bodyText: "Ready for conversion." }],
        expectedRevision: readySave.contentSha256,
      }, convertFile.data.originalId)
      : { status: "error", code: "save" };
    const convertedLink = await db.query("select source_id from public.tutor_knowledge_originals where id = $1", [convertFile.data?.originalId ?? null]);
    const convertedWorkspace = await rpc(db, VIEWER, "admin_read_tutor_workspace", [convertFile.data?.originalId ?? null], ["uuid"]);
    const convertedBody = converted.status === "ok"
      ? await db.query("select body_text from public.tutor_knowledge_sections where version_id = $1", [converted.versionId])
      : { rows: [] };
    check(
      "retrying conversion after the reviewed save links one draft and removes the workspace",
      converted.status === "ok" && converted.linked === true && convertedLink.rows[0]?.source_id === converted.sourceId && convertedWorkspace.data === null && convertedBody.rows[0]?.body_text === "Ready for conversion.",
      JSON.stringify({ readySave, converted, convertedLink: convertedLink.rows[0], convertedWorkspace: convertedWorkspace.data, convertedBody: convertedBody.rows[0] }),
    );
    const emptySearch = await flows.previewTutorDeskFlow(await appRpc(VIEWER), {
      countryCode: "BJ",
      curriculumCode: "wassce",
      subjectId: MATHS,
      levelCode: "shs",
      languageCode: "en",
      versionNumber: null,
      purpose: "teaching",
      query: "conversion",
    });
    let invalidCalls = 0;
    const invalidSearch = await flows.previewTutorDeskFlow(async () => {
      invalidCalls += 1;
      return { data: null, error: { message: "should not be called" } };
    }, { countryCode: "BJ", query: "conversion" });
    check(
      "Test source search with no approved content is an empty result, and a missing subject does not call the database",
      emptySearch.status === "ok" && emptySearch.approvedCount === 0 && emptySearch.preview.passages.length === 0 && emptySearch.preview.answer === null && invalidSearch.status === "error" && invalidSearch.code === "invalid" && invalidCalls === 0,
      JSON.stringify({ emptySearch, invalidSearch, invalidCalls }),
    );

    const journeyHex = Buffer.from("--- page 7-8 ---\n# Culvert\nJOURNEYMARKER rain stays in the culvert.\n", "utf8").toString("hex");
    const journeyFile = await rpc(db, EDITOR, "admin_stage_tutor_original", ["journey.txt", journeyHex], ["text", "text"]);
    const journeyOriginal = journeyFile.data?.originalId ?? null;
    const journeyIncomplete = journeyFile.ok
      ? await flows.saveTutorWorkspaceFlow(await appRpc(EDITOR), {
        originalId: journeyOriginal,
        documentTitle: "Journey note",
        subjectId: null,
        resourceKind: null,
        countryCode: null,
        curriculumCode: null,
        levelCode: null,
        languageCode: null,
        provenanceLabel: null,
        provenanceNote: null,
        sourceUri: null,
        sections: [{ sectionLabel: "", pageStart: 7, pageEnd: 8, bodyText: "JOURNEYMARKER rain stays in the culvert." }],
        expectedRevision: null,
      })
      : { status: "error" };
    const journeyUnlinked = await db.query("select source_id from public.tutor_knowledge_originals where id = $1", [journeyOriginal]);
    check(
      "a staged original can be saved incomplete without becoming a source",
      journeyIncomplete.status === "ok" && journeyUnlinked.rows[0]?.source_id === null,
      JSON.stringify({ journeyIncomplete, source: journeyUnlinked.rows[0] }),
    );
    const journeyDraft = {
      sourceId: null,
      documentTitle: "Journey note",
      subjectId: MATHS,
      resourceKind: "teaching_explanation",
      countryCode: "GH",
      curriculumCode: "wassce",
      levelCode: "shs",
      languageCode: "en",
      provenanceLabel: "Synthetic client note, not a downloaded curriculum",
      provenanceNote: null,
      sourceUri: null,
      sections: [{ sectionLabel: "Culvert", pageStart: 7, pageEnd: 8, bodyText: "JOURNEYMARKER rain stays in the culvert." }],
      expectedRevision: journeyIncomplete.contentSha256 ?? null,
    };
    const journeyViewer = await flows.promoteTutorWorkspaceFlow(await appRpc(VIEWER), journeyDraft, journeyOriginal ?? "");
    const journeyDirect = await flows.convertTutorWorkspaceFlow(await appRpc(EDITOR), journeyDraft, journeyOriginal ?? "");
    const journeyWorkspace = await rpc(db, VIEWER, "admin_read_tutor_workspace", [journeyOriginal], ["uuid"]);
    check(
      "a viewer cannot convert the file, and converting the completed form against the incomplete revision is refused",
      journeyViewer.status === "error" && journeyViewer.code === "forbidden" && journeyDirect.status === "error" && journeyDirect.code === "stale" && journeyWorkspace.data?.sections?.[0]?.bodyText?.includes("JOURNEYMARKER") && journeyWorkspace.data?.countryCode === null,
      JSON.stringify({ journeyViewer, journeyDirect, journeyWorkspace: journeyWorkspace.data }),
    );
    const journeyPromoted = await flows.promoteTutorWorkspaceFlow(await appRpc(EDITOR), journeyDraft, journeyOriginal ?? "");
    const journeyRead = journeyPromoted.status === "ok"
      ? await rpc(db, VIEWER, "admin_read_tutor_knowledge_version", [journeyPromoted.versionId], ["uuid"])
      : { ok: false, data: null };
    const journeyLink = await db.query("select source_id from public.tutor_knowledge_originals where id = $1", [journeyOriginal]);
    const journeyWorkspaceGone = await rpc(db, VIEWER, "admin_read_tutor_workspace", [journeyOriginal], ["uuid"]);
    check(
      "completing the saved file converts it and reloads that source draft revision",
      journeyPromoted.status === "ok" && journeyPromoted.linked === true && journeyRead.ok && journeyRead.data?.status === "draft" && journeyRead.data?.contentSha256 === journeyPromoted.contentSha256 && journeyRead.data?.versionId === journeyPromoted.versionId && journeyRead.data?.sections?.[0]?.pageStart === 7 && journeyRead.data?.sections?.[0]?.pageEnd === 8 && journeyRead.data?.sections?.[0]?.sectionLabel === "Culvert" && journeyLink.rows[0]?.source_id === journeyPromoted.sourceId && journeyWorkspaceGone.data === null,
      JSON.stringify({ journeyPromoted, journeyRead: journeyRead.data, journeyLink: journeyLink.rows[0], journeyWorkspaceGone: journeyWorkspaceGone.data }),
    );
    const journeyApproved = journeyPromoted.status === "ok"
      ? await rpc(db, PUBLISHER, "admin_approve_tutor_knowledge_version", [journeyPromoted.versionId, journeyPromoted.contentSha256], ["uuid", "text"])
      : { ok: false };
    const journeySearch = await flows.previewTutorDeskFlow(await appRpc(VIEWER), {
      countryCode: "GH",
      curriculumCode: "wassce",
      subjectId: MATHS,
      levelCode: "shs",
      languageCode: "en",
      resourceKind: "teaching_explanation",
      versionNumber: null,
      purpose: "teaching",
      query: "JOURNEYMARKER",
    });
    const journeyHit = journeySearch.status === "ok" ? journeySearch.preview.passages.find((passage) => passage.text.includes("JOURNEYMARKER")) : null;
    check(
      "approving that reloaded revision makes the section searchable with its real pages",
      journeyApproved.ok && journeyApproved.data?.status === "approved" && journeyHit?.documentTitle === "Journey note" && journeyHit?.sectionLabel === "Culvert" && journeyHit?.pageStart === 7 && journeyHit?.pageEnd === 8,
      JSON.stringify({ journeyApproved, journeyHit, journeySearch }),
    );

    const racedApproved = await rpc(db, PUBLISHER, "admin_approve_tutor_knowledge_version", [raced.data?.versionId ?? null, raced.data?.contentSha256 ?? null], ["uuid", "text"]);
    const deleteAfterApproval = await rpc(db, EDITOR, "admin_delete_tutor_draft_source", [raced.data?.sourceId ?? null], ["uuid"]);
    const racedStatus = await db.query("select status from public.tutor_knowledge_versions where id = $1", [raced.data?.versionId ?? null]);
    check(
      "approving that draft then blocks permanent deletion",
      racedApproved.ok && racedApproved.data.status === "approved" && !deleteAfterApproval.ok && String(deleteAfterApproval.error).includes("TUTOR_PROTECTED") && racedStatus.rows[0]?.status === "approved",
      JSON.stringify({ racedApproved, deleteAfterApproval, racedStatus: racedStatus.rows[0] }),
    );

    const failed = results.filter((ok) => !ok).length;
    console.log(`\n${results.length - failed}/${results.length} checks passed`);
    if (failed) process.exitCode = 1;
  } finally {
    await db.end().catch(() => undefined);
    await postgres.stop();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
