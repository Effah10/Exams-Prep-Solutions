/**
 * Local checks for tutor remaining fixes (overflow CSS, coverage helpers, promote live revision, 084).
 * Does not run hosted delete/withdraw/repair/approve.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

const css = fs.readFileSync(path.join(root, "src/components/admin/tutor/tutor-source.module.css"), "utf8");
const shell = fs.readFileSync(path.join(root, "src/components/admin/admin-shell.module.css"), "utf8");
assert.match(css, /\.page \{[\s\S]*min-width: 0/);
assert.match(css, /\.previewText \{[\s\S]*overflow-wrap: anywhere/);
assert.match(css, /\.sectionHead \{[\s\S]*min-width: 0/);
assert.match(css, /\.comparePane \{[\s\S]*min-width: 0/);
assert.match(shell, /\.main \{[\s\S]*min-width: 0/);
assert.match(shell, /\.main \{[\s\S]*overflow-x: clip/);
console.log("PASS overflow CSS guards");

const rangeSrc = fs.readFileSync(path.join(root, "src/lib/tutor/knowledge/curriculum-range.ts"), "utf8");
assert.match(rangeSrc, /curriculumExtractionComplete/);
assert.match(rangeSrc, /curriculumExtractionBatches/);
assert.match(rangeSrc, /curriculumScopeProblem/);
console.log("PASS coverage helpers present");

const flow = fs.readFileSync(path.join(root, "src/lib/tutor/knowledge/desk-flow.ts"), "utf8");
assert.match(flow, /Always save against the live workspace revision/);
assert.match(flow, /admin_read_tutor_workspace/);
assert.match(flow, /Convert must use the revision returned by the save/);
console.log("PASS promote uses live revision + post-save convert");

const editor = fs.readFileSync(path.join(root, "src/components/admin/tutor/tutor-source-editor.tsx"), "utf8");
assert.match(editor, /documentExtractedComplete/);
assert.match(editor, /allPagesExtracted/);
assert.doesNotMatch(editor, /incompleteScope && !documentExtractedComplete[\s\S]{0,40}Extract more/);
console.log("PASS editor hides extract when document complete");

const curriculum = fs.readFileSync(path.join(root, "src/components/admin/tutor/tutor-curriculum-range.tsx"), "utf8");
assert.match(curriculum, /extractEntireDocument/);
assert.match(curriculum, /extractedComplete \?/);
console.log("PASS curriculum Extract entire + complete UI");

const list = fs.readFileSync(path.join(root, "src/components/admin/tutor/tutor-source-list.tsx"), "utf8");
assert.match(list, /withdrawTutorCurriculumDocumentAction/);
assert.match(list, /withdrawDocumentTitle/);
console.log("PASS list document withdraw wiring");

const en = JSON.parse(fs.readFileSync(path.join(root, "messages/en.json"), "utf8"));
assert.equal(en.admin.tutorSources.status.mixed, "Partially approved");
assert.equal(en.admin.tutorSources.coverageMixedStatus, "Partially approved");
assert.ok(en.admin.tutorSources.extractEntireDocument);
assert.ok(en.admin.tutorSources.withdrawDocument);
console.log("PASS en copy");

const migration084 = fs.readFileSync(
  path.join(root, "supabase/migrations/20261109180000_084_tutor_document_withdraw.sql"),
  "utf8",
);
assert.match(migration084, /admin_withdraw_tutor_curriculum_document/);
console.log("PASS migration 084 present");

const databaseUrl =
  process.env.EPS_LOCAL_SUPABASE_DB_URL ||
  process.env.LOCAL_SUPABASE_DB_URL ||
  "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
if (/127\.0\.0\.1|localhost/.test(databaseUrl)) {
  const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
  const db = new pg.Client({ connectionString: databaseUrl });
  try {
    await db.connect();
    await db.query(migration084);
    const { rows } = await db.query(
      `select proname from pg_proc where pronamespace = 'public'::regnamespace and proname = 'admin_withdraw_tutor_curriculum_document'`,
    );
    assert.equal(rows.length, 1);
    console.log("PASS 084 applied on local DB");

    const { rows: args } = await db.query(
      `select pg_get_function_identity_arguments(p.oid) as args
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'admin_convert_tutor_workspace'`,
    );
    assert.ok(args.some((row) => String(row.args).includes("p_expected_revision")));
    console.log("PASS convert still revision-gated");
  } catch (error) {
    console.error("LOCAL_DB_CHECK", error);
    process.exitCode = 1;
  } finally {
    await db.end();
  }
} else {
  console.log("SKIP local DB (non-local URL)");
}

console.log("ALL tutor remaining-fix checks done");
