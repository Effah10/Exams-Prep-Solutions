#!/usr/bin/env node
/**
 * Local regression for migration 089:
 * - Per-page completeness (prepared ∪ sibling live ∪ verified blanks), never count >= total
 * - empty:N only counts inside original range + PDF bounds
 * - Blank pages stay separate from approved text pages in coverage/status
 * - Maths-like fixture: retained sibling 41–80, blank page 2, genuine missing still blocks
 * - After lead approval, list/editor coverage reload stays coherent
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
    await client.query(`delete from public.tutor_knowledge_sections s using public.tutor_knowledge_versions v, public.tutor_knowledge_sources src where s.version_id = v.id and v.source_id = src.id and src.document_title like '089 VERIFY%'`);
    await client.query(`delete from public.tutor_knowledge_versions v using public.tutor_knowledge_sources src where v.source_id = src.id and src.document_title like '089 VERIFY%'`);
    await client.query(`delete from public.tutor_knowledge_originals where filename like '089-verify-%'`);
    await client.query(`delete from public.tutor_knowledge_sources where document_title like '089 VERIFY%'`);
    await client.query(`delete from public.tutor_curriculum_files where filename like '089-verify-%'`);
    await client.query(`alter table public.tutor_curriculum_files enable trigger tutor_curriculum_files_guard`);
    await client.query(`alter table public.tutor_knowledge_originals enable trigger tutor_knowledge_originals_guard`);
    await client.query(`alter table public.tutor_knowledge_sections enable trigger tutor_knowledge_sections_guard`);

    const fileId = uid();
    const lead = uid();
    const sibling = uid();
    const fileSha = sha(`089-${fileId}`);
    // 80-page Maths analog: lead 1–40 (blank 2), sibling retained 41–80 (like 341–380).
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

    // empty:2 valid; empty:99 invalid (outside lead range); empty:999 outside PDF bounds.
    await client.query(
      `insert into public.tutor_knowledge_originals
         (id, filename, content_sha256, byte_size, mime_type, curriculum_file_id, range_start, range_end, source_id, extraction_notes, created_by)
       values
         ($1::uuid, '089-verify-math.pdf', $3, 10, 'application/pdf', $4::uuid, 1, 40, $5::uuid, array['empty:2','empty:99','empty:999']::text[], $6::uuid),
         ($2::uuid, '089-verify-math.pdf', $3, 10, 'application/pdf', $4::uuid, 41, 80, $7::uuid, array[]::text[], $6::uuid)`,
      [uid(), uid(), fileSha, fileId, lead, editor, sibling],
    );

    const blanks = (await client.query(`select public.tutor_document_verified_blank_pages($1::uuid) as pages`, [fileId])).rows[0].pages;
    assert.deepEqual(blanks, [2], JSON.stringify(blanks));

    const siblingSections = await cleanSections(client, [
      { sectionLabel: "Sibling 41-80", pageStart: 41, pageEnd: 80, bodyText: "Sibling approved maths block spanning pages 41 to 80." },
    ]);
    const siblingHash = await contentHash(client, "089-sib", siblingSections);
    const siblingVer = uid();
    await insertVersion(client, {
      id: siblingVer,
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

    const scope = (await client.query(`select public.tutor_document_draft_scope($1::uuid) as value`, [leadVer])).rows[0].value;
    assert.equal(scope.hasUnexplainedGaps, false, JSON.stringify(scope));
    assert.deepEqual(scope.gapPages, [], JSON.stringify(scope.gapPages));
    assert.deepEqual(scope.emptyPages, [2], JSON.stringify(scope.emptyPages));
    assert.ok((scope.unresolvedEmptyNotes ?? []).includes(99), JSON.stringify(scope.unresolvedEmptyNotes));
    assert.ok((scope.unresolvedEmptyNotes ?? []).includes(999), JSON.stringify(scope.unresolvedEmptyNotes));
    assert.equal((scope.siblingLivePages ?? []).length, 40, JSON.stringify(scope.siblingLivePages));
    assert.equal(scope.extractedPreparedComplete, true, JSON.stringify(scope));
    assert.equal(scope.completePrepared, true, JSON.stringify(scope));
    // Per-page completeness must not rely on distinct count >= total alone.
    assert.equal(
      new Set([...(scope.pages ?? []), ...(scope.siblingLivePages ?? []), ...(scope.emptyPages ?? [])]).size >= 80,
      true,
    );

    // Genuine missing extracted page still blocks (own PDF; unique curriculum range).
    const missingSource = uid();
    const missingFile = uid();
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
    assert.equal(missingScope.hasUnexplainedGaps, true, JSON.stringify(missingScope));
    assert.deepEqual(missingScope.gapPages, [10], JSON.stringify(missingScope.gapPages));
    assert.equal(missingScope.completePrepared, false, JSON.stringify(missingScope));

    // Approve the complete lead revision and reload coverage/status.
    await client.query(
      `update public.tutor_knowledge_versions
       set status = 'approved', approved_by = $2::uuid, approved_at = now()
       where id = $1::uuid`,
      [leadVer, editor],
    );

    const coverage = (await client.query(
      `select public.tutor_document_approved_coverage($1::uuid, $2::uuid) as value`,
      [fileId, lead],
    )).rows[0].value;
    assert.ok((coverage.blankPages ?? []).includes(2), JSON.stringify(coverage));
    assert.equal((coverage.pages ?? []).includes(2), false, "blank pages stay out of approved text pages");
    assert.ok((coverage.pages ?? []).includes(1) && (coverage.pages ?? []).includes(41) && (coverage.pages ?? []).includes(80), JSON.stringify(coverage.pages));
    assert.equal(coverage.complete, true, JSON.stringify(coverage));
    assert.deepEqual(coverage.gaps, [], JSON.stringify(coverage.gaps));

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

    // Same-source approved missing from draft remains a real gap (supersede protection).
    const same = uid();
    await client.query(
      `insert into public.tutor_knowledge_sources
         (id, country_code, curriculum_code, subject_id, level_code, language_code, document_title, resource_kind, curriculum_batch, created_by)
       values ($1::uuid, 'GH', 'wassce', $2::uuid, 'shs', 'en', '089 VERIFY Same', 'syllabus_objective', true, $3::uuid)`,
      [same, subjectId, editor],
    );
    const sameFile = uid();
    await client.query(
      `insert into public.tutor_curriculum_files (id, filename, content_sha256, byte_size, page_count, status, storage_path, created_by)
       values ($1::uuid, '089-verify-same.pdf', $2, 1500005, 10, 'ready', ($1::uuid)::text || '/original.pdf', $3::uuid)`,
      [sameFile, sha(`089-same-${sameFile}`), editor],
    );
    await client.query(
      `insert into public.tutor_knowledge_originals
         (filename, content_sha256, byte_size, mime_type, curriculum_file_id, range_start, range_end, source_id, created_by)
       values ('089-verify-same.pdf', $1, 10, 'application/pdf', $2::uuid, 1, 10, $3::uuid, $4::uuid)`,
      [sha(`089-same-${sameFile}`), sameFile, same, editor],
    );
    const approvedSame = await cleanSections(client, [
      { sectionLabel: "Approved 6-10", pageStart: 6, pageEnd: 10, bodyText: "Approved same-source block that will be superseded." },
    ]);
    const approvedHash = await contentHash(client, "089-same", approvedSame);
    const approvedVer = uid();
    await insertVersion(client, {
      id: approvedVer,
      sourceId: same,
      number: 1,
      label: "089-same",
      hash: approvedHash,
      editor,
      sections: approvedSame,
      approve: true,
    });
    const draftSame = await cleanSections(client, [
      { sectionLabel: "Draft 1-5", pageStart: 1, pageEnd: 5, bodyText: "Draft covers only the first five pages of the same source." },
    ]);
    const draftHash = await contentHash(client, "089-same", draftSame);
    const draftVer = uid();
    await insertVersion(client, {
      id: draftVer,
      sourceId: same,
      number: 2,
      label: "089-same",
      hash: draftHash,
      editor,
      sections: draftSame,
    });
    const sameScope = (await client.query(`select public.tutor_document_draft_scope($1::uuid) as value`, [draftVer])).rows[0].value;
    assert.equal(sameScope.hasUnexplainedGaps, true, JSON.stringify(sameScope));
    assert.deepEqual(sameScope.gapPages, [6, 7, 8, 9, 10], JSON.stringify(sameScope.gapPages));

    await client.query("rollback");
    console.log("PASS 089 per-page completeness, validated blanks, sibling retain, missing page blocks, post-approve status");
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
