#!/usr/bin/env node
/**
 * Local regression for migration 089 prepare gaps:
 * - Sibling approved pages remain live and are not unexplained gaps
 * - empty:N blank pages are not unexplained gaps
 * - Same-source approved pages missing from the draft remain real gaps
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

    // Lead owns 1–40 (blank page 2). Sibling owns approved 41–80 on a distinct range.
    await client.query(
      `insert into public.tutor_knowledge_originals
         (id, filename, content_sha256, byte_size, mime_type, curriculum_file_id, range_start, range_end, source_id, extraction_notes, created_by)
       values
         ($1::uuid, '089-verify-math.pdf', $3, 10, 'application/pdf', $4::uuid, 1, 40, $5::uuid, array['empty:2']::text[], $6::uuid),
         ($2::uuid, '089-verify-math.pdf', $3, 10, 'application/pdf', $4::uuid, 41, 80, $7::uuid, array[]::text[], $6::uuid)`,
      [uid(), uid(), fileSha, fileId, lead, editor, sibling],
    );

    // Sibling approved keeps pages 41–80 live after lead approval.
    const siblingSections = [{ sectionLabel: "Sibling 41-80", pageStart: 41, pageEnd: 80, bodyText: "Sibling approved maths block spanning pages 41 to 80." }];
    const cleanedSibling = (await client.query(`select public.tutor_knowledge_clean_sections($1::jsonb) as sections`, [JSON.stringify(siblingSections)])).rows[0].sections;
    const siblingHash = (await client.query(`select public.tutor_knowledge_content_hash($1, null, null, $2::jsonb) as hash`, ["089-sib", JSON.stringify(cleanedSibling)])).rows[0].hash;
    const siblingVer = uid();
    await client.query(
      `insert into public.tutor_knowledge_versions (id, source_id, version_number, status, provenance_label, content_sha256, created_by)
       values ($1::uuid, $2::uuid, 1, 'draft', '089-sib', $3, $4::uuid)`,
      [siblingVer, sibling, siblingHash, editor],
    );
    for (const section of cleanedSibling) {
      await client.query(
        `insert into public.tutor_knowledge_sections (version_id, section_order, section_label, page_start, page_end, body_text)
         values ($1::uuid, $2, $3, $4, $5, $6)`,
        [siblingVer, section.order, section.label, section.pageStart, section.pageEnd, section.text],
      );
    }
    await client.query(
      `update public.tutor_knowledge_versions set status = 'approved', approved_by = $2::uuid, approved_at = now() where id = $1::uuid`,
      [siblingVer, editor],
    );

    // Lead draft covers only pages 1 and 3–40 (skips blank 2) — missing 41–80 intentionally.
    const leadDraft = [
      { sectionLabel: "Lead page 1", pageStart: 1, pageEnd: 1, bodyText: "Lead page one content for prepare gap verification." },
      { sectionLabel: "Lead pages 3-40", pageStart: 3, pageEnd: 40, bodyText: "Lead pages three to forty content for prepare gap verification." },
    ];
    const cleanedLead = (await client.query(`select public.tutor_knowledge_clean_sections($1::jsonb) as sections`, [JSON.stringify(leadDraft)])).rows[0].sections;
    const leadHash = (await client.query(`select public.tutor_knowledge_content_hash($1, null, null, $2::jsonb) as hash`, ["089-lead", JSON.stringify(cleanedLead)])).rows[0].hash;
    const leadVer = uid();
    await client.query(
      `insert into public.tutor_knowledge_versions (id, source_id, version_number, status, provenance_label, content_sha256, created_by)
       values ($1::uuid, $2::uuid, 1, 'draft', '089-lead', $3, $4::uuid)`,
      [leadVer, lead, leadHash, editor],
    );
    for (const section of cleanedLead) {
      await client.query(
        `insert into public.tutor_knowledge_sections (version_id, section_order, section_label, page_start, page_end, body_text)
         values ($1::uuid, $2, $3, $4, $5, $6)`,
        [leadVer, section.order, section.label, section.pageStart, section.pageEnd, section.text],
      );
    }

    const scope = (await client.query(`select public.tutor_document_draft_scope($1::uuid) as value`, [leadVer])).rows[0].value;
    assert.equal(scope.hasUnexplainedGaps, false, JSON.stringify(scope));
    assert.deepEqual(scope.gapPages, [], JSON.stringify(scope.gapPages));
    assert.ok((scope.emptyPages ?? []).includes(2), JSON.stringify(scope.emptyPages));
    assert.equal((scope.siblingLivePages ?? []).length, 40, JSON.stringify(scope.siblingLivePages));
    assert.equal(scope.extractedPreparedComplete, true, JSON.stringify(scope));

    // Same-source approved missing from draft remains a real gap.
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
    const approvedSame = [{ sectionLabel: "Approved 6-10", pageStart: 6, pageEnd: 10, bodyText: "Approved same-source block that will be superseded." }];
    const cleanedApproved = (await client.query(`select public.tutor_knowledge_clean_sections($1::jsonb) as sections`, [JSON.stringify(approvedSame)])).rows[0].sections;
    const approvedHash = (await client.query(`select public.tutor_knowledge_content_hash($1, null, null, $2::jsonb) as hash`, ["089-same", JSON.stringify(cleanedApproved)])).rows[0].hash;
    const approvedVer = uid();
    await client.query(
      `insert into public.tutor_knowledge_versions (id, source_id, version_number, status, provenance_label, content_sha256, created_by)
       values ($1::uuid, $2::uuid, 1, 'draft', '089-same', $3, $4::uuid)`,
      [approvedVer, same, approvedHash, editor],
    );
    for (const section of cleanedApproved) {
      await client.query(
        `insert into public.tutor_knowledge_sections (version_id, section_order, section_label, page_start, page_end, body_text)
         values ($1::uuid, $2, $3, $4, $5, $6)`,
        [approvedVer, section.order, section.label, section.pageStart, section.pageEnd, section.text],
      );
    }
    await client.query(
      `update public.tutor_knowledge_versions set status = 'approved', approved_by = $2::uuid, approved_at = now() where id = $1::uuid`,
      [approvedVer, editor],
    );
    const draftSame = [{ sectionLabel: "Draft 1-5", pageStart: 1, pageEnd: 5, bodyText: "Draft covers only the first five pages of the same source." }];
    const cleanedDraft = (await client.query(`select public.tutor_knowledge_clean_sections($1::jsonb) as sections`, [JSON.stringify(draftSame)])).rows[0].sections;
    const draftHash = (await client.query(`select public.tutor_knowledge_content_hash($1, null, null, $2::jsonb) as hash`, ["089-same", JSON.stringify(cleanedDraft)])).rows[0].hash;
    const draftVer = uid();
    await client.query(
      `insert into public.tutor_knowledge_versions (id, source_id, version_number, status, provenance_label, content_sha256, created_by)
       values ($1::uuid, $2::uuid, 2, 'draft', '089-same', $3, $4::uuid)`,
      [draftVer, same, draftHash, editor],
    );
    for (const section of cleanedDraft) {
      await client.query(
        `insert into public.tutor_knowledge_sections (version_id, section_order, section_label, page_start, page_end, body_text)
         values ($1::uuid, $2, $3, $4, $5, $6)`,
        [draftVer, section.order, section.label, section.pageStart, section.pageEnd, section.text],
      );
    }
    const sameScope = (await client.query(`select public.tutor_document_draft_scope($1::uuid) as value`, [draftVer])).rows[0].value;
    assert.equal(sameScope.hasUnexplainedGaps, true, JSON.stringify(sameScope));
    assert.deepEqual(sameScope.gapPages, [6, 7, 8, 9, 10], JSON.stringify(sameScope.gapPages));

    await client.query("rollback");
    console.log("PASS 089 sibling live pages + blank empty:N are not gaps; same-source supersede gaps remain");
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
