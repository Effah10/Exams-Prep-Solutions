#!/usr/bin/env node
/**
 * Local regression for migration 089:
 * - Per-page completeness (prepared ∪ sibling live ∪ visually confirmed blanks)
 * - empty:N means no selectable text and stays a gap until blank confirm or recovered text
 * - Mixed PDF: text page 1 + scanned/empty page 2 incomplete until page 2 resolved
 * - Confirmed blank passes without fabricated section text
 * - Sibling retained pages still cover prepare; genuine missing still blocks
 *
 *   CONFIRM_TUTOR_089_VERIFY=1 node scripts/_verify-089-live-gaps.mjs
 */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const deps = path.join(root, "scripts", "local-016-ticket-reads-verify");

function detectLocalDbUrl() {
  if (process.env.EPS_LOCAL_SUPABASE_DB_URL) return process.env.EPS_LOCAL_SUPABASE_DB_URL;
  if (process.env.LOCAL_SUPABASE_DB_URL) return process.env.LOCAL_SUPABASE_DB_URL;
  try {
    const raw = execSync("npx supabase status -o env", { cwd: root, encoding: "utf8" });
    const match = raw.match(/^DB_URL=(.+)$/m);
    if (match) return match[1].trim().replace(/^"|"$/g, "");
  } catch {
    /* fall through */
  }
  return "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
}

const dbUrl = detectLocalDbUrl();
if (process.env.CONFIRM_TUTOR_089_VERIFY !== "1") {
  console.error("Refusing to run: set CONFIRM_TUTOR_089_VERIFY=1");
  process.exit(1);
}
{
  const host = new URL(dbUrl.replace(/^postgresql:/, "http:")).hostname;
  if (host !== "127.0.0.1" && host !== "localhost") {
    console.error(`Refusing non-local database host: ${host}`);
    process.exit(1);
  }
}

const pg = createRequire(path.join(deps, "package.json"))("pg");
const MATHS = "22222222-2222-4222-8222-222222222222";
const sha = (s) => createHash("sha256").update(s).digest("hex");
const uid = () => randomUUID();

async function cleanSections(client, sections) {
  return (await client.query(`select public.tutor_knowledge_clean_sections($1::jsonb) as sections`, [JSON.stringify(sections)])).rows[0].sections;
}

async function contentHash(client, label, sections) {
  return (await client.query(`select public.tutor_knowledge_content_hash($1, null, null, $2::jsonb) as hash`, [label, JSON.stringify(sections)])).rows[0].hash;
}

async function insertVersion(client, { id, sourceId, number, label, hash, editor, sections, approve = false }) {
  await client.query(
    `insert into public.tutor_knowledge_versions (id, source_id, version_number, status, provenance_label, content_sha256, created_by)
     values ($1::uuid, $2::uuid, $3, 'draft', $4, $5, $6::uuid)`,
    [id, sourceId, number, label, hash, editor],
  );
  for (const section of sections) {
    await client.query(
      `insert into public.tutor_knowledge_sections (version_id, section_order, section_label, page_start, page_end, body_text)
       values ($1::uuid, $2, $3, $4, $5, $6)`,
      [id, section.order, section.label, section.pageStart, section.pageEnd, section.text],
    );
  }
  if (approve) {
    await client.query(
      `update public.tutor_knowledge_versions set status = 'approved', approved_by = $2::uuid, approved_at = now() where id = $1::uuid`,
      [id, editor],
    );
  }
}

async function confirmBlank(client, fileId, page, editor, originalId = null) {
  await client.query(
    `insert into public.tutor_curriculum_blank_confirmations (curriculum_file_id, page, original_id, confirmed_by, confirmed_at)
     values ($1::uuid, $2, $3::uuid, $4::uuid, now())
     on conflict (curriculum_file_id, page) do update
       set confirmed_by = excluded.confirmed_by, confirmed_at = excluded.confirmed_at`,
    [fileId, page, originalId, editor],
  );
}

