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
const PDF_057 = "20261022100000_057_tutor_pdf_originals.sql";
const CURRICULUM_058 = "20261022120000_058_tutor_curriculum_storage.sql";
const PDF_PAGE_059 = "20261022140000_059_tutor_pdf_page_preview.sql";
const CONTINUE_060 = "20261022160000_060_tutor_curriculum_continuation.sql";
const REUSE_061 = "20261022180000_061_tutor_curriculum_reuse.sql";
const PUBLISHER_062 = "20261022200000_062_tutor_publisher_name.sql";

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
    await replay(db, { skip: [LIST_055, DESK_056, PDF_057, CURRICULUM_058, PDF_PAGE_059, CONTINUE_060, REUSE_061, PUBLISHER_062] });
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
    await applyMigration(db, PDF_057);
    await applyMigration(db, CURRICULUM_058);
    await applyMigration(db, PDF_PAGE_059);
    await applyMigration(db, CONTINUE_060);
    await applyMigration(db, REUSE_061);
    await applyMigration(db, PUBLISHER_062);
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

    const { buildTextPdf } = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/pdf-fixture.ts")).href);
    const { extractTutorPdf } = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/pdf-extract.ts")).href);
    const { commitTutorPdfOriginal } = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/pdf-commit.ts")).href);
    const { tutorPdfExtractionSeal } = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/pdf-seal.ts")).href);
    const pdfSeal = "local-test-seal-not-a-service-credential";
    const pdfBytes = buildTextPdf([
      [
        { text: "Leaves caf\u00e9", x: 72, y: 720 },
        { text: "Right column", x: 320, y: 720 },
      ],
      [{ text: "PDFMARKER holds the second file page.", x: 72, y: 700 }],
    ]);
    const pdfExtracted = await extractTutorPdf(pdfBytes);
    const pdfHex = Buffer.from(pdfBytes).toString("hex");
    const pdfSha = createHash("sha256").update(pdfBytes).digest("hex");
    async function pdfCall(userId, fn, args) {
      const keys = Object.keys(args);
      const values = keys.map((key) => args[key]);
      const casts = keys.map((key) => key.endsWith("_notes") ? "text[]" : key.endsWith("_id") ? "uuid" : "text");
      const out = await rpc(db, userId, fn, values, casts);
      return out.ok ? { data: out.data, error: null } : { data: null, error: { message: String(out.error) } };
    }
    const pdfUnavailable = await rpc(db, EDITOR, "admin_stage_tutor_pdf_original", ["synthetic.pdf", pdfHex, "Forged extraction that is not in the file.", ["layout"], "ab".repeat(32)], ["text", "text", "text", "text[]", "text"]);
    await db.query("insert into public.tutor_pdf_extraction_seal (secret) values ($1)", [pdfSeal]);
    const pdfRealSeal = tutorPdfExtractionSeal(pdfBytes, pdfExtracted.ok ? pdfExtracted.text : "", pdfExtracted.ok ? pdfExtracted.notes : [], pdfSeal);
    const pdfViewer = await rpc(db, VIEWER, "admin_stage_tutor_pdf_original", ["synthetic.pdf", pdfHex, pdfExtracted.ok ? pdfExtracted.text : "", pdfExtracted.ok ? pdfExtracted.notes : [], pdfRealSeal], ["text", "text", "text", "text[]", "text"]);
    const pdfForged = await rpc(db, EDITOR, "admin_stage_tutor_pdf_original", ["synthetic.pdf", pdfHex, "Forged extraction that is not in the file.", ["layout"], pdfRealSeal], ["text", "text", "text", "text[]", "text"]);
    const pdfDirectSeal = await rpc(db, EDITOR, "tutor_pdf_extraction_matches", [pdfSha, "Forged", ["layout"], pdfRealSeal], ["text", "text", "text[]", "text"]);
    const pdfOld = await rpc(db, EDITOR, "admin_stage_tutor_original", ["synthetic.pdf", pdfHex], ["text", "text"]);
    const pdfEmpty = await rpc(db, EDITOR, "admin_stage_tutor_pdf_original", ["synthetic.pdf", pdfHex, "   ", ["layout"], pdfRealSeal], ["text", "text", "text", "text[]", "text"]);
    const pdfStaged = pdfExtracted.ok
      ? await commitTutorPdfOriginal({
        permitted: true,
        filename: "synthetic.pdf",
        bytes: pdfBytes,
        secret: pdfSeal,
        call: (fn, args) => pdfCall(EDITOR, fn, args),
      })
      : { ok: false };
    const pdfRow = pdfStaged.ok
      ? await db.query("select mime_type, content_sha256, encode(original_bytes, 'hex') as hex, extraction_text, extraction_notes, created_by from public.tutor_knowledge_originals where id = $1", [pdfStaged.originalId])
      : { rows: [] };
    const pdfRead = pdfStaged.ok ? await rpc(db, VIEWER, "admin_read_tutor_original", [pdfStaged.originalId], ["uuid"]) : { ok: false, data: null };
    const pdfFrozen = pdfStaged.ok
      ? await db.query("update public.tutor_knowledge_originals set extraction_text = 'changed' where id = $1", [pdfStaged.originalId]).then(() => ({ ok: true })).catch((error) => ({ ok: false, error: error.message }))
      : { ok: true };
    const pdfAudit = pdfStaged.ok
      ? await db.query("select admin_id, metadata::text as metadata from public.admin_audit_logs where entity_id = $1 and action = 'stage_tutor_knowledge_original'", [pdfStaged.originalId])
      : { rows: [] };
    const sealHidden = await as(db, EDITOR, "select secret from public.tutor_pdf_extraction_seal");
    check(
      "a selectable PDF keeps its bytes, stores the server extraction, and refuses a forged or unauthorised stage",
      pdfExtracted.ok && pdfExtracted.notes.includes("layout") && pdfExtracted.sections[1]?.pageStart === 2 && pdfExtracted.text.includes("caf\u00e9") && pdfExtracted.text.includes("PDFMARKER") && !pdfUnavailable.ok && String(pdfUnavailable.error).includes("TUTOR_UNAVAILABLE") && !pdfViewer.ok && String(pdfViewer.error).includes("TUTOR_FORBIDDEN") && !pdfForged.ok && String(pdfForged.error).includes("TUTOR_FORBIDDEN") && !pdfDirectSeal.ok && !pdfOld.ok && String(pdfOld.error).includes("TUTOR_INVALID") && !pdfEmpty.ok && String(pdfEmpty.error).includes("TUTOR_INVALID") && pdfStaged.ok && pdfStaged.extractionText === pdfExtracted.text && pdfRow.rows[0]?.mime_type === "application/pdf" && pdfRow.rows[0]?.hex === pdfHex && pdfRow.rows[0]?.content_sha256 === pdfSha && pdfRow.rows[0]?.extraction_text === pdfExtracted.text && pdfRow.rows[0]?.created_by === EDITOR && !String(pdfRow.rows[0]?.extraction_text).includes("%PDF-") && pdfRead.ok && pdfRead.data.text === pdfExtracted.text && pdfRead.data.extractionNotes.includes("layout") && !pdfFrozen.ok && pdfFrozen.error.includes("TUTOR_IMMUTABLE") && pdfAudit.rows.length === 1 && pdfAudit.rows[0].admin_id === EDITOR && !pdfAudit.rows[0].metadata.includes("PDFMARKER") && !pdfAudit.rows[0].metadata.includes(pdfSeal) && !sealHidden.ok,
      JSON.stringify({ pdfExtracted, pdfUnavailable, pdfViewer, pdfForged, pdfDirectSeal, pdfOld, pdfEmpty, pdfStaged, pdfRow: pdfRow.rows[0], pdfRead: pdfRead.data, pdfFrozen, pdfAudit: pdfAudit.rows, sealHidden }),
    );
    const pdfOriginal = pdfStaged.originalId ?? null;
    const pdfDirect = await flows.convertTutorWorkspaceFlow(await appRpc(EDITOR), {
      sourceId: null,
      documentTitle: "Synthetic PDF note",
      subjectId: MATHS,
      resourceKind: "teaching_explanation",
      countryCode: "GH",
      curriculumCode: "wassce",
      levelCode: "shs",
      languageCode: "en",
      provenanceLabel: "Synthetic client note, not a downloaded curriculum",
      provenanceNote: null,
      sourceUri: null,
      sections: pdfExtracted.ok ? pdfExtracted.sections : [],
      expectedRevision: null,
    }, pdfOriginal ?? "");
    const pdfIncomplete = pdfStaged.ok
      ? await flows.saveTutorWorkspaceFlow(await appRpc(EDITOR), {
        originalId: pdfOriginal,
        documentTitle: "Synthetic PDF note",
        subjectId: null,
        resourceKind: null,
        countryCode: null,
        curriculumCode: null,
        levelCode: null,
        languageCode: null,
        provenanceLabel: null,
        provenanceNote: null,
        sourceUri: null,
        sections: pdfExtracted.sections,
        expectedRevision: null,
      })
      : { status: "error" };
    const pdfUnlinked = await db.query("select source_id, encode(original_bytes, 'hex') as hex from public.tutor_knowledge_originals where id = $1", [pdfOriginal]);
    const pdfDraft = {
      sourceId: null,
      documentTitle: "Synthetic PDF note",
      subjectId: MATHS,
      resourceKind: "teaching_explanation",
      countryCode: "GH",
      curriculumCode: "wassce",
      levelCode: "shs",
      languageCode: "en",
      provenanceLabel: "Synthetic client note, not a downloaded curriculum",
      provenanceNote: null,
      sourceUri: null,
      sections: pdfExtracted.ok ? pdfExtracted.sections : [],
      expectedRevision: pdfIncomplete.contentSha256 ?? null,
    };
    const pdfStale = await flows.convertTutorWorkspaceFlow(await appRpc(EDITOR), pdfDraft, pdfOriginal ?? "");
    check(
      "an unreviewed PDF cannot be converted, and the completed form is refused against the incomplete revision",
      pdfDirect.status === "error" && pdfDirect.code === "review" && pdfIncomplete.status === "ok" && pdfUnlinked.rows[0]?.source_id === null && pdfUnlinked.rows[0]?.hex === pdfHex && pdfStale.status === "error" && pdfStale.code === "stale",
      JSON.stringify({ pdfDirect, pdfIncomplete, pdfUnlinked: pdfUnlinked.rows[0], pdfStale }),
    );
    const pdfPromoted = await flows.promoteTutorWorkspaceFlow(await appRpc(EDITOR), pdfDraft, pdfOriginal ?? "");
    const pdfVersion = pdfPromoted.status === "ok"
      ? await rpc(db, VIEWER, "admin_read_tutor_knowledge_version", [pdfPromoted.versionId], ["uuid"])
      : { ok: false, data: null };
    const pdfBytesAfter = await db.query("select encode(original_bytes, 'hex') as hex, extraction_text from public.tutor_knowledge_originals where id = $1", [pdfOriginal]);
    check(
      "reviewing the PDF then saving the complete draft reloads the file pages and leaves the original unchanged",
      pdfPromoted.status === "ok" && pdfPromoted.linked === true && pdfVersion.ok && pdfVersion.data?.contentSha256 === pdfPromoted.contentSha256 && pdfVersion.data?.sections?.[1]?.pageStart === 2 && pdfVersion.data?.sections?.[1]?.pageEnd === 2 && pdfVersion.data?.sections?.[1]?.bodyText?.includes("PDFMARKER") && pdfBytesAfter.rows[0]?.hex === pdfHex && pdfBytesAfter.rows[0]?.extraction_text === pdfExtracted.text,
      JSON.stringify({ pdfPromoted, pdfVersion: pdfVersion.data, pdfBytesAfter: pdfBytesAfter.rows[0] }),
    );
    const pdfApproved = pdfPromoted.status === "ok"
      ? await rpc(db, PUBLISHER, "admin_approve_tutor_knowledge_version", [pdfPromoted.versionId, pdfPromoted.contentSha256], ["uuid", "text"])
      : { ok: false };
    const pdfStaleApproval = pdfPromoted.status === "ok"
      ? await rpc(db, PUBLISHER, "admin_approve_tutor_knowledge_version", [pdfPromoted.versionId, "b".repeat(64)], ["uuid", "text"])
      : { ok: false };
    const pdfSearch = await flows.previewTutorDeskFlow(await appRpc(VIEWER), {
      countryCode: "GH",
      curriculumCode: "wassce",
      subjectId: MATHS,
      levelCode: "shs",
      languageCode: "en",
      resourceKind: "teaching_explanation",
      versionNumber: null,
      purpose: "teaching",
      query: "PDFMARKER",
    });
    const pdfHit = pdfSearch.status === "ok" ? pdfSearch.preview.passages.find((passage) => passage.text.includes("PDFMARKER")) : null;
    check(
      "approving that PDF revision makes the second file page searchable, and a different hash is refused",
      pdfApproved.ok && pdfApproved.data?.status === "approved" && !pdfStaleApproval.ok && String(pdfStaleApproval.error).includes("TUTOR_STALE") && pdfHit?.documentTitle === "Synthetic PDF note" && pdfHit?.pageStart === 2 && pdfHit?.pageEnd === 2,
      JSON.stringify({ pdfApproved, pdfStaleApproval, pdfHit }),
    );

    const replacementBytes = buildTextPdf([[{ text: "REPLACEMARKER is the new file.", x: 72, y: 700 }]]);
    const replacementFirst = await commitTutorPdfOriginal({
      permitted: true,
      filename: "replace-me.pdf",
      bytes: pdfBytes,
      secret: pdfSeal,
      call: (fn, args) => pdfCall(EDITOR, fn, args),
    });
    const replacementForged = replacementFirst.ok
      ? await rpc(db, EDITOR, "admin_replace_unlinked_tutor_pdf_original", [replacementFirst.originalId, "replace-me.pdf", Buffer.from(replacementBytes).toString("hex"), "Forged replacement text.", [], "cd".repeat(32)], ["uuid", "text", "text", "text", "text[]", "text"])
      : { ok: true };
    const replacementDone = replacementFirst.ok
      ? await commitTutorPdfOriginal({
        permitted: true,
        filename: "replaced.pdf",
        bytes: replacementBytes,
        secret: pdfSeal,
        originalId: replacementFirst.originalId,
        call: (fn, args) => pdfCall(EDITOR, fn, args),
      })
      : { ok: false };
    const replacementOld = await db.query("select count(*)::int as count from public.tutor_knowledge_originals where id = $1", [replacementFirst.originalId ?? null]);
    const replacementRow = replacementDone.ok
      ? await db.query("select encode(original_bytes, 'hex') as hex, extraction_text, created_by from public.tutor_knowledge_originals where id = $1", [replacementDone.originalId])
      : { rows: [] };
    check(
      "replacing an unlinked PDF keeps the server extraction and refuses a forged replacement",
      replacementFirst.ok && !replacementForged.ok && String(replacementForged.error).includes("TUTOR_FORBIDDEN") && replacementDone.ok && replacementDone.extractionText.includes("REPLACEMARKER") && replacementOld.rows[0]?.count === 0 && replacementRow.rows[0]?.hex === Buffer.from(replacementBytes).toString("hex") && replacementRow.rows[0]?.extraction_text === replacementDone.extractionText && replacementRow.rows[0]?.created_by === EDITOR,
      JSON.stringify({ replacementFirst, replacementForged, replacementDone, replacementOld: replacementOld.rows[0], replacementRow: replacementRow.rows[0] }),
    );

    const { abortTutorCurriculumUpload, beginTutorCurriculumUpload, completeTutorCurriculumUpload, extractTutorCurriculumRange } = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/curriculum-commit.ts")).href);
    const { TUTOR_MAX_ORIGINAL_BYTES } = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/limits.ts")).href);
    const curriculumObjects = new Map();
    const signedCurriculumPaths = [];
    const curriculumStore = {
      async get(objectPath) {
        const found = curriculumObjects.get(objectPath);
        return found ? new Uint8Array(found) : null;
      },
      async put(objectPath, bytes) {
        if (curriculumObjects.has(objectPath)) return "exists";
        curriculumObjects.set(objectPath, Buffer.from(bytes));
        return "stored";
      },
      async remove(objectPath) {
        curriculumObjects.delete(objectPath);
        return true;
      },
      async sign(objectPath) {
        signedCurriculumPaths.push(objectPath);
        return { token: "isolated-one-object-token" };
      },
    };
    async function curriculumCall(userId, fn, args) {
      const keys = Object.keys(args);
      const values = keys.map((key) => args[key]);
      const casts = keys.map((key) => {
        if (key.endsWith("_notes")) return "text[]";
        if (key.endsWith("_id")) return "uuid";
        if (key === "p_byte_size" || key === "p_page_count" || key === "p_page_start" || key === "p_page_end") return "integer";
        return "text";
      });
      const out = await rpc(db, userId, fn, values, casts);
      return out.ok ? { data: out.data, error: null } : { data: null, error: { message: String(out.error) } };
    }
    const curriculumBytes = Buffer.alloc(TUTOR_MAX_ORIGINAL_BYTES + 1, 0x20);
    curriculumBytes.set(buildTextPdf(Array.from({ length: 60 }, (_, index) => [{ text: index === 40 ? "RANGEPAGE41 stays on file page 41." : `Synthetic curriculum page ${index + 1}`, x: 72, y: 720 }])));
    const curriculumSha = createHash("sha256").update(curriculumBytes).digest("hex");
    const viewerCurriculum = await beginTutorCurriculumUpload({
      permitted: true,
      filename: "synthetic-curriculum.pdf",
      byteSize: curriculumBytes.byteLength,
      store: curriculumStore,
      call: (fn, args) => curriculumCall(VIEWER, fn, args),
    });
    const reserved = await beginTutorCurriculumUpload({
      permitted: true,
      filename: "synthetic-curriculum.pdf",
      byteSize: curriculumBytes.byteLength,
      store: curriculumStore,
      call: (fn, args) => curriculumCall(EDITOR, fn, args),
    });
    if (reserved.ok) curriculumObjects.set(reserved.uploadPath, Buffer.from("not a pdf document"));
    const badHeader = reserved.ok
      ? await completeTutorCurriculumUpload({
        permitted: true,
        fileId: reserved.fileId,
        secret: pdfSeal,
        store: curriculumStore,
        call: (fn, args) => curriculumCall(EDITOR, fn, args),
      })
      : { ok: false };
    const pendingAfterBad = await db.query("select count(*)::int as count from public.tutor_curriculum_files");
    const objectsAfterBad = curriculumObjects.size;
    const reservedAgain = await beginTutorCurriculumUpload({
      permitted: true,
      filename: "synthetic-curriculum.pdf",
      byteSize: curriculumBytes.byteLength,
      store: curriculumStore,
      call: (fn, args) => curriculumCall(EDITOR, fn, args),
    });
    const forgedCommit = reservedAgain.ok
      ? await rpc(db, EDITOR, "admin_commit_tutor_curriculum_file", [reservedAgain.fileId, curriculumSha, 60, curriculumBytes.byteLength, "ab".repeat(32)], ["uuid", "text", "integer", "integer", "text"])
      : { ok: true };
    if (reservedAgain.ok) curriculumObjects.set(reservedAgain.uploadPath, curriculumBytes);
    const committed = reservedAgain.ok
      ? await completeTutorCurriculumUpload({
        permitted: true,
        fileId: reservedAgain.fileId,
        secret: pdfSeal,
        store: curriculumStore,
        call: (fn, args) => curriculumCall(EDITOR, fn, args),
      })
      : { ok: false };
    const curriculumRow = committed.ok
      ? await db.query("select created_by, byte_size, page_count, content_sha256, storage_path, status from public.tutor_curriculum_files where id = $1", [committed.fileId])
      : { rows: [] };
    const bucket = await db.query("select public, file_size_limit from storage.buckets where id = 'tutor-curriculum-originals'");
    const hiddenFile = committed.ok ? await as(db, EDITOR, "select content_sha256 from public.tutor_curriculum_files") : { ok: true };
    check(
      "a curriculum PDF is reserved privately, a bad upload leaves nothing, and the checksum is stored",
      !viewerCurriculum.ok && viewerCurriculum.code === "forbidden" && reserved.ok && reserved.uploadPath.endsWith("/upload.pdf") && signedCurriculumPaths.every((objectPath) => objectPath.endsWith("/upload.pdf")) && !badHeader.ok && badHeader.code === "malformed" && pendingAfterBad.rows[0]?.count === 0 && objectsAfterBad === 0 && !forgedCommit.ok && String(forgedCommit.error).includes("TUTOR_FORBIDDEN") && committed.ok && committed.pageCount === 60 && curriculumRow.rows[0]?.created_by === EDITOR && curriculumRow.rows[0]?.byte_size === curriculumBytes.byteLength && curriculumRow.rows[0]?.page_count === 60 && curriculumRow.rows[0]?.content_sha256 === curriculumSha && curriculumRow.rows[0]?.status === "ready" && curriculumRow.rows[0]?.storage_path === `${committed.fileId}/original.pdf` && curriculumObjects.has(`${committed.fileId}/original.pdf`) && !curriculumObjects.has(`${committed.fileId}/upload.pdf`) && bucket.rows[0]?.public === false && Number(bucket.rows[0]?.file_size_limit) === 10000000 && !hiddenFile.ok,
      JSON.stringify({ viewerCurriculum, reserved, badHeader, pendingAfterBad: pendingAfterBad.rows[0], forgedCommit, committed, curriculumRow: curriculumRow.rows[0], bucket: bucket.rows[0], hiddenFile }),
    );
    const ranged = committed.ok
      ? await extractTutorCurriculumRange({
        permitted: true,
        fileId: committed.fileId,
        pageStart: 41,
        pageEnd: 60,
        sha256: curriculumSha,
        secret: pdfSeal,
        store: curriculumStore,
        call: (fn, args) => curriculumCall(EDITOR, fn, args),
      })
      : { ok: false };
    const rangedAgain = committed.ok
      ? await extractTutorCurriculumRange({
        permitted: true,
        fileId: committed.fileId,
        pageStart: 41,
        pageEnd: 60,
        sha256: curriculumSha,
        secret: pdfSeal,
        store: curriculumStore,
        call: (fn, args) => curriculumCall(EDITOR, fn, args),
      })
      : { ok: false };
    const overlap = committed.ok
      ? await extractTutorCurriculumRange({
        permitted: true,
        fileId: committed.fileId,
        pageStart: 50,
        pageEnd: 55,
        sha256: curriculumSha,
        secret: pdfSeal,
        store: curriculumStore,
        call: (fn, args) => curriculumCall(EDITOR, fn, args),
      })
      : { ok: true };
    const forgedRange = committed.ok
      ? await rpc(db, EDITOR, "admin_stage_tutor_curriculum_range", [committed.fileId, 1, 2, "Forged range text", [], "cd".repeat(32)], ["uuid", "integer", "integer", "text", "text[]", "text"])
      : { ok: true };
    const rangeRead = ranged.ok ? await rpc(db, VIEWER, "admin_read_tutor_original", [ranged.originalId], ["uuid"]) : { ok: false, data: null };
    const rangePromoted = ranged.ok
      ? await flows.promoteTutorWorkspaceFlow(await appRpc(EDITOR), {
        sourceId: null,
        documentTitle: "Synthetic curriculum range",
        subjectId: MATHS,
        resourceKind: "syllabus_objective",
        countryCode: "GH",
        curriculumCode: "wassce",
        levelCode: "shs",
        languageCode: "en",
        provenanceLabel: "Synthetic range, not a downloaded curriculum",
        provenanceNote: null,
        sourceUri: null,
        sections: (await extractTutorPdf(curriculumBytes, { pageStart: 41, pageEnd: 60 })).sections,
        expectedRevision: null,
      }, ranged.originalId)
      : { status: "error" };
    const rangeApproved = rangePromoted.status === "ok"
      ? await rpc(db, PUBLISHER, "admin_approve_tutor_knowledge_version", [rangePromoted.versionId, rangePromoted.contentSha256], ["uuid", "text"])
      : { ok: false };
    const rangeSearch = await flows.previewTutorDeskFlow(await appRpc(VIEWER), {
      countryCode: "GH",
      curriculumCode: "wassce",
      subjectId: MATHS,
      levelCode: "shs",
      languageCode: "en",
      resourceKind: "syllabus_objective",
      versionNumber: null,
      purpose: "objectives",
      query: "RANGEPAGE41",
    });
    const rangeHit = rangeSearch.status === "ok" ? rangeSearch.preview.passages.find((passage) => passage.text.includes("RANGEPAGE41")) : null;
    const textBeforeRetry = ranged.ok
      ? await db.query("select extraction_text from public.tutor_knowledge_originals where id = $1", [ranged.originalId])
      : { rows: [] };
    const approvedRetry = committed.ok
      ? await extractTutorCurriculumRange({
        permitted: true,
        fileId: committed.fileId,
        pageStart: 41,
        pageEnd: 60,
        sha256: curriculumSha,
        secret: pdfSeal,
        store: curriculumStore,
        call: (fn, args) => curriculumCall(EDITOR, fn, args),
      })
      : { ok: false };
    const textAfterRetry = ranged.ok
      ? await db.query("select extraction_text from public.tutor_knowledge_originals where id = $1", [ranged.originalId])
      : { rows: [] };
    const abandoned = await beginTutorCurriculumUpload({
      permitted: true,
      filename: "abandoned.pdf",
      byteSize: curriculumBytes.byteLength,
      store: curriculumStore,
      call: (fn, args) => curriculumCall(EDITOR, fn, args),
    });
    const abandonedAbort = abandoned.ok
      ? await rpc(db, EDITOR, "admin_abort_tutor_curriculum_file", [abandoned.fileId], ["uuid"])
      : { ok: false };
    const abandonedLeft = abandoned.ok
      ? await db.query("select count(*)::int as count from public.tutor_curriculum_files where id = $1", [abandoned.fileId])
      : { rows: [{ count: 1 }] };
    check(
      "pages 41-60 keep those PDF positions, a repeat does not overwrite an approval, and an abandoned upload is removed",
      ranged.ok && rangedAgain.ok && rangedAgain.originalId === ranged.originalId && !overlap.ok && overlap.code === "duplicate" && !forgedRange.ok && String(forgedRange.error).includes("TUTOR_FORBIDDEN") && rangeRead.ok && rangeRead.data.text.includes("--- pdf-page 41 ---") && !rangeRead.data.text.includes("--- pdf-page 1 ---") && rangePromoted.status === "ok" && rangeApproved.ok && rangeApproved.data?.status === "approved" && rangeHit?.pageStart === 41 && rangeHit?.pageEnd === 41 && approvedRetry.ok && approvedRetry.originalId === ranged.originalId && textAfterRetry.rows[0]?.extraction_text === textBeforeRetry.rows[0]?.extraction_text && abandonedAbort.ok && abandonedLeft.rows[0]?.count === 0,
      JSON.stringify({ ranged, rangedAgain, overlap, forgedRange, rangeRead: rangeRead.data, rangePromoted, rangeApproved, rangeHit, approvedRetry, abandonedAbort, abandonedLeft: abandonedLeft.rows[0] }),
    );

    const storagePolicies = await db.query(`
      select pol.polname,
             coalesce(pg_get_expr(pol.polqual, pol.polrelid), '') as using_expr,
             coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), '') as check_expr
      from pg_policy pol
      join pg_class c on c.oid = pol.polrelid
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'storage' and c.relname = 'objects'
    `);
    const curriculumPolicy = storagePolicies.rows.find((row) => `${row.using_expr} ${row.check_expr}`.includes("tutor-curriculum-originals"));
    const openPolicy = storagePolicies.rows.find((row) => !`${row.using_expr} ${row.check_expr}`.includes("bucket_id"));
    const storageInsert = await as(db, EDITOR, "insert into storage.objects (bucket_id, name) values ('tutor-curriculum-originals', 'probe/original.pdf')");
    const migrationSql = fs.readFileSync(path.join(migrations, CURRICULUM_058), "utf8");
    const rangeLocker = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_054" });
    await rangeLocker.connect();
    const originalsBeforeLock = await db.query("select count(*)::int as count from public.tutor_knowledge_originals where curriculum_file_id = $1", [committed.fileId]);
    let busySame = { ok: true, code: "lock was not taken" };
    let busyOverlap = { ok: true, code: "lock was not taken" };
    try {
      await rangeLocker.query("begin");
      await rangeLocker.query("select id from public.tutor_curriculum_files where id = $1 for update", [committed.fileId]);
      busySame = await extractTutorCurriculumRange({
        permitted: true,
        fileId: committed.fileId,
        pageStart: 41,
        pageEnd: 60,
        sha256: curriculumSha,
        secret: pdfSeal,
        store: curriculumStore,
        call: (fn, args) => curriculumCall(EDITOR, fn, args),
      });
      busyOverlap = await extractTutorCurriculumRange({
        permitted: true,
        fileId: committed.fileId,
        pageStart: 50,
        pageEnd: 55,
        sha256: curriculumSha,
        secret: pdfSeal,
        store: curriculumStore,
        call: (fn, args) => curriculumCall(EDITOR, fn, args),
      });
    } finally {
      await rangeLocker.query("rollback").catch(() => undefined);
      await rangeLocker.end().catch(() => undefined);
    }
    const originalsAfterLock = await db.query("select id from public.tutor_knowledge_originals where curriculum_file_id = $1 and range_start = 41 and range_end = 60", [committed.fileId]);
    const retryAfterLock = await extractTutorCurriculumRange({
      permitted: true,
      fileId: committed.fileId,
      pageStart: 41,
      pageEnd: 60,
      sha256: curriculumSha,
      secret: pdfSeal,
      store: curriculumStore,
      call: (fn, args) => curriculumCall(EDITOR, fn, args),
    });
    const overlapAfterLock = await extractTutorCurriculumRange({
      permitted: true,
      fileId: committed.fileId,
      pageStart: 50,
      pageEnd: 55,
      sha256: curriculumSha,
      secret: pdfSeal,
      store: curriculumStore,
      call: (fn, args) => curriculumCall(EDITOR, fn, args),
    });
    const held = await beginTutorCurriculumUpload({
      permitted: true,
      filename: "held-curriculum.pdf",
      byteSize: curriculumBytes.byteLength,
      store: curriculumStore,
      call: (fn, args) => curriculumCall(EDITOR, fn, args),
    });
    if (held.ok) curriculumObjects.set(held.uploadPath, curriculumBytes);
    const commitLocker = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_054" });
    await commitLocker.connect();
    let busyComplete = { ok: true, code: "lock was not taken" };
    try {
      await commitLocker.query("begin");
      await commitLocker.query("select id from public.tutor_curriculum_files where id = $1 for update", [held.fileId]);
      busyComplete = await completeTutorCurriculumUpload({
        permitted: true,
        fileId: held.fileId,
        secret: pdfSeal,
        store: curriculumStore,
        call: (fn, args) => curriculumCall(EDITOR, fn, args),
      });
      await commitLocker.query(
        "update public.tutor_curriculum_files set content_sha256 = $2, page_count = 60, status = 'ready' where id = $1",
        [held.fileId, curriculumSha],
      );
      await commitLocker.query("commit");
    } finally {
      await commitLocker.query("rollback").catch(() => undefined);
      await commitLocker.end().catch(() => undefined);
    }
    const canonicalBeforeAbort = held.ok ? Buffer.from(curriculumObjects.get(`${held.fileId}/original.pdf`) ?? []) : Buffer.alloc(0);
    const abortAfterCommit = held.ok
      ? await abortTutorCurriculumUpload({
        fileId: held.fileId,
        store: curriculumStore,
        call: (fn, args) => curriculumCall(EDITOR, fn, args),
      })
      : { ok: true };
    const heldRow = held.ok
      ? await db.query("select status, content_sha256 from public.tutor_curriculum_files where id = $1", [held.fileId])
      : { rows: [] };
    const canonicalAfterAbort = held.ok ? Buffer.from(curriculumObjects.get(`${held.fileId}/original.pdf`) ?? []) : Buffer.alloc(0);
    check(
      "a lock conflict stays busy, and a failed abort does not delete a committed original",
      !curriculumPolicy && !openPolicy && !storageInsert.ok && !migrationSql.includes("delete from storage.objects") && !busySame.ok && busySame.code === "busy" && !busyOverlap.ok && busyOverlap.code === "busy" && originalsAfterLock.rows.length === originalsBeforeLock.rows[0]?.count && originalsAfterLock.rows[0]?.id === ranged.originalId && retryAfterLock.ok && retryAfterLock.originalId === ranged.originalId && !overlapAfterLock.ok && overlapAfterLock.code === "duplicate" && !busyComplete.ok && busyComplete.code === "busy" && !abortAfterCommit.ok && abortAfterCommit.code === "forbidden" && heldRow.rows[0]?.status === "ready" && heldRow.rows[0]?.content_sha256 === curriculumSha && canonicalBeforeAbort.equals(canonicalAfterAbort) && canonicalAfterAbort.length > 0,
      JSON.stringify({ storagePolicies: storagePolicies.rows, storageInsert, busySame, busyOverlap, originalsBeforeLock: originalsBeforeLock.rows[0], originalsAfterLock: originalsAfterLock.rows, retryAfterLock, overlapAfterLock, busyComplete, abortAfterCommit, heldRow: heldRow.rows[0] }),
    );

    const racedApproved = await rpc(db, PUBLISHER, "admin_approve_tutor_knowledge_version", [raced.data?.versionId ?? null, raced.data?.contentSha256 ?? null], ["uuid", "text"]);
    const deleteAfterApproval = await rpc(db, EDITOR, "admin_delete_tutor_draft_source", [raced.data?.sourceId ?? null], ["uuid"]);
    const racedStatus = await db.query("select status from public.tutor_knowledge_versions where id = $1", [raced.data?.versionId ?? null]);
    check(
      "approving that draft then blocks permanent deletion",
      racedApproved.ok && racedApproved.data.status === "approved" && !deleteAfterApproval.ok && String(deleteAfterApproval.error).includes("TUTOR_PROTECTED") && racedStatus.rows[0]?.status === "approved",
      JSON.stringify({ racedApproved, deleteAfterApproval, racedStatus: racedStatus.rows[0] }),
    );

    const { tutorCurriculumFileSeal, tutorCurriculumRangeSeal, tutorCurriculumRemovalSeal } = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/pdf-seal.ts")).href);
    const wide = await beginTutorCurriculumUpload({
      permitted: true,
      filename: "wide-curriculum.pdf",
      byteSize: curriculumBytes.byteLength,
      store: curriculumStore,
      call: (fn, args) => curriculumCall(EDITOR, fn, args),
    });
    const boundaryFile = await beginTutorCurriculumUpload({
      permitted: true,
      filename: "boundary-curriculum.pdf",
      byteSize: curriculumBytes.byteLength,
      store: curriculumStore,
      call: (fn, args) => curriculumCall(EDITOR, fn, args),
    });
    let pageConstraint = "";
    if (wide.ok) {
      try {
        await db.query("update public.tutor_curriculum_files set page_count = 401 where id = $1", [wide.fileId]);
        pageConstraint = "accepted";
      } catch (error) {
        pageConstraint = error instanceof Error ? error.message : String(error);
      }
    }
    const refusedCommit = wide.ok
      ? await rpc(db, EDITOR, "admin_commit_tutor_curriculum_file", [wide.fileId, curriculumSha, 401, curriculumBytes.byteLength, tutorCurriculumFileSeal(curriculumSha, curriculumBytes.byteLength, 401, wide.storagePath, pdfSeal)], ["uuid", "text", "integer", "integer", "text"])
      : { ok: true };
    const acceptedCommit = wide.ok
      ? await rpc(db, EDITOR, "admin_commit_tutor_curriculum_file", [wide.fileId, curriculumSha, 385, curriculumBytes.byteLength, tutorCurriculumFileSeal(curriculumSha, curriculumBytes.byteLength, 385, wide.storagePath, pdfSeal)], ["uuid", "text", "integer", "integer", "text"])
      : { ok: false };
    const rangeText = "Final page stays 385.";
    const lateRange = acceptedCommit.ok
      ? await rpc(db, EDITOR, "admin_stage_tutor_curriculum_range", [wide.fileId, 346, 385, rangeText, [], tutorCurriculumRangeSeal(curriculumSha, 346, 385, rangeText, [], pdfSeal)], ["uuid", "integer", "integer", "text", "text[]", "text"])
      : { ok: false };
    const storedRange = lateRange.ok
      ? await db.query("select range_start, range_end from public.tutor_knowledge_originals where id = $1", [lateRange.data?.originalId ?? null])
      : { rows: [] };
    const boundaryCommit = boundaryFile.ok
      ? await rpc(db, EDITOR, "admin_commit_tutor_curriculum_file", [boundaryFile.fileId, curriculumSha, 400, curriculumBytes.byteLength, tutorCurriculumFileSeal(curriculumSha, curriculumBytes.byteLength, 400, boundaryFile.storagePath, pdfSeal)], ["uuid", "text", "integer", "integer", "text"])
      : { ok: false };
    const boundaryText = "Page 400 stays inside the cap.";
    const boundaryRange = boundaryCommit.ok
      ? await rpc(db, EDITOR, "admin_stage_tutor_curriculum_range", [boundaryFile.fileId, 361, 400, boundaryText, [], tutorCurriculumRangeSeal(curriculumSha, 361, 400, boundaryText, [], pdfSeal)], ["uuid", "integer", "integer", "text", "text[]", "text"])
      : { ok: false };
    let rangeConstraint = "";
    if (acceptedCommit.ok) {
      try {
        await db.query(
          `insert into public.tutor_knowledge_originals (
             created_by, filename, mime_type, byte_size, content_sha256, original_bytes,
             extraction_text, extraction_notes, curriculum_file_id, range_start, range_end
           ) values ($1, 'wide-curriculum.pdf', 'application/pdf', 4, $2, null, 'over', '{}', $3, 401, 401)`,
          [EDITOR, curriculumSha, wide.fileId],
        );
        rangeConstraint = "accepted";
      } catch (error) {
        rangeConstraint = error instanceof Error ? error.message : String(error);
      }
    }
    const wideRow = acceptedCommit.ok
      ? await db.query("select page_count, status from public.tutor_curriculum_files where id = $1", [wide.fileId])
      : { rows: [] };
    check(
      "a curriculum file may contain 385 pages, a range can end on page 385, and 401 pages are refused",
      wide.ok && pageConstraint.includes("tutor_curriculum_files_page_count_check") && !refusedCommit.ok && String(refusedCommit.error).includes("TUTOR_INVALID") && acceptedCommit.ok && acceptedCommit.data?.pageCount === 385 && lateRange.ok && storedRange.rows[0]?.range_start === 346 && storedRange.rows[0]?.range_end === 385 && boundaryCommit.ok && boundaryCommit.data?.pageCount === 400 && boundaryRange.ok && rangeConstraint.includes("tutor_knowledge_originals_range_check") && wideRow.rows[0]?.page_count === 385 && wideRow.rows[0]?.status === "ready",
      JSON.stringify({ pageConstraint, refusedCommit, acceptedCommit, lateRange, storedRange: storedRange.rows[0], boundaryCommit, boundaryRange, rangeConstraint, wideRow: wideRow.rows[0] }),
    );

    const previewSql = fs.readFileSync(path.join(migrations, PDF_PAGE_059), "utf8");
    const studentLocate = ranged.ok ? await rpc(db, ADA, "admin_locate_tutor_pdf", [ranged.originalId], ["uuid"]) : { ok: true };
    const viewerLocate = ranged.ok ? await rpc(db, VIEWER, "admin_locate_tutor_pdf", [ranged.originalId], ["uuid"]) : { ok: false };
    const curriculumBytesRead = ranged.ok ? await rpc(db, VIEWER, "admin_read_tutor_pdf_bytes", [ranged.originalId], ["uuid"]) : { ok: true };
    const anonLocate = await db.query("select has_function_privilege('anon', 'public.admin_locate_tutor_pdf(uuid)', 'execute') as allowed, has_function_privilege('service_role', 'public.admin_locate_tutor_pdf(uuid)', 'execute') as service_allowed");
    check(
      "a pdf preview locates one private range and does not return the file bytes",
      !previewSql.includes("delete from storage.objects") && !studentLocate.ok && String(studentLocate.error).includes("TUTOR_FORBIDDEN") && viewerLocate.ok && viewerLocate.data?.kind === "object" && viewerLocate.data?.rangeStart === 41 && viewerLocate.data?.rangeEnd === 60 && viewerLocate.data?.pageCount === 60 && String(viewerLocate.data?.storagePath).endsWith("/original.pdf") && !("bytes" in (viewerLocate.data ?? {})) && !curriculumBytesRead.ok && String(curriculumBytesRead.error).includes("TUTOR_NOT_FOUND") && anonLocate.rows[0]?.allowed === false && anonLocate.rows[0]?.service_allowed === false,
      JSON.stringify({ studentLocate, viewerLocate, curriculumBytesRead, anonLocate: anonLocate.rows[0] }),
    );

    const continued = await beginTutorCurriculumUpload({
      permitted: true,
      filename: "continued-curriculum.pdf",
      byteSize: curriculumBytes.byteLength,
      store: curriculumStore,
      call: (fn, args) => curriculumCall(EDITOR, fn, args),
    });
    const continuedCommit = continued.ok
      ? await rpc(db, EDITOR, "admin_commit_tutor_curriculum_file", [continued.fileId, curriculumSha, 385, curriculumBytes.byteLength, tutorCurriculumFileSeal(curriculumSha, curriculumBytes.byteLength, 385, continued.storagePath, pdfSeal)], ["uuid", "text", "integer", "integer", "text"])
      : { ok: false };
    const firstText = "Batch 301 stays untouched.";
    const secondText = "Batch 341 is the next draft.";
    const thirdText = "Batch 381 is the final range.";
    const firstRange = continuedCommit.ok
      ? await rpc(db, EDITOR, "admin_stage_tutor_curriculum_range", [continued.fileId, 301, 340, firstText, [], tutorCurriculumRangeSeal(curriculumSha, 301, 340, firstText, [], pdfSeal)], ["uuid", "integer", "integer", "text", "text[]", "text"])
      : { ok: false };
    const source = firstRange.ok
      ? await db.query(`
          insert into public.tutor_knowledge_sources (country_code, curriculum_code, subject_id, level_code, language_code, document_title, resource_kind, created_by)
          values ('GH', 'wassce', $1, 'shs', 'en', 'Continued mathematics', 'syllabus_objective', $2)
          returning id
        `, [MATHS, EDITOR])
      : { rows: [] };
    if (source.rows[0]) {
      await db.query(`
        insert into public.tutor_knowledge_versions (source_id, version_number, status, provenance_label, content_sha256, created_by)
        values ($1, 1, 'draft', 'Synthetic citation', $2, $3)
      `, [source.rows[0].id, curriculumSha, EDITOR]);
      await db.query(`
        insert into public.tutor_knowledge_workspaces (original_id, document_title, extraction_reviewed, content_sha256, created_by)
        values ($1, 'Continued mathematics', true, $2, $3)
      `, [firstRange.data.originalId, curriculumSha, EDITOR]);
      await db.query("update public.tutor_knowledge_originals set source_id = $2 where id = $1", [firstRange.data.originalId, source.rows[0].id]);
    }
    const secondRange = continuedCommit.ok
      ? await rpc(db, EDITOR, "admin_stage_tutor_curriculum_range", [continued.fileId, 341, 380, secondText, [], tutorCurriculumRangeSeal(curriculumSha, 341, 380, secondText, [], pdfSeal)], ["uuid", "integer", "integer", "text", "text[]", "text"])
      : { ok: false };
    const continuedRanges = continuedCommit.ok ? await rpc(db, VIEWER, "admin_list_tutor_curriculum_ranges", [continued.fileId], ["uuid"]) : { ok: false };
    const sameAgain = secondRange.ok
      ? await rpc(db, EDITOR, "admin_stage_tutor_curriculum_range", [continued.fileId, 341, 380, "Replacement that must not be stored.", [], tutorCurriculumRangeSeal(curriculumSha, 341, 380, "Replacement that must not be stored.", [], pdfSeal)], ["uuid", "integer", "integer", "text", "text[]", "text"])
      : { ok: false };
    const continuedOverlap = secondRange.ok
      ? await rpc(db, EDITOR, "admin_stage_tutor_curriculum_range", [continued.fileId, 350, 360, "Overlap.", [], tutorCurriculumRangeSeal(curriculumSha, 350, 360, "Overlap.", [], pdfSeal)], ["uuid", "integer", "integer", "text", "text[]", "text"])
      : { ok: true };
    const seeded = secondRange.ok && source.rows[0]
      ? await rpc(db, EDITOR, "admin_seed_tutor_curriculum_workspace", [secondRange.data.originalId, source.rows[0].id], ["uuid", "uuid"])
      : { ok: false };
    const sameFileSeed = seeded.ok
      ? await db.query(`
          select workspace.document_title, workspace.subject_id, workspace.country_code, workspace.curriculum_code,
                 workspace.level_code, workspace.language_code, workspace.provenance_label, workspace.extraction_reviewed,
                 workspace.sections, target.curriculum_file_id as target_file, linked.curriculum_file_id as linked_file
          from public.tutor_knowledge_workspaces workspace
          join public.tutor_knowledge_originals target on target.id = workspace.original_id
          join public.tutor_knowledge_originals linked
            on linked.source_id = $2 and linked.curriculum_file_id = target.curriculum_file_id
          where workspace.original_id = $1
        `, [secondRange.data.originalId, source.rows[0].id])
      : { rows: [] };
    check(
      "a source linked to the same curriculum file seeds the next draft",
      seeded.ok && seeded.data?.seeded === true && sameFileSeed.rows[0]?.document_title === "Continued mathematics" && sameFileSeed.rows[0]?.subject_id === MATHS && sameFileSeed.rows[0]?.country_code === "GH" && sameFileSeed.rows[0]?.curriculum_code === "wassce" && sameFileSeed.rows[0]?.level_code === "shs" && sameFileSeed.rows[0]?.language_code === "en" && sameFileSeed.rows[0]?.provenance_label === "Synthetic citation" && sameFileSeed.rows[0]?.extraction_reviewed === false && JSON.stringify(sameFileSeed.rows[0]?.sections) === "[]" && sameFileSeed.rows[0]?.target_file === continued.fileId && sameFileSeed.rows[0]?.linked_file === continued.fileId,
      JSON.stringify(sameFileSeed.rows[0]),
    );
    const seededAgain = seeded.ok
      ? await rpc(db, EDITOR, "admin_seed_tutor_curriculum_workspace", [secondRange.data.originalId, source.rows[0].id], ["uuid", "uuid"])
      : { ok: false };
    const continuedSave = seeded.ok
      ? await rpc(db, EDITOR, "admin_save_tutor_workspace", [
          secondRange.data.originalId,
          "Continued mathematics",
          MATHS,
          "syllabus_objective",
          "GH",
          "wassce",
          "shs",
          "en",
          "Synthetic citation",
          null,
          null,
          JSON.stringify([{ sectionLabel: "PDF page 341", pageStart: 341, pageEnd: 341, bodyText: secondText }]),
          seeded.data.contentSha256,
        ], ["uuid", "text", "uuid", "text", "text", "text", "text", "text", "text", "text", "text", "jsonb", "text"])
      : { ok: false };
    const continuedWorkspace = continuedSave.ok ? await rpc(db, EDITOR, "admin_read_tutor_workspace", [secondRange.data.originalId], ["uuid"]) : { ok: false };
    const editedBefore = continuedSave.ok
      ? await db.query("select document_title, sections, extraction_reviewed, content_sha256, provenance_label, updated_at from public.tutor_knowledge_workspaces where original_id = $1", [secondRange.data.originalId])
      : { rows: [] };
    const seededAfterEdit = continuedSave.ok
      ? await rpc(db, EDITOR, "admin_seed_tutor_curriculum_workspace", [secondRange.data.originalId, source.rows[0].id], ["uuid", "uuid"])
      : { ok: false };
    const editedAfter = seededAfterEdit.ok
      ? await db.query("select document_title, sections, extraction_reviewed, content_sha256, provenance_label, updated_at from public.tutor_knowledge_workspaces where original_id = $1", [secondRange.data.originalId])
      : { rows: [] };
    check(
      "seeding again keeps the edited workspace",
      seededAfterEdit.ok && seededAfterEdit.data?.seeded === false && seededAfterEdit.data?.contentSha256 === editedBefore.rows[0]?.content_sha256 && seededAfterEdit.data?.contentSha256 !== seeded.data?.contentSha256 && JSON.stringify(editedAfter.rows[0]) === JSON.stringify(editedBefore.rows[0]) && editedAfter.rows[0]?.extraction_reviewed === true && editedAfter.rows[0]?.document_title === "Continued mathematics" && editedAfter.rows[0]?.sections?.[0]?.bodyText === secondText && editedAfter.rows[0]?.sections?.[0]?.pageStart === 341,
      JSON.stringify({ seededAfterEdit, before: editedBefore.rows[0], after: editedAfter.rows[0] }),
    );
    const texts = firstRange.ok
      ? await db.query("select id, extraction_text from public.tutor_knowledge_originals where id = any($1::uuid[])", [[firstRange.data.originalId, secondRange.data?.originalId ?? null]])
      : { rows: [] };
    const finalRange = continuedCommit.ok
      ? await rpc(db, EDITOR, "admin_stage_tutor_curriculum_range", [continued.fileId, 381, 385, thirdText, [], tutorCurriculumRangeSeal(curriculumSha, 381, 385, thirdText, [], pdfSeal)], ["uuid", "integer", "integer", "text", "text[]", "text"])
      : { ok: false };
    const otherSource = lateRange.ok
      ? await db.query(`
          insert into public.tutor_knowledge_sources (country_code, curriculum_code, subject_id, level_code, language_code, document_title, resource_kind, created_by)
          values ('GH', 'wassce', $1, 'shs', 'en', 'Other mathematics', 'syllabus_objective', $2)
          returning id
        `, [MATHS, EDITOR])
      : { rows: [] };
    if (otherSource.rows[0] && lateRange.ok) {
      await db.query(`
        insert into public.tutor_knowledge_versions (source_id, version_number, status, provenance_label, content_sha256, created_by)
        values ($1, 1, 'draft', 'Other citation', $2, $3)
      `, [otherSource.rows[0].id, curriculumSha, EDITOR]);
      await db.query(`
        insert into public.tutor_knowledge_workspaces (original_id, document_title, extraction_reviewed, content_sha256, created_by)
        values ($1, 'Other mathematics', true, $2, $3)
      `, [lateRange.data.originalId, curriculumSha, EDITOR]);
      await db.query("update public.tutor_knowledge_originals set source_id = $2 where id = $1", [lateRange.data.originalId, otherSource.rows[0].id]);
    }
    const foreignBefore = finalRange.ok
      ? await db.query(`
          select original.extraction_text, original.source_id,
                 (select count(*)::int from public.tutor_knowledge_workspaces where original_id = original.id) as workspaces,
                 (select count(*)::int from public.admin_audit_logs where entity_id = original.id and action = 'seed_tutor_curriculum_workspace') as audits
          from public.tutor_knowledge_originals original
          where original.id = $1
        `, [finalRange.data.originalId])
      : { rows: [] };
    const foreignSeed = finalRange.ok && otherSource.rows[0]
      ? await rpc(db, EDITOR, "admin_seed_tutor_curriculum_workspace", [finalRange.data.originalId, otherSource.rows[0].id], ["uuid", "uuid"])
      : { ok: true };
    const foreignAfter = finalRange.ok
      ? await db.query(`
          select original.extraction_text, original.source_id,
                 (select count(*)::int from public.tutor_knowledge_workspaces where original_id = original.id) as workspaces,
                 (select count(*)::int from public.admin_audit_logs where entity_id = original.id and action = 'seed_tutor_curriculum_workspace') as audits
          from public.tutor_knowledge_originals original
          where original.id = $1
        `, [finalRange.data.originalId])
      : { rows: [] };
    const editedHeld = seededAfterEdit.ok
      ? await db.query("select document_title, sections, extraction_reviewed, content_sha256 from public.tutor_knowledge_workspaces where original_id = $1", [secondRange.data.originalId])
      : { rows: [] };
    const foreignEdited = seededAfterEdit.ok && otherSource.rows[0]
      ? await rpc(db, EDITOR, "admin_seed_tutor_curriculum_workspace", [secondRange.data.originalId, otherSource.rows[0].id], ["uuid", "uuid"])
      : { ok: true };
    const editedHeldAfter = foreignEdited.ok === false && seededAfterEdit.ok
      ? await db.query("select document_title, sections, extraction_reviewed, content_sha256 from public.tutor_knowledge_workspaces where original_id = $1", [secondRange.data.originalId])
      : { rows: [] };
    check(
      "a source from another curriculum file is refused and writes nothing",
      !foreignSeed.ok && foreignSeed.code === "P0001" && String(foreignSeed.error).includes("TUTOR_INVALID") && !String(foreignSeed.error).includes("TUTOR_BUSY") && foreignBefore.rows[0]?.workspaces === 0 && foreignBefore.rows[0]?.audits === 0 && foreignBefore.rows[0]?.source_id === null && foreignBefore.rows[0]?.extraction_text === thirdText && JSON.stringify(foreignAfter.rows[0]) === JSON.stringify(foreignBefore.rows[0]) && !foreignEdited.ok && foreignEdited.code === "P0001" && String(foreignEdited.error).includes("TUTOR_INVALID") && JSON.stringify(editedHeldAfter.rows[0]) === JSON.stringify(editedHeld.rows[0]) && editedHeldAfter.rows[0]?.document_title === "Continued mathematics" && editedHeldAfter.rows[0]?.extraction_reviewed === true,
      JSON.stringify({ foreignSeed, foreignBefore: foreignBefore.rows[0], foreignAfter: foreignAfter.rows[0], foreignEdited, editedHeld: editedHeld.rows[0], editedHeldAfter: editedHeldAfter.rows[0] }),
    );
    const studentList = continuedCommit.ok ? await rpc(db, ADA, "admin_list_tutor_curriculum_ranges", [continued.fileId], ["uuid"]) : { ok: true };
    const viewerSeed = secondRange.ok ? await rpc(db, VIEWER, "admin_seed_tutor_curriculum_workspace", [secondRange.data.originalId, source.rows[0]?.id ?? null], ["uuid", "uuid"]) : { ok: true };
    const linkedSeed = firstRange.ok ? await rpc(db, EDITOR, "admin_seed_tutor_curriculum_workspace", [firstRange.data.originalId, source.rows[0]?.id ?? null], ["uuid", "uuid"]) : { ok: true };
    const continuedFile = continuedCommit.ok ? await db.query("select status, content_sha256 from public.tutor_curriculum_files where id = $1", [continued.fileId]) : { rows: [] };
    const sourceRow = source.rows[0] ? await db.query("select status from public.tutor_knowledge_versions where source_id = $1", [source.rows[0].id]) : { rows: [] };
    const continuationSql = fs.readFileSync(path.join(migrations, CONTINUE_060), "utf8");
    const anonContinuation = await db.query(`
      select has_function_privilege('anon', 'public.admin_list_tutor_curriculum_ranges(uuid)', 'execute') as anon,
             has_function_privilege('authenticated', 'public.admin_seed_tutor_curriculum_workspace(uuid, uuid)', 'execute') as authenticated,
             has_function_privilege('service_role', 'public.admin_read_tutor_curriculum_batch(uuid)', 'execute') as service
    `);
    const listedText = JSON.stringify(continuedRanges.data ?? {});
    const installedSeed = await db.query("select pg_get_functiondef('public.admin_seed_tutor_curriculum_workspace(uuid, uuid)'::regprocedure) as body");
    const installedBody = installedSeed.rows[0]?.body ?? "";
    const fileLink = continuationSql.indexOf("linked.curriculum_file_id = v_original.curriculum_file_id");
    const fileReturn = continuationSql.indexOf("'seeded', false, 'contentSha256', v_workspace.content_sha256");
    const installedLink = installedBody.indexOf("linked.curriculum_file_id = v_original.curriculum_file_id");
    const installedReturn = installedBody.indexOf("v_workspace.content_sha256");
    check(
      "060 checks the source original's curriculum file before returning an existing workspace",
      fileLink > 0 && fileReturn > fileLink && installedLink > 0 && installedReturn > installedLink,
      JSON.stringify({ file: CONTINUE_060, fileLink, fileReturn, installedLink, installedReturn }),
    );
    const finalSections = JSON.stringify([{ sectionLabel: "PDF page 381", pageStart: 381, pageEnd: 385, bodyText: thirdText }]);
    const finalSeed = finalRange.ok && source.rows[0]
      ? await rpc(db, EDITOR, "admin_seed_tutor_curriculum_workspace", [finalRange.data.originalId, source.rows[0].id], ["uuid", "uuid"])
      : { ok: false };
    const finalRead = finalSeed.ok
      ? await rpc(db, EDITOR, "admin_read_tutor_workspace", [finalRange.data.originalId], ["uuid"])
      : { ok: false };
    const finalSave = finalSeed.ok
      ? await rpc(db, EDITOR, "admin_save_tutor_workspace", [
          finalRange.data.originalId, "Continued mathematics", MATHS, "syllabus_objective", "GH", "wassce", "shs", "en",
          "Synthetic citation", null, null, finalSections, finalSeed.data.contentSha256,
        ], ["uuid", "text", "uuid", "text", "text", "text", "text", "text", "text", "text", "text", "jsonb", "text"])
      : { ok: false };
    const staleSave = finalSave.ok
      ? await rpc(db, EDITOR, "admin_save_tutor_workspace", [
          finalRange.data.originalId, "Continued mathematics", MATHS, "syllabus_objective", "GH", "wassce", "shs", "en",
          "Synthetic citation", null, null,
          JSON.stringify([{ sectionLabel: "PDF page 381", pageStart: 381, pageEnd: 385, bodyText: "A second editor typed this." }]),
          finalSeed.data.contentSha256,
        ], ["uuid", "text", "uuid", "text", "text", "text", "text", "text", "text", "text", "text", "jsonb", "text"])
      : { ok: true };
    const heldRevision = finalSave.ok
      ? await db.query("select sections, content_sha256 from public.tutor_knowledge_workspaces where original_id = $1", [finalRange.data.originalId])
      : { rows: [] };
    const convertedFinal = finalSave.ok
      ? await rpc(db, EDITOR, "admin_convert_tutor_workspace", [
          finalRange.data.originalId, "Continued mathematics", MATHS, "syllabus_objective", "GH", "wassce", "shs", "en",
          "Synthetic citation", null, null, finalSections, finalSave.data.contentSha256,
        ], ["uuid", "text", "uuid", "text", "text", "text", "text", "text", "text", "text", "text", "jsonb", "text"])
      : { ok: false };
    const convertedFinalRow = convertedFinal.ok
      ? await db.query(`
          select
            (select status from public.tutor_knowledge_versions where source_id = $1 and version_number = 1) as first_status,
            (select extraction_text from public.tutor_knowledge_originals where id = $2) as first_text,
            (select source_id from public.tutor_knowledge_originals where id = $3) as linked_source,
            (select count(*)::int from public.tutor_knowledge_workspaces where original_id = $3) as workspaces
        `, [source.rows[0].id, firstRange.data.originalId, finalRange.data.originalId])
      : { rows: [] };
    check(
      "continuation save keeps its own revision and a genuine stale edit is refused",
      finalSeed.ok && finalSeed.data?.contentSha256 && finalRead.ok && finalRead.data?.contentSha256 === finalSeed.data.contentSha256 && finalSave.ok && finalSave.data?.contentSha256 && finalSave.data.contentSha256 !== finalSeed.data.contentSha256 && !staleSave.ok && staleSave.code === "P0001" && String(staleSave.error).includes("TUTOR_STALE") && heldRevision.rows[0]?.content_sha256 === finalSave.data.contentSha256 && heldRevision.rows[0]?.sections?.[0]?.bodyText === thirdText && convertedFinal.ok && convertedFinal.data?.sourceId !== source.rows[0].id && convertedFinal.data?.linked === true && convertedFinalRow.rows[0]?.first_status === "draft" && convertedFinalRow.rows[0]?.first_text === firstText && convertedFinalRow.rows[0]?.linked_source === convertedFinal.data.sourceId && convertedFinalRow.rows[0]?.workspaces === 0,
      JSON.stringify({ finalSeed, finalRead, finalSave, staleSave, heldRevision: heldRevision.rows[0], convertedFinal, convertedFinalRow: convertedFinalRow.rows[0] }),
    );
    const batchList = await rpc(db, VIEWER, "admin_list_tutor_knowledge", ["", "", null, "", "", "", "", "Continued mathematics", 100, 0], ["text", "text", "uuid", "text", "text", "text", "text", "text", "integer", "integer"]);
    const batchItems = batchList.ok ? batchList.data.items : [];
    const batch301 = batchItems.find((item) => item.rangeStart === 301 && item.rowKind === "source");
    const batch341 = batchItems.find((item) => item.rangeStart === 341 && item.rowKind === "batch");
    const batch381 = batchItems.find((item) => item.rangeStart === 381 && item.rowKind === "source");
    const duplicate = await beginTutorCurriculumUpload({
      permitted: true,
      filename: "duplicate-curriculum.pdf",
      byteSize: curriculumBytes.byteLength,
      store: curriculumStore,
      call: (fn, args) => curriculumCall(EDITOR, fn, args),
    });
    const duplicateCommit = duplicate.ok
      ? await rpc(db, EDITOR, "admin_commit_tutor_curriculum_file", [duplicate.fileId, curriculumSha, 385, curriculumBytes.byteLength, tutorCurriculumFileSeal(curriculumSha, curriculumBytes.byteLength, 385, duplicate.storagePath, pdfSeal)], ["uuid", "text", "integer", "integer", "text"])
      : { ok: false };
    const duplicateText = "Duplicate upload range.";
    const duplicateRange = duplicateCommit.ok
      ? await rpc(db, EDITOR, "admin_stage_tutor_curriculum_range", [duplicate.fileId, 1, 10, duplicateText, [], tutorCurriculumRangeSeal(curriculumSha, 1, 10, duplicateText, [], pdfSeal)], ["uuid", "integer", "integer", "text", "text[]", "text"])
      : { ok: false };
    const duplicateSource = duplicateRange.ok
      ? await db.query(`
          insert into public.tutor_knowledge_sources (country_code, curriculum_code, subject_id, level_code, language_code, document_title, resource_kind, created_by)
          values ('GH', 'wassce', $1, 'shs', 'en', 'Duplicate mathematics', 'syllabus_objective', $2)
          returning id
        `, [MATHS, EDITOR])
      : { rows: [] };
    if (duplicateSource.rows[0]) {
      await db.query(`
        insert into public.tutor_knowledge_versions (source_id, version_number, status, provenance_label, content_sha256, created_by)
        values ($1, 1, 'draft', 'Synthetic citation', $2, $3)
      `, [duplicateSource.rows[0].id, curriculumSha, EDITOR]);
      await db.query(`
        insert into public.tutor_knowledge_workspaces (original_id, document_title, extraction_reviewed, content_sha256, created_by)
        values ($1, 'Duplicate mathematics', true, $2, $3)
      `, [duplicateRange.data.originalId, curriculumSha, EDITOR]);
      await db.query("update public.tutor_knowledge_originals set source_id = $2 where id = $1", [duplicateRange.data.originalId, duplicateSource.rows[0].id]);
    }
    const unsavedRange = duplicateSource.rows[0]
      ? await rpc(db, EDITOR, "admin_stage_tutor_curriculum_range", [duplicate.fileId, 11, 20, "Unsaved duplicate batch.", [], tutorCurriculumRangeSeal(curriculumSha, 11, 20, "Unsaved duplicate batch.", [], pdfSeal)], ["uuid", "integer", "integer", "text", "text[]", "text"])
      : { ok: false };
    const unsavedSeed = unsavedRange.ok
      ? await rpc(db, EDITOR, "admin_seed_tutor_curriculum_workspace", [unsavedRange.data.originalId, duplicateSource.rows[0].id], ["uuid", "uuid"])
      : { ok: false };
    const duplicateList = await rpc(db, VIEWER, "admin_list_tutor_knowledge", ["", "", null, "", "", "", "", "Duplicate mathematics", 100, 0], ["text", "text", "uuid", "text", "text", "text", "text", "text", "integer", "integer"]);
    const duplicateItems = duplicateList.ok ? duplicateList.data.items : [];
    const savedDuplicate = duplicateItems.find((item) => item.rangeStart === 1 && item.rowKind === "source");
    const unsavedDuplicate = duplicateItems.find((item) => item.rangeStart === 11 && item.rowKind === "batch");
    check(
      "the source list shows each PDF page range and does not merge matching titles",
      batchList.ok && batch301?.curriculumFileId === continued.fileId && batch301.rangeEnd === 340 && batch301.details === "saved" && batch341?.curriculumFileId === continued.fileId && batch341.rangeEnd === 380 && batch341.details === "saved" && batch341.documentTitle === "Continued mathematics" && batch381?.curriculumFileId === continued.fileId && batch381.rangeEnd === 385 && batch381.sourceId !== batch301.sourceId && duplicate.fileId !== continued.fileId && savedDuplicate?.curriculumFileId === duplicate.fileId && savedDuplicate.details === "saved" && unsavedSeed.ok && unsavedDuplicate?.details === "unsaved" && unsavedDuplicate.curriculumFileId === duplicate.fileId && unsavedDuplicate.rangeEnd === 20,
      JSON.stringify({ batch301, batch341, batch381, duplicate: duplicate.fileId, savedDuplicate, unsavedDuplicate, unsavedSeed }),
    );
    const readyBefore = await db.query("select id from public.tutor_curriculum_files where status = 'ready' and content_sha256 = $1 and byte_size = $2 and page_count = 385 order by created_at, id", [curriculumSha, curriculumBytes.byteLength]);
    const reusePending = await beginTutorCurriculumUpload({
      permitted: true,
      filename: "reuse-curriculum.pdf",
      byteSize: curriculumBytes.byteLength,
      store: curriculumStore,
      call: (fn, args) => curriculumCall(EDITOR, fn, args),
    });
    const forgedReuse = reusePending.ok
      ? await rpc(db, EDITOR, "admin_reuse_tutor_curriculum_file", [reusePending.fileId, curriculumSha, 385, curriculumBytes.byteLength, "ab".repeat(32)], ["uuid", "text", "integer", "integer", "text"])
      : { ok: true };
    const foreignReuse = reusePending.ok
      ? await rpc(db, PUBLISHER, "admin_reuse_tutor_curriculum_file", [reusePending.fileId, curriculumSha, 385, curriculumBytes.byteLength, tutorCurriculumFileSeal(curriculumSha, curriculumBytes.byteLength, 385, reusePending.storagePath, pdfSeal)], ["uuid", "text", "integer", "integer", "text"])
      : { ok: true };
    const forgedPending = reusePending.ok
      ? await db.query("select status from public.tutor_curriculum_files where id = $1", [reusePending.fileId])
      : { rows: [] };
    const reused = reusePending.ok
      ? await rpc(db, EDITOR, "admin_reuse_tutor_curriculum_file", [reusePending.fileId, curriculumSha, 385, curriculumBytes.byteLength, tutorCurriculumFileSeal(curriculumSha, curriculumBytes.byteLength, 385, reusePending.storagePath, pdfSeal)], ["uuid", "text", "integer", "integer", "text"])
      : { ok: false };
    const readyAfterReuse = reused.ok
      ? await db.query("select id from public.tutor_curriculum_files where status = 'ready' and content_sha256 = $1 and byte_size = $2 and page_count = 385 order by created_at, id", [curriculumSha, curriculumBytes.byteLength])
      : { rows: [] };
    const reusedRanges = reused.ok
      ? await db.query("select count(*)::int as count from public.tutor_knowledge_originals where curriculum_file_id = $1", [reused.data.fileId])
      : { rows: [] };
    if (reusePending.ok && reused.ok) await abortTutorCurriculumUpload({ fileId: reusePending.fileId, store: curriculumStore, call: (fn, args) => curriculumCall(EDITOR, fn, args) });
    const reuseLocker = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_054" });
    await reuseLocker.connect();
    let busyReuse = { ok: true, code: "lock was not taken" };
    try {
      await reuseLocker.query("begin");
      await reuseLocker.query("select pg_advisory_lock(hashtextextended($1, 0))", [curriculumSha]);
      busyReuse = await rpc(db, EDITOR, "admin_reuse_tutor_curriculum_file", [continued.fileId, curriculumSha, 385, curriculumBytes.byteLength, "unused-because-the-lock-fails-first"], ["uuid", "text", "integer", "integer", "text"]);
    } finally {
      await reuseLocker.query("select pg_advisory_unlock(hashtextextended($1, 0))", [curriculumSha]).catch(() => undefined);
      await reuseLocker.query("rollback").catch(() => undefined);
      await reuseLocker.end().catch(() => undefined);
    }
    check(
      "an identical upload reuses the oldest ready file and a concurrent upload waits",
      !forgedReuse.ok && forgedReuse.code === "42501" && String(forgedReuse.error).includes("TUTOR_FORBIDDEN") && !foreignReuse.ok && foreignReuse.code === "42501" && String(foreignReuse.error).includes("TUTOR_FORBIDDEN") && forgedPending.rows[0]?.status === "pending" && reused.ok && reused.data?.reused === true && reused.data.fileId === readyBefore.rows[0]?.id && readyAfterReuse.rows.length === readyBefore.rows.length && readyAfterReuse.rows.some((row) => row.id === duplicate.fileId) && reusedRanges.rows[0]?.count > 0 && !busyReuse.ok && busyReuse.code === "P0001" && String(busyReuse.error).includes("TUTOR_BUSY"),
      JSON.stringify({ forgedReuse, foreignReuse, forgedPending: forgedPending.rows[0], reused, oldest: readyBefore.rows[0], readyAfter: readyAfterReuse.rows, reusedRanges: reusedRanges.rows[0], busyReuse }),
    );
    const spareBytes = Buffer.alloc(curriculumBytes.byteLength, 0x21);
    const spareSha = createHash("sha256").update(spareBytes).digest("hex");
    const spare = await beginTutorCurriculumUpload({
      permitted: true,
      filename: "spare-curriculum.pdf",
      byteSize: spareBytes.byteLength,
      store: curriculumStore,
      call: (fn, args) => curriculumCall(EDITOR, fn, args),
    });
    const spareCommit = spare.ok
      ? await rpc(db, EDITOR, "admin_commit_tutor_curriculum_file", [spare.fileId, spareSha, 10, spareBytes.byteLength, tutorCurriculumFileSeal(spareSha, spareBytes.byteLength, 10, spare.storagePath, pdfSeal)], ["uuid", "text", "integer", "integer", "text"])
      : { ok: false };
    const spareList = spareCommit.ok
      ? await rpc(db, VIEWER, "admin_list_tutor_knowledge", ["", "", null, "", "", "", "", "spare-curriculum.pdf", 20, 0], ["text", "text", "uuid", "text", "text", "text", "text", "text", "integer", "integer"])
      : { ok: false };
    const spareItem = spareList.ok ? spareList.data.items.find((item) => item.curriculumFileId === spare.fileId) : null;
    const deleteLocker = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_054" });
    await deleteLocker.connect();
    let busyFileDelete = { ok: true, code: "lock was not taken" };
    try {
      await deleteLocker.query("begin");
      await deleteLocker.query("select id from public.tutor_curriculum_files where id = $1 for update", [spare.fileId]);
      busyFileDelete = await rpc(db, EDITOR, "admin_begin_tutor_curriculum_deletion", [spare.fileId], ["uuid"]);
    } finally {
      await deleteLocker.query("rollback").catch(() => undefined);
      await deleteLocker.end().catch(() => undefined);
    }
    const begun = busyFileDelete.ok === false
      ? await rpc(db, EDITOR, "admin_begin_tutor_curriculum_deletion", [spare.fileId], ["uuid"])
      : { ok: false };
    const blockedStage = begun.ok
      ? await rpc(db, EDITOR, "admin_stage_tutor_curriculum_range", [spare.fileId, 1, 1, "Must not attach.", [], tutorCurriculumRangeSeal(spareSha, 1, 1, "Must not attach.", [], pdfSeal)], ["uuid", "integer", "integer", "text", "text[]", "text"])
      : { ok: true };
    const attached = begun.ok
      ? await db.query("select count(*)::int as count from public.tutor_knowledge_originals where curriculum_file_id = $1", [spare.fileId])
      : { rows: [] };
    const removalSeal = begun.ok ? tutorCurriculumRemovalSeal(spare.fileId, begun.data.contentSha256, begun.data.storagePath, pdfSeal) : "";
    const forgedFinish = begun.ok ? await rpc(db, EDITOR, "admin_finish_tutor_curriculum_deletion", [spare.fileId, "ab".repeat(32)], ["uuid", "text"]) : { ok: true };
    const forgedDeleting = forgedFinish.ok === false
      ? await db.query("select status from public.tutor_curriculum_files where id = $1", [spare.fileId])
      : { rows: [] };
    const finished = forgedDeleting.rows[0]?.status === "deleting"
      ? await rpc(db, EDITOR, "admin_finish_tutor_curriculum_deletion", [spare.fileId, removalSeal], ["uuid", "text"])
      : { ok: false };
    const finishedAgain = finished.ok ? await rpc(db, EDITOR, "admin_finish_tutor_curriculum_deletion", [spare.fileId, removalSeal], ["uuid", "text"]) : { ok: false };
    const spareAudits = spare.ok
      ? await db.query("select action from public.admin_audit_logs where entity_id = $1 order by action", [spare.fileId])
      : { rows: [] };
    const heldUpload = await beginTutorCurriculumUpload({
      permitted: true,
      filename: "held-curriculum.pdf",
      byteSize: curriculumBytes.byteLength,
      store: curriculumStore,
      call: (fn, args) => curriculumCall(EDITOR, fn, args),
    });
    const heldDelete = heldUpload.ok ? await rpc(db, EDITOR, "admin_begin_tutor_curriculum_deletion", [heldUpload.fileId], ["uuid"]) : { ok: true };
    const heldStatus = heldUpload.ok ? await db.query("select status from public.tutor_curriculum_files where id = $1", [heldUpload.fileId]) : { rows: [] };
    const protectedFileDelete = await rpc(db, EDITOR, "admin_begin_tutor_curriculum_deletion", [continued.fileId], ["uuid"]);
    const protectedStatus = await db.query("select status from public.tutor_curriculum_files where id = $1", [continued.fileId]);
    const viewerReuse = await rpc(db, VIEWER, "admin_begin_tutor_curriculum_deletion", [continued.fileId], ["uuid"]);
    const studentReuse = await rpc(db, ADA, "admin_reuse_tutor_curriculum_file", [continued.fileId, curriculumSha, 385, curriculumBytes.byteLength, "not-a-seal"], ["uuid", "text", "integer", "integer", "text"]);
    const reuseSql = fs.readFileSync(path.join(migrations, REUSE_061), "utf8");
    const reuseGrants = await db.query(`
      select has_function_privilege('anon', 'public.admin_reuse_tutor_curriculum_file(uuid, text, integer, integer, text)', 'execute') as reuse_anon,
             has_function_privilege('authenticated', 'public.admin_reuse_tutor_curriculum_file(uuid, text, integer, integer, text)', 'execute') as reuse_auth,
             has_function_privilege('service_role', 'public.admin_reuse_tutor_curriculum_file(uuid, text, integer, integer, text)', 'execute') as reuse_service,
             has_function_privilege('anon', 'public.admin_begin_tutor_curriculum_deletion(uuid)', 'execute') as begin_anon,
             has_function_privilege('authenticated', 'public.admin_begin_tutor_curriculum_deletion(uuid)', 'execute') as begin_auth,
             has_function_privilege('service_role', 'public.admin_begin_tutor_curriculum_deletion(uuid)', 'execute') as begin_service,
             has_function_privilege('anon', 'public.admin_finish_tutor_curriculum_deletion(uuid, text)', 'execute') as finish_anon,
             has_function_privilege('authenticated', 'public.admin_finish_tutor_curriculum_deletion(uuid, text)', 'execute') as finish_auth,
             has_function_privilege('service_role', 'public.admin_finish_tutor_curriculum_deletion(uuid, text)', 'execute') as finish_service
    `);
    check(
      "an unused PDF can be deleted only while no range can attach, and storage rows are not removed in SQL",
      spareCommit.ok && spareItem?.rowKind === "unused" && spareItem.details === "none" && spareItem.rangeStart === null && !busyFileDelete.ok && String(busyFileDelete.error).includes("TUTOR_BUSY") && begun.ok && begun.data?.outcome === "deleting" && !blockedStage.ok && String(blockedStage.error).includes("TUTOR_NOT_FOUND") && attached.rows[0]?.count === 0 && !forgedFinish.ok && forgedFinish.code === "42501" && String(forgedFinish.error).includes("TUTOR_FORBIDDEN") && forgedDeleting.rows[0]?.status === "deleting" && finished.ok && finished.data?.outcome === "deleted" && finishedAgain.ok && finishedAgain.data?.outcome === "already_removed" && spareAudits.rows.some((row) => row.action === "begin_delete_tutor_curriculum_file") && spareAudits.rows.some((row) => row.action === "delete_tutor_curriculum_file") && !heldDelete.ok && String(heldDelete.error).includes("TUTOR_HELD") && heldStatus.rows[0]?.status === "pending" && !protectedFileDelete.ok && String(protectedFileDelete.error).includes("TUTOR_PROTECTED") && protectedStatus.rows[0]?.status === "ready" && !viewerReuse.ok && String(viewerReuse.error).includes("TUTOR_FORBIDDEN") && !studentReuse.ok && String(studentReuse.error).includes("TUTOR_FORBIDDEN") && !reuseSql.includes("delete from storage.objects") && reuseGrants.rows[0]?.reuse_anon === false && reuseGrants.rows[0]?.reuse_auth === true && reuseGrants.rows[0]?.reuse_service === false && reuseGrants.rows[0]?.begin_anon === false && reuseGrants.rows[0]?.begin_auth === true && reuseGrants.rows[0]?.begin_service === false && reuseGrants.rows[0]?.finish_anon === false && reuseGrants.rows[0]?.finish_auth === true && reuseGrants.rows[0]?.finish_service === false,
      JSON.stringify({ spareItem, busyFileDelete, begun, blockedStage, attached: attached.rows[0], forgedFinish, forgedDeleting: forgedDeleting.rows[0], finished, finishedAgain, spareAudits: spareAudits.rows, heldDelete, heldStatus: heldStatus.rows[0], protectedFileDelete, protectedStatus: protectedStatus.rows[0], viewerReuse, studentReuse, reuseGrants: reuseGrants.rows[0] }),
    );
    check(
      "a later curriculum range reuses the stored file, copies the document details, and leaves the first batch unchanged",
      continuedCommit.ok && firstRange.ok && secondRange.ok && continuedRanges.ok && continuedRanges.data?.ranges?.length === 2 && continuedRanges.data.ranges[0].rangeStart === 301 && continuedRanges.data.ranges[1].rangeStart === 341 && !listedText.includes(secondText) && sameAgain.ok && sameAgain.data?.retry === true && sameAgain.data?.originalId === secondRange.data.originalId && !continuedOverlap.ok && String(continuedOverlap.error).includes("TUTOR_DUPLICATE") && seeded.ok && seeded.data?.seeded === true && seededAgain.ok && seededAgain.data?.seeded === false && seededAgain.data?.contentSha256 === seeded.data.contentSha256 && continuedSave.ok && continuedWorkspace.ok && continuedWorkspace.data?.extractionReviewed === true && continuedWorkspace.data?.documentTitle === "Continued mathematics" && continuedWorkspace.data?.sections?.[0]?.pageStart === 341 && texts.rows.find((row) => row.id === firstRange.data.originalId)?.extraction_text === firstText && texts.rows.find((row) => row.id === secondRange.data.originalId)?.extraction_text === secondText && finalRange.ok && finalRange.data?.pageStart === 381 && finalRange.data?.pageEnd === 385 && !studentList.ok && String(studentList.error).includes("TUTOR_FORBIDDEN") && !viewerSeed.ok && String(viewerSeed.error).includes("TUTOR_FORBIDDEN") && !linkedSeed.ok && String(linkedSeed.error).includes("TUTOR_LINKED") && continuedFile.rows[0]?.status === "ready" && continuedFile.rows[0]?.content_sha256 === curriculumSha && sourceRow.rows[0]?.status === "draft" && !continuationSql.includes("delete from storage.objects") && anonContinuation.rows[0]?.anon === false && anonContinuation.rows[0]?.authenticated === true && anonContinuation.rows[0]?.service === false,
      JSON.stringify({ continuedCommit, firstRange, secondRange, continuedRanges, sameAgain, continuedOverlap, seeded, seededAgain, continuedSave, continuedWorkspace, texts: texts.rows, finalRange, studentList, viewerSeed, linkedSeed, continuedFile: continuedFile.rows[0], sourceRow: sourceRow.rows[0], anonContinuation: anonContinuation.rows[0] }),
    );

    const ordinarySections = JSON.stringify([{ sectionLabel: "Ordinary page", pageStart: 1, pageEnd: 1, bodyText: "Ordinary text stays one source." }]);
    const ordinarySave = await rpc(db, EDITOR, "admin_save_tutor_knowledge_draft", [
      null, "GH", "wassce", MATHS, "shs", "en", "Ordinary text source", "teaching_explanation",
      "Synthetic citation", null, null, ordinarySections, null,
    ], ["uuid", "text", "text", "uuid", "text", "text", "text", "text", "text", "text", "text", "jsonb", "text"]);
    const ordinaryAgain = ordinarySave.ok
      ? await rpc(db, EDITOR, "admin_save_tutor_knowledge_draft", [
          null, "GH", "wassce", MATHS, "shs", "en", "Ordinary text source", "teaching_explanation",
          "Synthetic citation", null, null,
          JSON.stringify([{ sectionLabel: "Ordinary page", pageStart: 1, pageEnd: 1, bodyText: "The same ordinary source is revised." }]),
          ordinarySave.data.contentSha256,
        ], ["uuid", "text", "text", "uuid", "text", "text", "text", "text", "text", "text", "text", "jsonb", "text"])
      : { ok: false };
    const ordinaryTwin = ordinaryAgain.ok
      ? await db.query(`
          insert into public.tutor_knowledge_sources (
            country_code, curriculum_code, subject_id, level_code, language_code, document_title, resource_kind, curriculum_batch, created_by
          ) values ('GH', 'wassce', $1, 'shs', 'en', 'Ordinary text source', 'teaching_explanation', true, $2)
          returning id
        `, [MATHS, EDITOR])
      : { rows: [] };
    const ordinaryThird = ordinaryTwin.rows[0]
      ? await rpc(db, EDITOR, "admin_save_tutor_knowledge_draft", [
          null, "GH", "wassce", MATHS, "shs", "en", "Ordinary text source", "teaching_explanation",
          "Synthetic citation", null, null,
          JSON.stringify([{ sectionLabel: "Ordinary page", pageStart: 1, pageEnd: 1, bodyText: "The curriculum twin is not reused." }]),
          ordinaryAgain.data.contentSha256,
        ], ["uuid", "text", "text", "uuid", "text", "text", "text", "text", "text", "text", "text", "jsonb", "text"])
      : { ok: false };
    const ordinaryRows = ordinarySave.ok
      ? await db.query("select id, curriculum_batch from public.tutor_knowledge_sources where document_title = 'Ordinary text source' order by curriculum_batch")
      : { rows: [] };
    let ordinaryDuplicate = { code: "not-run" };
    try {
      await db.query(`
        insert into public.tutor_knowledge_sources (
          country_code, curriculum_code, subject_id, level_code, language_code, document_title, resource_kind, curriculum_batch, created_by
        ) values ('GH', 'wassce', $1, 'shs', 'en', 'Ordinary text source', 'teaching_explanation', false, $2)
      `, [MATHS, EDITOR]);
      ordinaryDuplicate = { code: "inserted" };
    } catch (error) {
      ordinaryDuplicate = { code: error.code };
    }
    check(
      "an ordinary source keeps one identity while a curriculum batch with the same title stays separate",
      ordinarySave.ok && ordinaryAgain.ok && ordinaryAgain.data?.sourceId === ordinarySave.data.sourceId && ordinaryThird.ok && ordinaryThird.data?.sourceId === ordinarySave.data.sourceId && ordinaryThird.data.sourceId !== ordinaryTwin.rows[0]?.id && ordinaryRows.rows.length === 2 && ordinaryRows.rows[0]?.curriculum_batch === false && ordinaryRows.rows[1]?.curriculum_batch === true && ordinaryDuplicate.code === "23505",
      JSON.stringify({ ordinarySave, ordinaryAgain, ordinaryThird, ordinaryTwin: ordinaryTwin.rows[0], ordinaryRows: ordinaryRows.rows, ordinaryDuplicate }),
    );
    const restoreBytes = Buffer.alloc(curriculumBytes.byteLength, 0x22);
    const restoreSha = createHash("sha256").update(restoreBytes).digest("hex");
    const restoreFile = await beginTutorCurriculumUpload({
      permitted: true,
      filename: "restore-curriculum.pdf",
      byteSize: restoreBytes.byteLength,
      store: curriculumStore,
      call: (fn, args) => curriculumCall(EDITOR, fn, args),
    });
    const restoreCommit = restoreFile.ok
      ? await rpc(db, EDITOR, "admin_commit_tutor_curriculum_file", [restoreFile.fileId, restoreSha, 10, restoreBytes.byteLength, tutorCurriculumFileSeal(restoreSha, restoreBytes.byteLength, 10, restoreFile.storagePath, pdfSeal)], ["uuid", "text", "integer", "integer", "text"])
      : { ok: false };
    const restoreBegun = restoreCommit.ok
      ? await rpc(db, EDITOR, "admin_begin_tutor_curriculum_deletion", [restoreFile.fileId], ["uuid"])
      : { ok: false };
    const restoreAttached = restoreBegun.ok
      ? await db.query(`
          insert into public.tutor_knowledge_originals (
            created_by, filename, mime_type, byte_size, content_sha256, original_bytes,
            extraction_text, extraction_notes, curriculum_file_id, range_start, range_end
          ) values ($1, 'restore-curriculum.pdf', 'application/pdf', 4, $2, null, 'late range', '{}', $3, 1, 1)
        `, [EDITOR, restoreSha, restoreFile.fileId])
      : { ok: false };
    const restoreSeal = restoreBegun.ok ? tutorCurriculumRemovalSeal(restoreFile.fileId, restoreBegun.data.contentSha256, restoreBegun.data.storagePath, pdfSeal) : "";
    const restoreFinish = restoreAttached.rowCount === 1
      ? await rpc(db, EDITOR, "admin_finish_tutor_curriculum_deletion", [restoreFile.fileId, restoreSeal], ["uuid", "text"])
      : { ok: true };
    const restoreStatus = restoreFile.ok
      ? await db.query("select status from public.tutor_curriculum_files where id = $1", [restoreFile.fileId])
      : { rows: [] };
    check(
      "finishing deletion does not restore a file to ready after a range appears",
      restoreCommit.ok && restoreBegun.ok && restoreBegun.data?.outcome === "deleting" && restoreAttached.rowCount === 1 && !restoreFinish.ok && String(restoreFinish.error).includes("TUTOR_PROTECTED") && restoreStatus.rows[0]?.status === "deleting",
      JSON.stringify({ restoreCommit, restoreBegun, restoreAttached, restoreFinish, restoreStatus: restoreStatus.rows[0] }),
    );

    const publisherCasts = ["uuid", "text", "text", "uuid", "text", "text", "text", "text", "text", "text", "text", "jsonb", "text"];
    const publisherSections = JSON.stringify([{ sectionLabel: "Publisher page", pageStart: 1, pageEnd: 1, bodyText: "Publisher text stays put." }]);
    const savePublisher = (title, label, revision) => rpc(db, EDITOR, "admin_save_tutor_knowledge_draft", [
      null, "GH", "wassce", MATHS, "shs", "en", title, "teaching_explanation",
      label, null, null, publisherSections, revision,
    ], publisherCasts);
    const shortSave = await savePublisher("Short publisher source", "  NaCCA  ", null);
    const shortRow = shortSave.ok
      ? await db.query("select provenance_label from public.tutor_knowledge_versions where source_id = $1", [shortSave.data.sourceId])
      : { rows: [] };
    const customSave = shortSave.ok
      ? await savePublisher("Short publisher source", "Kofi Mensah Publications", shortSave.data.contentSha256)
      : { ok: false };
    const customRow = customSave.ok
      ? await db.query("select provenance_label from public.tutor_knowledge_versions where source_id = $1", [customSave.data.sourceId])
      : { rows: [] };
    const waecSave = await savePublisher("Waec publisher source", "WAEC", null);
    const fullSave = await savePublisher("Full council source", "National Council for Curriculum and Assessment (NaCCA)", null);
    const urlSave = await savePublisher("Url publisher source", "https://example.com/syllabus", null);
    const blankSave = await savePublisher("Blank publisher source", "   ", null);
    const oneSave = await savePublisher("One letter publisher", "W", null);
    const longSave = await savePublisher("Long publisher source", "N".repeat(301), null);
    const nameBytes = 1_600_000;
    const nameSha = createHash("sha256").update("publisher-pdf-bytes-unique-062").digest("hex");
    const nameReserved = await rpc(db, EDITOR, "admin_reserve_tutor_curriculum_file", ["publisher-continuation.pdf", nameBytes], ["text", "integer"]);
    const nameCommit = nameReserved.ok
      ? await rpc(db, EDITOR, "admin_commit_tutor_curriculum_file", [nameReserved.data.fileId, nameSha, 4, nameBytes, tutorCurriculumFileSeal(nameSha, nameBytes, 4, nameReserved.data.storagePath, pdfSeal)], ["uuid", "text", "integer", "integer", "text"])
      : { ok: false };
    const nameFirstText = "First publisher batch.";
    const nameSecondText = "Second publisher batch.";
    const nameFirst = nameCommit.ok
      ? await rpc(db, EDITOR, "admin_stage_tutor_curriculum_range", [nameReserved.data.fileId, 1, 1, nameFirstText, [], tutorCurriculumRangeSeal(nameSha, 1, 1, nameFirstText, [], pdfSeal)], ["uuid", "integer", "integer", "text", "text[]", "text"])
      : { ok: false };
    const nameSecond = nameFirst.ok
      ? await rpc(db, EDITOR, "admin_stage_tutor_curriculum_range", [nameReserved.data.fileId, 2, 2, nameSecondText, [], tutorCurriculumRangeSeal(nameSha, 2, 2, nameSecondText, [], pdfSeal)], ["uuid", "integer", "integer", "text", "text[]", "text"])
      : { ok: false };
    const nameWorkspace = nameFirst.ok
      ? await rpc(db, EDITOR, "admin_save_tutor_workspace", [
          nameFirst.data.originalId, "Publisher continuation", MATHS, "syllabus_objective", "GH", "wassce", "shs", "en",
          "  NaCCA  ", null, null,
          JSON.stringify([{ sectionLabel: "PDF page 1", pageStart: 1, pageEnd: 1, bodyText: nameFirstText }]),
          null,
        ], ["uuid", "text", "uuid", "text", "text", "text", "text", "text", "text", "text", "text", "jsonb", "text"])
      : { ok: false };
    const nameConvert = nameWorkspace.ok
      ? await rpc(db, EDITOR, "admin_convert_tutor_workspace", [
          nameFirst.data.originalId, "Publisher continuation", MATHS, "syllabus_objective", "GH", "wassce", "shs", "en",
          "NaCCA", null, null,
          JSON.stringify([{ sectionLabel: "PDF page 1", pageStart: 1, pageEnd: 1, bodyText: nameFirstText }]),
          nameWorkspace.data.contentSha256,
        ], ["uuid", "text", "uuid", "text", "text", "text", "text", "text", "text", "text", "text", "jsonb", "text"])
      : { ok: false };
    const nameVersion = nameConvert.ok
      ? await db.query("select provenance_label from public.tutor_knowledge_versions where source_id = $1", [nameConvert.data.sourceId])
      : { rows: [] };
    const nameSeed = nameConvert.ok && nameSecond.ok
      ? await rpc(db, EDITOR, "admin_seed_tutor_curriculum_workspace", [nameSecond.data.originalId, nameConvert.data.sourceId], ["uuid", "uuid"])
      : { ok: false };
    const nameSeedRow = nameSeed.ok
      ? await db.query("select provenance_label from public.tutor_knowledge_workspaces where original_id = $1", [nameSecond.data.originalId])
      : { rows: [] };
    check(
      "a short or custom publisher is stored, reloaded and copied to the next batch",
      shortSave.ok && shortRow.rows[0]?.provenance_label === "NaCCA" && customSave.ok && customSave.data?.sourceId === shortSave.data.sourceId && customRow.rows[0]?.provenance_label === "Kofi Mensah Publications" && waecSave.ok && fullSave.ok && urlSave.ok && !blankSave.ok && String(blankSave.error).includes("TUTOR_INVALID") && !oneSave.ok && String(oneSave.error).includes("TUTOR_INVALID") && !longSave.ok && String(longSave.error).includes("TUTOR_INVALID") && nameConvert.ok && nameVersion.rows[0]?.provenance_label === "NaCCA" && nameSeed.ok && nameSeedRow.rows[0]?.provenance_label === "NaCCA",
      JSON.stringify({ shortSave, shortRow: shortRow.rows[0], customSave, customRow: customRow.rows[0], waecSave, fullSave, urlSave, blankSave, oneSave, longSave, nameReserved, nameCommit, nameFirst, nameSecond, nameWorkspace, nameConvert, nameVersion: nameVersion.rows[0], nameSeed, nameSeedRow: nameSeedRow.rows[0] }),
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
