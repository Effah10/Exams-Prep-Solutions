#!/usr/bin/env node
/**
 * Local regression for migration 088 + consolidated correction save:
 * - 385-page fragmented Mathematics fixture (80 approved, 305 awaiting)
 * - admin_find_tutor_source exposes the same document status / coverage as the list
 * - correction draft with sections outside the open fragment (381–385) but inside
 *   extracted coverage saves; pages in holes remain rejected in TS helpers
 * - prepare → acknowledge → approve keeps edited metadata and expected sections
 *
 *   CONFIRM_TUTOR_088_VERIFY=1 node scripts/_verify-088-consolidated-range.mjs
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
if (process.env.CONFIRM_TUTOR_088_VERIFY !== "1") {
  console.error("Refusing to run: set CONFIRM_TUTOR_088_VERIFY=1");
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
const PDF_BYTES = 1_500_003;
const TITLE = "088 VERIFY Mathematics Curriculum";

async function rpc(client, userId, fn, args = []) {
  const placeholders = args.map((_, i) => `$${i + 1}`).join(", ");
  const sp = `sp_${uid().replace(/-/g, "")}`;
  await client.query(`savepoint ${sp}`);
  try {
    await client.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId]);
    await client.query(`select set_config('request.jwt.claim.role', 'authenticated', true)`);
    await client.query("set local role authenticated");
    const out = await client.query(`select public.${fn}(${placeholders}) as value`, args);
    await client.query("set local role postgres");
    await client.query(`release savepoint ${sp}`);
    return { ok: true, data: out.rows[0]?.value ?? null };
  } catch (error) {
    try {
      await client.query(`rollback to savepoint ${sp}`);
    } catch {
      /* ignore */
    }
    try {
      await client.query(`release savepoint ${sp}`);
      await client.query("set local role postgres");
    } catch {
      /* ignore */
    }
    return { ok: false, error: error.message ?? String(error) };
  }
}

async function findOrSeedEditor(client) {
  const out = await client.query(`
    select m.user_id::text as id
    from public.admin_memberships m
    join public.profiles p on p.id = m.user_id
    where m.status = 'active' and m.level = 'super_admin' and p.role = 'admin' and p.is_active = true
    limit 1
  `);
  if (out.rows[0]?.id) return out.rows[0].id;
  const editor = uid();
  await client.query(
    `insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
     values ($1::uuid, 'authenticated', 'authenticated', $2, crypt('local-verify', gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now())
     on conflict (id) do nothing`,
    [editor, `088-verify-${editor.slice(0, 8)}@example.local`],
  );
  await client.query(
    `insert into public.profiles (id, role, is_active, full_name)
     values ($1::uuid, 'admin', true, '088 Verify Admin')
     on conflict (id) do update set role = 'admin', is_active = true`,
    [editor],
  );
  await client.query(
    `insert into public.admin_memberships (user_id, level, status, permissions, delegable, created_by)
     values ($1::uuid, 'super_admin', 'active', '{}', '{}', $1::uuid)
     on conflict (user_id) do update set level = 'super_admin', status = 'active'`,
    [editor],
  );
  return editor;
}

async function resolveSubject(client, preferredId, name) {
  const byId = await client.query(`select id::text as id from public.subjects where id = $1::uuid`, [preferredId]);
  if (byId.rows[0]?.id) return byId.rows[0].id;
  const byName = await client.query(
    `select id::text as id from public.subjects where lower(name) = lower($1) order by is_active desc, id limit 1`,
    [name],
  );
  if (byName.rows[0]?.id) return byName.rows[0].id;
  const slug = `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48)}-${preferredId.slice(0, 8)}`;
  await client.query(
    `insert into public.subjects (id, name, slug, is_active, is_core, display_order)
     values ($1::uuid, $2, $3, true, false, 900)`,
    [preferredId, name, slug],
  );
  return preferredId;
}

function pageSections(labelPrefix, start, end) {
  const sections = [];
  for (let page = start; page <= end; page += 1) {
    sections.push({
      sectionLabel: `${labelPrefix} ${page}`,
      pageStart: page,
      pageEnd: page,
      bodyText: `${labelPrefix} body page ${page}`,
    });
  }
  return sections;
}