async function main() {
  console.log(`Using local DB ${dbUrl.replace(/:[^:@/]+@/, ":****@")}`);
  const client = new pg.Client({ connectionString: dbUrl });
  await client.connect();
  await client.query("begin");
  try {
    const sql = fs.readFileSync(path.join(root, "supabase/migrations/20261111140000_089_tutor_prepare_live_gaps.sql"), "utf8");
    await client.query(sql);

    const editorRow = await client.query(`
      select m.user_id::text as id
      from public.admin_memberships m
      join public.profiles p on p.id = m.user_id
      where m.status = 'active' and m.level = 'super_admin' and p.role = 'admin' and p.is_active = true
      limit 1
    `);
    const editor = editorRow.rows[0]?.id ?? uid();
    if (!editorRow.rows[0]?.id) {
      await client.query(
        `insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
         values ($1::uuid, 'authenticated', 'authenticated', $2, crypt('local-verify', gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now())
         on conflict (id) do nothing`,
        [editor, `089-verify-${editor.slice(0, 8)}@example.local`],
      );
      await client.query(
        `insert into public.profiles (id, role, is_active, full_name) values ($1::uuid, 'admin', true, '089 Verify')
         on conflict (id) do update set role = 'admin', is_active = true`,
        [editor],
      );
      await client.query(
        `insert into public.admin_memberships (user_id, level, status, permissions, delegable, created_by)
         values ($1::uuid, 'super_admin', 'active', '{}', '{}', $1::uuid)
         on conflict (user_id) do update set level = 'super_admin', status = 'active'`,
        [editor],
      );
    }

    let subjectId = MATHS;
    const subject = await client.query(`select id::text as id from public.subjects where id = $1::uuid`, [MATHS]);
    if (!subject.rows[0]) {
      await client.query(
        `insert into public.subjects (id, name, slug, is_active, is_core, display_order)
         values ($1::uuid, 'Mathematics', 'mathematics-089', true, false, 900)`,
        [MATHS],
      );
    } else subjectId = subject.rows[0].id;

    await client.query(`alter table public.tutor_knowledge_sections disable trigger tutor_knowledge_sections_guard`);
    await client.query(`alter table public.tutor_knowledge_originals disable trigger tutor_knowledge_originals_guard`);
    await client.query(`alter table public.tutor_curriculum_files disable trigger tutor_curriculum_files_guard`);
    await client.query(`delete from public.tutor_curriculum_blank_confirmations c using public.tutor_curriculum_files f where c.curriculum_file_id = f.id and f.filename like '089-verify-%'`);
    await client.query(`delete from public.tutor_knowledge_sections s using public.tutor_knowledge_versions v, public.tutor_knowledge_sources src where s.version_id = v.id and v.source_id = src.id and src.document_title like '089 VERIFY%'`);
    await client.query(`delete from public.tutor_knowledge_versions v using public.tutor_knowledge_sources src where v.source_id = src.id and src.document_title like '089 VERIFY%'`);
    await client.query(`delete from public.tutor_knowledge_originals where filename like '089-verify-%'`);
    await client.query(`delete from public.tutor_knowledge_sources where document_title like '089 VERIFY%'`);
    await client.query(`delete from public.tutor_curriculum_files where filename like '089-verify-%'`);
    await client.query(`alter table public.tutor_curriculum_files enable trigger tutor_curriculum_files_guard`);
    await client.query(`alter table public.tutor_knowledge_originals enable trigger tutor_knowledge_originals_guard`);
    await client.query(`alter table public.tutor_knowledge_sections enable trigger tutor_knowledge_sections_guard`);

    // --- Mixed PDF regression: selectable text on page 1, scanned/empty page 2 ---
    const mixedFile = uid();
    const mixedSource = uid();
    const mixedSha = sha(`089-mixed-${mixedFile}`);
    await client.query(
      `insert into public.tutor_curriculum_files (id, filename, content_sha256, byte_size, page_count, status, storage_path, created_by)
       values ($1::uuid, '089-verify-mixed.pdf', $2, 1500007, 2, 'ready', ($1::uuid)::text || '/original.pdf', $3::uuid)`,
      [mixedFile, mixedSha, editor],
    );
    await client.query(
      `insert into public.tutor_knowledge_sources
         (id, country_code, curriculum_code, subject_id, level_code, language_code, document_title, resource_kind, curriculum_batch, created_by)
       values ($1::uuid, 'GH', 'wassce', $2::uuid, 'shs', 'en', '089 VERIFY Mixed', 'syllabus_objective', true, $3::uuid)`,
      [mixedSource, subjectId, editor],
    );
    await client.query(
      `insert into public.tutor_knowledge_originals
         (filename, content_sha256, byte_size, mime_type, curriculum_file_id, range_start, range_end, source_id, extraction_notes, created_by)
       values ('089-verify-mixed.pdf', $1, 10, 'application/pdf', $2::uuid, 1, 2, $3::uuid, array['empty:2']::text[], $4::uuid)`,
      [mixedSha, mixedFile, mixedSource, editor],
    );
    const mixedDraft = await cleanSections(client, [
      { sectionLabel: "Page 1 text", pageStart: 1, pageEnd: 1, bodyText: "Selectable text only on page one of the mixed PDF fixture." },
    ]);
    const mixedHash = await contentHash(client, "089-mixed", mixedDraft);
    const mixedVer = uid();
    await insertVersion(client, {
      id: mixedVer,
      sourceId: mixedSource,
      number: 1,
      label: "089-mixed",
      hash: mixedHash,
      editor,
      sections: mixedDraft,
    });

    const emptyOnly = (await client.query(`select public.tutor_document_empty_text_pages($1::uuid) as pages`, [mixedFile])).rows[0].pages;
    assert.deepEqual(emptyOnly, [2], JSON.stringify(emptyOnly));
    const blanksBefore = (await client.query(`select public.tutor_document_verified_blank_pages($1::uuid) as pages`, [mixedFile])).rows[0].pages;
    assert.deepEqual(blanksBefore, [], JSON.stringify(blanksBefore));

    const mixedScope = (await client.query(`select public.tutor_document_draft_scope($1::uuid) as value`, [mixedVer])).rows[0].value;
    assert.equal(mixedScope.hasUnexplainedGaps, true, JSON.stringify(mixedScope));
    assert.deepEqual(mixedScope.gapPages, [2], JSON.stringify(mixedScope.gapPages));
    assert.deepEqual(mixedScope.emptyPages, [2], JSON.stringify(mixedScope.emptyPages));
    assert.deepEqual(mixedScope.blankPages, [], JSON.stringify(mixedScope.blankPages));
    assert.equal(mixedScope.completePrepared, false, JSON.stringify(mixedScope));

    // Visual blank confirmation resolves without fabricated page-2 text.
    await confirmBlank(client, mixedFile, 2, editor);
    const blanksAfter = (await client.query(`select public.tutor_document_verified_blank_pages($1::uuid) as pages`, [mixedFile])).rows[0].pages;
    assert.deepEqual(blanksAfter, [2], JSON.stringify(blanksAfter));
    const mixedResolved = (await client.query(`select public.tutor_document_draft_scope($1::uuid) as value`, [mixedVer])).rows[0].value;
    assert.equal(mixedResolved.hasUnexplainedGaps, false, JSON.stringify(mixedResolved));
    assert.deepEqual(mixedResolved.gapPages, [], JSON.stringify(mixedResolved.gapPages));
    assert.deepEqual(mixedResolved.blankPages, [2], JSON.stringify(mixedResolved.blankPages));
    assert.deepEqual(mixedResolved.emptyPages, [], JSON.stringify(mixedResolved.emptyPages));
    assert.equal(mixedResolved.completePrepared, true, JSON.stringify(mixedResolved));
    assert.equal((mixedResolved.pages ?? []).includes(2), false, "confirmed blank must not invent section text");

    // --- Maths analog: sibling 41–80 retained; empty:2 needs confirm; missing page blocks ---
    const fileId = uid();
    const lead = uid();
    const sibling = uid();
    const fileSha = sha(`089-${fileId}`);
    await client.query(
      `insert into public.tutor_curriculum_files (id, filename, content_sha256, byte_size, page_count, status, storage_path, created_by)
       values ($1::uuid, '089-verify-math.pdf', $2, 1500004, 80, 'ready', ($1::uuid)::text || '/original.pdf', $3::uuid)`,
      [fileId, fileSha, editor],
    );
    await client.query(
      `insert into public.tutor_knowledge_sources
         (id, country_code, curriculum_code, subject_id, level_code, language_code, document_title, resource_kind, curriculum_batch, created_by)
       values
         ($1::uuid, 'GH', 'wassce', $3::uuid, 'shs', 'en', '089 VERIFY Lead', 'syllabus_objective', true, $4::uuid),
         ($2::uuid, 'GH', 'wassce', $3::uuid, 'shs', 'en', '089 VERIFY Sibling', 'syllabus_objective', true, $4::uuid)`,
      [lead, sibling, subjectId, editor],
    );
    await client.query(
      `insert into public.tutor_knowledge_originals
         (id, filename, content_sha256, byte_size, mime_type, curriculum_file_id, range_start, range_end, source_id, extraction_notes, created_by)
       values
         ($1::uuid, '089-verify-math.pdf', $3, 10, 'application/pdf', $4::uuid, 1, 40, $5::uuid, array['empty:2','empty:99']::text[], $6::uuid),
         ($2::uuid, '089-verify-math.pdf', $3, 10, 'application/pdf', $4::uuid, 41, 80, $7::uuid, array[]::text[], $6::uuid)`,
      [uid(), uid(), fileSha, fileId, lead, editor, sibling],
    );

    const siblingSections = await cleanSections(client, [
      { sectionLabel: "Sibling 41-80", pageStart: 41, pageEnd: 80, bodyText: "Sibling approved maths block spanning pages 41 to 80." },
    ]);
    const siblingHash = await contentHash(client, "089-sib", siblingSections);
    await insertVersion(client, {
      id: uid(),
      sourceId: sibling,
      number: 1,
      label: "089-sib",
      hash: siblingHash,
      editor,
      sections: siblingSections,
      approve: true,
    });

    const leadDraft = await cleanSections(client, [
      { sectionLabel: "Lead page 1", pageStart: 1, pageEnd: 1, bodyText: "Lead page one content for prepare gap verification." },
      { sectionLabel: "Lead pages 3-40", pageStart: 3, pageEnd: 40, bodyText: "Lead pages three to forty content for prepare gap verification." },
    ]);
    const leadHash = await contentHash(client, "089-lead", leadDraft);
    const leadVer = uid();
    await insertVersion(client, {
      id: leadVer,
      sourceId: lead,
      number: 1,
      label: "089-lead",
      hash: leadHash,
      editor,
      sections: leadDraft,
    });

    const beforeConfirm = (await client.query(`select public.tutor_document_draft_scope($1::uuid) as value`, [leadVer])).rows[0].value;
    assert.equal(beforeConfirm.hasUnexplainedGaps, true, JSON.stringify(beforeConfirm));
    assert.ok((beforeConfirm.gapPages ?? []).includes(2), JSON.stringify(beforeConfirm.gapPages));
    assert.ok((beforeConfirm.emptyPages ?? []).includes(2), JSON.stringify(beforeConfirm.emptyPages));
    assert.equal((beforeConfirm.siblingLivePages ?? []).length, 40, JSON.stringify(beforeConfirm.siblingLivePages));
    assert.equal(beforeConfirm.completePrepared, false, JSON.stringify(beforeConfirm));

    await confirmBlank(client, fileId, 2, editor);
    const scope = (await client.query(`select public.tutor_document_draft_scope($1::uuid) as value`, [leadVer])).rows[0].value;
    assert.equal(scope.hasUnexplainedGaps, false, JSON.stringify(scope));
    assert.deepEqual(scope.gapPages, [], JSON.stringify(scope.gapPages));
    assert.deepEqual(scope.blankPages, [2], JSON.stringify(scope.blankPages));
    assert.equal(scope.completePrepared, true, JSON.stringify(scope));

    // Genuine missing page still blocks.
    const missingFile = uid();
    const missingSource = uid();
    const missingFileSha = sha(`089-missing-${missingFile}`);
    await client.query(
      `insert into public.tutor_curriculum_files (id, filename, content_sha256, byte_size, page_count, status, storage_path, created_by)
       values ($1::uuid, '089-verify-missing.pdf', $2, 1500006, 40, 'ready', ($1::uuid)::text || '/original.pdf', $3::uuid)`,
      [missingFile, missingFileSha, editor],
    );
    await client.query(
      `insert into public.tutor_knowledge_sources
         (id, country_code, curriculum_code, subject_id, level_code, language_code, document_title, resource_kind, curriculum_batch, created_by)
       values ($1::uuid, 'GH', 'wassce', $2::uuid, 'shs', 'en', '089 VERIFY Missing', 'syllabus_objective', true, $3::uuid)`,
      [missingSource, subjectId, editor],
    );
    await client.query(
      `insert into public.tutor_knowledge_originals
         (filename, content_sha256, byte_size, mime_type, curriculum_file_id, range_start, range_end, source_id, extraction_notes, created_by)
       values ('089-verify-missing.pdf', $1, 10, 'application/pdf', $2::uuid, 1, 40, $3::uuid, array['empty:2']::text[], $4::uuid)`,
      [missingFileSha, missingFile, missingSource, editor],
    );
    await confirmBlank(client, missingFile, 2, editor);
    const missingDraft = await cleanSections(client, [
      { sectionLabel: "Lead page 1", pageStart: 1, pageEnd: 1, bodyText: "Lead page one content for prepare gap verification." },
      { sectionLabel: "Lead pages 3-9", pageStart: 3, pageEnd: 9, bodyText: "Lead pages three to nine content for prepare gap verification." },
      { sectionLabel: "Lead pages 11-40", pageStart: 11, pageEnd: 40, bodyText: "Lead pages eleven to forty content for prepare gap verification." },
    ]);
    const missingHash = await contentHash(client, "089-lead-missing", missingDraft);
    const missingVer = uid();
    await insertVersion(client, {
      id: missingVer,
      sourceId: missingSource,
      number: 1,
      label: "089-lead-missing",
      hash: missingHash,
      editor,
      sections: missingDraft,
    });
    const missingScope = (await client.query(`select public.tutor_document_draft_scope($1::uuid) as value`, [missingVer])).rows[0].value;
    assert.deepEqual(missingScope.gapPages, [10], JSON.stringify(missingScope.gapPages));
    assert.equal(missingScope.completePrepared, false, JSON.stringify(missingScope));

    // Approve lead and reload coverage/status with confirmed blank.
    await client.query(
      `update public.tutor_knowledge_versions set status = 'approved', approved_by = $2::uuid, approved_at = now() where id = $1::uuid`,
      [leadVer, editor],
    );
    const coverage = (await client.query(
      `select public.tutor_document_approved_coverage($1::uuid, $2::uuid) as value`,
      [fileId, lead],
    )).rows[0].value;
    assert.ok((coverage.blankPages ?? []).includes(2), JSON.stringify(coverage));
    assert.equal((coverage.pages ?? []).includes(2), false, "blank pages stay out of approved text pages");
    assert.equal(coverage.complete, true, JSON.stringify(coverage));

    const extracted = (await client.query(
      `select public.tutor_knowledge_page_coverage(
         (
           select coalesce(jsonb_agg(jsonb_build_object('start', o.range_start, 'end', o.range_end)), '[]'::jsonb)
           from public.tutor_knowledge_originals o
           where o.curriculum_file_id = $1::uuid and o.range_start is not null
         ),
         80
       ) as value`,
      [fileId],
    )).rows[0].value;
    const status = (await client.query(
      `select public.tutor_document_display_status('approved', false, $1::jsonb, $2::jsonb, 80) as value`,
      [JSON.stringify(coverage), JSON.stringify(extracted)],
    )).rows[0].value;
    assert.equal(status, "approved", JSON.stringify({ status, coverage }));

    await client.query("rollback");
    console.log("PASS 089 empty:N unresolved until visual blank confirm; sibling retain; missing still blocks");
  } catch (error) {
    try { await client.query("rollback"); } catch { /* ignore */ }
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