async function withGuardsOff(client, work) {
  await client.query(`alter table public.tutor_knowledge_sections disable trigger tutor_knowledge_sections_guard`);
  await client.query(`alter table public.tutor_knowledge_originals disable trigger tutor_knowledge_originals_guard`);
  await client.query(`alter table public.tutor_curriculum_files disable trigger tutor_curriculum_files_guard`);
  try {
    return await work();
  } finally {
    await client.query(`alter table public.tutor_curriculum_files enable trigger tutor_curriculum_files_guard`);
    await client.query(`alter table public.tutor_knowledge_originals enable trigger tutor_knowledge_originals_guard`);
    await client.query(`alter table public.tutor_knowledge_sections enable trigger tutor_knowledge_sections_guard`);
  }
}

async function cleanup(client) {
  await withGuardsOff(client, async () => {
    await client.query(`
      delete from public.tutor_section_embeddings e
      using public.tutor_knowledge_sections s
      join public.tutor_knowledge_versions v on v.id = s.version_id
      join public.tutor_knowledge_sources src on src.id = v.source_id
      where e.section_id = s.id and src.document_title like '088 VERIFY%'
    `);
    await client.query(`
      delete from public.tutor_knowledge_sections s
      using public.tutor_knowledge_versions v
      join public.tutor_knowledge_sources src on src.id = v.source_id
      where s.version_id = v.id and src.document_title like '088 VERIFY%'
    `);
    await client.query(`
      delete from public.tutor_knowledge_versions v
      using public.tutor_knowledge_sources src
      where v.source_id = src.id and src.document_title like '088 VERIFY%'
    `);
    await client.query(`
      delete from public.tutor_knowledge_workspaces w
      using public.tutor_knowledge_originals o
      where w.original_id = o.id and o.filename like '088-verify-%'
    `);
    await client.query(`delete from public.tutor_knowledge_originals where filename like '088-verify-%'`);
    await client.query(`delete from public.tutor_knowledge_sources where document_title like '088 VERIFY%'`);
    await client.query(`delete from public.tutor_curriculum_files where filename like '088-verify-%'`);
  });
}

function extractionTextForRange(start, end) {
  let text = "";
  for (let page = start; page <= end; page += 1) {
    text += `--- pdf-page ${page} ---\n# Math page ${page}\nBody for mathematics page ${page}.\n`;
  }
  return text;
}

async function seedMath385(client, editor, subjectId) {
  const fileId = uid();
  const sourceId = uid();
  const fileSha = sha(`088-math-385-${fileId}`);
  const provenance = "088-local-verify-publisher";
  const originals = [];

  await client.query(
    `insert into public.tutor_curriculum_files
       (id, filename, content_sha256, byte_size, page_count, status, storage_path, created_by)
     values ($1::uuid, $2, $3, $4, 385, 'ready', ($1::uuid)::text || '/original.pdf', $5::uuid)`,
    [fileId, "088-verify-math-385.pdf", fileSha, PDF_BYTES, editor],
  );
  await client.query(
    `insert into public.tutor_knowledge_sources
       (id, country_code, curriculum_code, subject_id, level_code, language_code, document_title, resource_kind, curriculum_batch, created_by)
     values ($1::uuid, 'GH', 'wassce', $2::uuid, 'shs', 'en', $3, 'syllabus_objective', true, $4::uuid)`,
    [sourceId, subjectId, TITLE, editor],
  );

  const ranges = [];
  for (let start = 1; start <= 280; start += 40) {
    ranges.push({ start, end: start + 39, linked: false });
  }
  ranges.push({ start: 281, end: 300, linked: false });
  ranges.push({ start: 301, end: 340, linked: true });
  ranges.push({ start: 341, end: 380, linked: true });
  ranges.push({ start: 381, end: 385, linked: true });

  let createdOffset = 0;
  for (const range of ranges) {
    const originalId = uid();
    originals.push({ ...range, originalId });
    createdOffset += 1;
    // Unlinked early ranges keep extraction_text so prepare can materialize them.
    // Linked 301–385 match the production lead + approved fragment shape.
    await client.query(
      `insert into public.tutor_knowledge_originals
         (id, filename, content_sha256, byte_size, mime_type, original_bytes, curriculum_file_id,
          range_start, range_end, source_id, extraction_text, created_by, created_at)
       values ($1::uuid, $2, $3, 10, 'application/pdf', null, $4::uuid, $5, $6, $7::uuid, $8, $9::uuid,
               now() + ($10::text || ' milliseconds')::interval)`,
      [
        originalId,
        "088-verify-math-385.pdf",
        fileSha,
        fileId,
        range.start,
        range.end,
        range.linked ? sourceId : null,
        extractionTextForRange(range.start, range.end),
        editor,
        String(createdOffset),
      ],
    );
  }

  // Approved live version covers 301–380 (80 pages), matching the list screenshot.
  // Two range sections stay under the clean_sections row limit while expanding to 80 pages.
  const approvedInput = [
    { sectionLabel: "Approved 301-340", pageStart: 301, pageEnd: 340, bodyText: "Approved maths block A spanning PDF pages 301 to 340." },
    { sectionLabel: "Approved 341-380", pageStart: 341, pageEnd: 380, bodyText: "Approved maths block B spanning PDF pages 341 to 380." },
  ];
  const cleanedApproved = (await client.query(
    `select public.tutor_knowledge_clean_sections($1::jsonb) as sections`,
    [JSON.stringify(approvedInput)],
  )).rows[0].sections;
  const approvedHash = (await client.query(
    `select public.tutor_knowledge_content_hash($1, null, null, $2::jsonb) as hash`,
    [provenance, JSON.stringify(cleanedApproved)],
  )).rows[0].hash;
  const approvedVer = uid();
  await client.query(
    `insert into public.tutor_knowledge_versions
       (id, source_id, version_number, status, provenance_label, content_sha256, created_by)
     values ($1::uuid, $2::uuid, 1, 'draft', $3, $4, $5::uuid)`,
    [approvedVer, sourceId, provenance, approvedHash, editor],
  );
  for (const section of cleanedApproved) {
    await client.query(
      `insert into public.tutor_knowledge_sections
         (version_id, section_order, section_label, page_start, page_end, body_text)
       values ($1::uuid, $2, $3, $4, $5, $6)`,
      [approvedVer, section.order, section.label, section.pageStart, section.pageEnd, section.text],
    );
  }
  await client.query(
    `update public.tutor_knowledge_versions
     set status = 'approved', approved_by = $2::uuid, approved_at = now()
     where id = $1::uuid`,
    [approvedVer, editor],
  );

  // Correction draft mirrors the production failure: open fragment is 381–385,
  // but sections already consolidate extracted pages outside that fragment
  // (early pages + the live approved 301–380 block).
  const draftInput = [
    ...pageSections("Draft", 1, 2),
    { sectionLabel: "Draft 301-340", pageStart: 301, pageEnd: 340, bodyText: "Draft keeps approved maths block A spanning PDF pages 301 to 340." },
    { sectionLabel: "Draft 341-380", pageStart: 341, pageEnd: 380, bodyText: "Draft keeps approved maths block B spanning PDF pages 341 to 380." },
    ...pageSections("Draft", 381, 385),
  ];
  const cleanedDraft = (await client.query(
    `select public.tutor_knowledge_clean_sections($1::jsonb) as sections`,
    [JSON.stringify(draftInput)],
  )).rows[0].sections;
  const draftHash = (await client.query(
    `select public.tutor_knowledge_content_hash($1, null, null, $2::jsonb) as hash`,
    [provenance, JSON.stringify(cleanedDraft)],
  )).rows[0].hash;
  const draftVer = uid();
  await client.query(
    `insert into public.tutor_knowledge_versions
       (id, source_id, version_number, status, provenance_label, content_sha256, created_by)
     values ($1::uuid, $2::uuid, 2, 'draft', $3, $4, $5::uuid)`,
    [draftVer, sourceId, provenance, draftHash, editor],
  );
  for (const section of cleanedDraft) {
    await client.query(
      `insert into public.tutor_knowledge_sections
         (version_id, section_order, section_label, page_start, page_end, body_text)
       values ($1::uuid, $2, $3, $4, $5, $6)`,
      [draftVer, section.order, section.label, section.pageStart, section.pageEnd, section.text],
    );
  }

  const tailOriginal = originals.find((item) => item.start === 381);
  return {
    fileId,
    sourceId,
    approvedVer,
    draftVer,
    draftHash,
    provenance,
    tailOriginalId: tailOriginal.originalId,
    ranges,
    cleanedDraft,
  };
}

async function applyMigration088(client) {
  const migrationPath = path.join(root, "supabase", "migrations", "20261111120000_088_tutor_consolidated_range_and_status.sql");
  const sql = fs.readFileSync(migrationPath, "utf8");
  await client.query(sql);
}

async function loadCoverageHelpers() {
  const resolved = path.resolve(root, "src/lib/tutor/knowledge/curriculum-range.ts");
  return import(`file:///${resolved.replace(/\\/g, "/")}`);
}

async function main() {
  console.log(`Using local DB ${dbUrl.replace(/:[^:@/]+@/, ":****@")}`);
  const client = new pg.Client({ connectionString: dbUrl });
  await client.connect();
  await client.query("begin");
  try {
    await applyMigration088(client);
    const editor = await findOrSeedEditor(client);
    const subjectId = await resolveSubject(client, MATHS, "Mathematics");
    await cleanup(client);
    const seed = await seedMath385(client, editor, subjectId);

    const found = await rpc(client, editor, "admin_find_tutor_source", [seed.sourceId]);
    assert.equal(found.ok, true, `find: ${found.error}`);
    assert.equal(found.data.documentStatus, "mixed", JSON.stringify(found.data));
    assert.equal(found.data.approvedPageCount, 80, JSON.stringify(found.data));
    assert.equal(found.data.extractedPageCount, 385, JSON.stringify(found.data));
    assert.equal(found.data.originalId, seed.tailOriginalId, "find should surface the latest original (381–385)");

    const batch = await rpc(client, editor, "admin_read_tutor_curriculum_batch", [seed.tailOriginalId]);
    assert.equal(batch.ok, true, `batch: ${batch.error}`);
    assert.equal(batch.data.rangeStart, 381);
    assert.equal(batch.data.rangeEnd, 385);
    assert.ok(Array.isArray(batch.data.ranges) && batch.data.ranges.length > 1, "batch must list sibling ranges");

    const {
      parseTutorCurriculumBatch,
      tutorSectionOutsideAuthorizedPages,
      tutorSectionOutsideBatch,
      tutorSectionOutsideExtractedCoverage,
    } = await loadCoverageHelpers();
    const continuation = parseTutorCurriculumBatch(batch.data);
    assert.ok(continuation, "continuation parse");
    assert.equal(continuation.rangeStart, 381);
    assert.equal(continuation.ranges.length > 1, true);

    // Exact production mismatch: fragment check fails for consolidated draft pages.
    for (const section of seed.cleanedDraft) {
      const frag = tutorSectionOutsideBatch(
        { start: continuation.rangeStart, end: continuation.rangeEnd },
        { pageStart: section.pageStart, pageEnd: section.pageEnd },
      );
      const doc = tutorSectionOutsideAuthorizedPages(
        continuation,
        { pageStart: section.pageStart, pageEnd: section.pageEnd },
        "document",
      );
      if (section.pageStart < 381) {
        assert.equal(frag, true, `fragment must refuse page ${section.pageStart}`);
        assert.equal(doc, false, `document must allow extracted page ${section.pageStart}`);
      }
    }
    assert.equal(
      tutorSectionOutsideAuthorizedPages(continuation, { pageStart: 386, pageEnd: 386 }, "document"),
      true,
      "page outside extracted coverage must stay rejected",
    );
    // Min–max envelope would wrongly allow 250 if only ends were checked; require every page covered.
    assert.equal(
      tutorSectionOutsideExtractedCoverage(
        [{ start: 1, end: 40 }, { start: 301, end: 385 }],
        { pageStart: 250, pageEnd: 250 },
      ),
      true,
      "holes between extracted spans must stay rejected",
    );
    assert.equal(
      tutorSectionOutsideAuthorizedPages(continuation, { pageStart: 301, pageEnd: 301 }, "fragment"),
      true,
      "standalone / workspace fragment mode stays strict",
    );

    // Edit metadata → save correction draft (sections unchanged, provenance updated).
    const editedProvenance = `${seed.provenance} · edited metadata`;
    const saveSections = seed.cleanedDraft.map((section) => ({
      sectionLabel: section.label,
      pageStart: section.pageStart,
      pageEnd: section.pageEnd,
      bodyText: section.text,
    }));
    const saved = await rpc(client, editor, "admin_save_tutor_knowledge_draft", [
      seed.sourceId,
      "GH",
      "wassce",
      subjectId,
      "shs",
      "en",
      TITLE,
      "syllabus_objective",
      editedProvenance,
      null,
      null,
      JSON.stringify(saveSections),
      seed.draftHash,
      false,
    ]);
    assert.equal(saved.ok, true, `save correction: ${saved.error}`);
    assert.equal(saved.data?.versionId, seed.draftVer, JSON.stringify(saved.data));
    const afterSave = await client.query(
      `select provenance_label, content_sha256 from public.tutor_knowledge_versions where id = $1::uuid`,
      [seed.draftVer],
    );
    assert.equal(afterSave.rows[0].provenance_label, editedProvenance);

    // Prepare full document → acknowledge → approve.
    const prepared = await rpc(client, editor, "admin_prepare_tutor_document_approval", [
      seed.sourceId,
      seed.fileId,
      null,
    ]);
    assert.equal(prepared.ok, true, `prepare: ${prepared.error}`);
    assert.notEqual(prepared.data?.outcome, "already_approved", JSON.stringify(prepared.data));
    assert.notEqual(prepared.data?.outcome, "incomplete_prepare", JSON.stringify(prepared.data));
    assert.equal(prepared.data?.outcome, "revision_changed", JSON.stringify(prepared.data));
    assert.ok(prepared.data?.versionId);
    assert.ok(prepared.data?.contentSha256);
    assert.equal(prepared.data?.scope?.pageStart, 1, JSON.stringify(prepared.data?.scope));
    assert.equal(prepared.data?.scope?.pageEnd, 385, JSON.stringify(prepared.data?.scope));

    const acknowledged = await rpc(client, editor, "admin_prepare_tutor_document_approval", [
      seed.sourceId,
      seed.fileId,
      prepared.data.contentSha256,
    ]);
    assert.equal(acknowledged.ok, true, `acknowledge prepare: ${acknowledged.error}`);
    assert.equal(acknowledged.data?.outcome, "ready", JSON.stringify(acknowledged.data));

    const approved = await rpc(client, editor, "admin_approve_tutor_knowledge_version", [
      acknowledged.data.versionId ?? prepared.data.versionId,
      acknowledged.data.contentSha256 ?? prepared.data.contentSha256,
    ]);
    assert.equal(approved.ok, true, `approve: ${approved.error}`);
    assert.ok(["replaced", "approved"].includes(approved.data?.outcome), JSON.stringify(approved.data));

    const live = await client.query(
      `select v.provenance_label, count(s.*)::int as sections,
              min(s.page_start)::int as lo, max(s.page_end)::int as hi
       from public.tutor_knowledge_versions v
       join public.tutor_knowledge_sections s on s.version_id = v.id
       where v.source_id = $1::uuid and v.status = 'approved'
       group by v.id, v.provenance_label, v.version_number
       order by v.version_number desc
       limit 1`,
      [seed.sourceId],
    );
    assert.ok(live.rows[0], "approved version present");
    assert.match(live.rows[0].provenance_label, /edited metadata/);
    assert.ok(live.rows[0].sections >= seed.cleanedDraft.length, `sections survived: ${live.rows[0].sections}`);
    assert.equal(live.rows[0].lo, 1, `low pages survived: ${live.rows[0].lo}`);
    assert.equal(live.rows[0].hi, 385, `high pages survived: ${live.rows[0].hi}`);
    // Edited draft pages and materialised early pages must both survive.
    const kept = await client.query(
      `select count(*)::int as n
       from public.tutor_knowledge_sections s
       join public.tutor_knowledge_versions v on v.id = s.version_id
       where v.source_id = $1::uuid and v.status = 'approved'
         and (
           s.body_text like 'Draft body page%'
           or s.body_text like 'Body for mathematics page%'
           or s.section_label like 'Approved%'
         )`,
      [seed.sourceId],
    );
    assert.ok(kept.rows[0].n >= seed.cleanedDraft.length, `expected content markers survived: ${kept.rows[0].n}`);

    const foundAfter = await rpc(client, editor, "admin_find_tutor_source", [seed.sourceId]);
    assert.equal(foundAfter.ok, true, `find after: ${foundAfter.error}`);
    assert.ok(
      foundAfter.data.approvedPageCount >= 80,
      `approved pages after: ${foundAfter.data.approvedPageCount}`,
    );

    await cleanup(client);
    await client.query("rollback");
    console.log("PASS 088 consolidated range + find status + correction/prepare/approve journey");
  } catch (error) {
    try {
      await client.query("rollback");
    } catch {
      /* ignore */
    }
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
