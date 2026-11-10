#!/usr/bin/env node
/**
 * Local DB regression for migration 085 corrections:
 * - 41–78 approved, no canonical draft, 1–40 unlinked workspace → prepare creates draft (not already_approved)
 * - Geography equivalent
 * - revision_changed requires acknowledgement before approve
 * - covered incomplete notes do not block; unique approved index + supersede retained
 *
 *   CONFIRM_TUTOR_085_VERIFY=1 node scripts/_verify-085-approve-supersede.mjs
 */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { execSync } from "node:child_process";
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
if (process.env.CONFIRM_TUTOR_085_VERIFY !== "1") {
  console.error("Refusing to run: set CONFIRM_TUTOR_085_VERIFY=1");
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
const GEO = "55555555-5555-4555-8555-555555555555";
const sha = (s) => createHash("sha256").update(s).digest("hex");
const uid = () => randomUUID();
const PDF_BYTES = 1_500_002;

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
    [editor, `085-verify-${editor.slice(0, 8)}@example.local`],
  );
  await client.query(
    `insert into public.profiles (id, role, is_active, full_name)
     values ($1::uuid, 'admin', true, '085 Verify Admin')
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

/**
 * Exact production failure shape: approved late pages only, no draft, early pages in unlinked workspace.
 */
async function seedApprovedTailUnlinkedHead(client, editor, {
  title,
  subjectId,
  approvedStart,
  approvedEnd,
  pendingStart,
  pendingEnd,
  pageCount,
}) {
  const fileId = uid();
  const sourceId = uid();
  const approvedVer = uid();
  const approvedOrig = uid();
  const pendingOrig = uid();
  const fileSha = sha(`085-exact-${title}-${fileId}`);
  const provenance = "085-local-verify-publisher";

  const approvedSections = [];
  for (let page = approvedStart; page <= approvedEnd; page += 1) {
    approvedSections.push({
      sectionLabel: `PDF page ${page}`,
      pageStart: page,
      pageEnd: page,
      bodyText: `${title} approved page ${page}`,
    });
  }
  const pendingSections = [];
  for (let page = pendingStart; page <= pendingEnd; page += 1) {
    pendingSections.push({
      sectionLabel: `PDF page ${page}`,
      pageStart: page,
      pageEnd: page,
      bodyText: `${title} pending page ${page}`,
    });
  }

  const cleanedApproved = await client.query(
    `select public.tutor_knowledge_clean_sections($1::jsonb) as sections`,
    [JSON.stringify(approvedSections)],
  );
  const approvedHash = (await client.query(
    `select public.tutor_knowledge_content_hash($1, null, null, $2::jsonb) as hash`,
    [provenance, JSON.stringify(cleanedApproved.rows[0].sections)],
  )).rows[0].hash;

  await client.query(
    `insert into public.tutor_curriculum_files
       (id, filename, content_sha256, byte_size, page_count, status, storage_path, created_by)
     values ($1::uuid, $2, $3, $4, $5, 'ready', ($1::uuid)::text || '/original.pdf', $6::uuid)`,
    [fileId, `${title}.pdf`, fileSha, PDF_BYTES, pageCount, editor],
  );
  await client.query(
    `insert into public.tutor_knowledge_sources
       (id, country_code, curriculum_code, subject_id, level_code, language_code, document_title, resource_kind, curriculum_batch, created_by)
     values ($1::uuid, 'GH', 'wassce', $2::uuid, 'shs', 'en', $3, 'teaching_explanation', true, $4::uuid)`,
    [sourceId, subjectId, title, editor],
  );
  await client.query(
    `insert into public.tutor_knowledge_versions
       (id, source_id, version_number, status, provenance_label, content_sha256, created_by)
     values ($1::uuid, $2::uuid, 1, 'draft', $3, $4, $5::uuid)`,
    [approvedVer, sourceId, provenance, approvedHash, editor],
  );
  for (const section of cleanedApproved.rows[0].sections) {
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

  // Historical incomplete note on the approved original — pages later filled by sibling workspace.
  await client.query(
    `insert into public.tutor_knowledge_originals
       (id, filename, content_sha256, byte_size, mime_type, original_bytes, curriculum_file_id,
        range_start, range_end, source_id, extraction_notes, created_by)
     values ($1::uuid, $2, $3, 10, 'application/pdf', null, $4::uuid, $5, $6, $7::uuid,
             array['page_count:' || $8::text, 'incomplete:' || $9::text || '-' || $10::text]::text[], $11::uuid)`,
    [
      approvedOrig,
      `${title}.pdf`,
      fileSha,
      fileId,
      approvedStart,
      approvedEnd,
      sourceId,
      pageCount,
      pendingStart,
      pendingEnd,
      editor,
    ],
  );

  await client.query(
    `insert into public.tutor_knowledge_originals
       (id, filename, content_sha256, byte_size, mime_type, original_bytes, curriculum_file_id,
        range_start, range_end, source_id, created_by)
     values ($1::uuid, $2, $3, 10, 'application/pdf', null, $4::uuid, $5, $6, null, $7::uuid)`,
    [pendingOrig, `${title}.pdf`, fileSha, fileId, pendingStart, pendingEnd, editor],
  );

  const workspaceHash = sha(`085-workspace-${pendingOrig}`);
  await client.query(
    `insert into public.tutor_knowledge_workspaces
       (original_id, created_by, document_title, subject_id, resource_kind, country_code, curriculum_code,
        level_code, language_code, provenance_label, sections, extraction_reviewed, content_sha256)
     values ($1::uuid, $2::uuid, $3, $4::uuid, 'teaching_explanation', 'GH', 'wassce', 'shs', 'en', $5, $6::jsonb, true, $7)`,
    [pendingOrig, editor, title, subjectId, provenance, JSON.stringify(pendingSections), workspaceHash],
  );

  // No draft on the canonical source.
  const drafts = await client.query(
    `select count(*)::int as n from public.tutor_knowledge_versions where source_id = $1::uuid and status = 'draft'`,
    [sourceId],
  );
  assert.equal(drafts.rows[0].n, 0, "seed must leave no canonical draft");

  return { fileId, sourceId, approvedVer, approvedOrig, pendingOrig, approvedHash, pageCount };
}

async function sectionStats(client, sourceId) {
  const pages = await client.query(
    `select min(page_start)::int as lo, max(page_end)::int as hi, count(*)::int as n
     from public.tutor_knowledge_sections s
     join public.tutor_knowledge_versions v on v.id = s.version_id
     where v.source_id = $1::uuid and v.status = 'approved'`,
    [sourceId],
  );
  return pages.rows[0];
}

async function approveDocumentJourney(client, editor, seed, staleClientHash) {
  // Null reviewed revision: prepare the consolidated draft and require acknowledgement.
  const premature = await rpc(client, editor, "admin_prepare_tutor_document_approval", [
    seed.sourceId,
    seed.fileId,
    null,
  ]);
  assert.equal(premature.ok, true, `prepare: ${premature.error}`);
  assert.notEqual(premature.data?.outcome, "already_approved", JSON.stringify(premature.data));
  assert.equal(premature.data?.outcome, "revision_changed", JSON.stringify(premature.data));
  assert.equal(premature.data?.requiresAcknowledgement, true, "null p_expected_revision must require acknowledgement");
  assert.equal(premature.data?.status, "draft");
  assert.ok(premature.data?.versionId);
  assert.ok(premature.data?.contentSha256);
  assert.equal(premature.data?.scope?.pageStart, 1);
  assert.equal(premature.data?.scope?.pageEnd, seed.pageCount);
  assert.equal(premature.data?.scope?.sectionCount, seed.pageCount);

  // Stale client revision → still revision_changed; must not auto-approve.
  const changed = await rpc(client, editor, "admin_prepare_tutor_document_approval", [
    seed.sourceId,
    seed.fileId,
    staleClientHash,
  ]);
  assert.equal(changed.ok, true, changed.error);
  assert.equal(changed.data?.outcome, "revision_changed");
  assert.equal(changed.data?.requiresAcknowledgement, true);
  assert.equal(changed.data?.contentSha256, premature.data.contentSha256);

  const silentApprove = await rpc(client, editor, "admin_approve_tutor_knowledge_version", [
    changed.data.versionId,
    staleClientHash,
  ]);
  assert.equal(silentApprove.ok, false);
  assert.match(silentApprove.error || "", /TUTOR_STALE/);

  // Matching reviewed revision → ready without a further acknowledgement requirement.
  const acknowledgedPrep = await rpc(client, editor, "admin_prepare_tutor_document_approval", [
    seed.sourceId,
    seed.fileId,
    changed.data.contentSha256,
  ]);
  assert.equal(acknowledgedPrep.ok, true, acknowledgedPrep.error);
  assert.equal(acknowledgedPrep.data?.outcome, "ready");
  assert.equal(acknowledgedPrep.data?.requiresAcknowledgement, false);
  assert.equal(acknowledgedPrep.data?.contentSha256, changed.data.contentSha256);

  // Approve the exact acknowledged hash (supersede).
  const approved = await rpc(client, editor, "admin_approve_tutor_knowledge_version", [
    changed.data.versionId,
    changed.data.contentSha256,
  ]);
  assert.equal(approved.ok, true, `approve: ${approved.error}`);
  assert.ok(["replaced", "approved"].includes(approved.data?.outcome), JSON.stringify(approved.data));

  const prev = await client.query(
    `select status, withdrawal_reason from public.tutor_knowledge_versions where id = $1::uuid`,
    [seed.approvedVer],
  );
  assert.equal(prev.rows[0].status, "withdrawn");
  assert.match(prev.rows[0].withdrawal_reason || "", /superseded/);

  // Retry already_approved without duplicating sections.
  const againPrep = await rpc(client, editor, "admin_prepare_tutor_document_approval", [
    seed.sourceId,
    seed.fileId,
    null,
  ]);
  assert.equal(againPrep.ok, true, againPrep.error);
  assert.equal(againPrep.data?.outcome, "already_approved");

  const againApprove = await rpc(client, editor, "admin_approve_tutor_knowledge_version", [
    approved.data.versionId,
    approved.data.contentSha256,
  ]);
  assert.equal(againApprove.ok, true, againApprove.error);
  assert.equal(againApprove.data?.outcome, "already_approved");

  const draftCount = await client.query(
    `select count(*)::int as n from public.tutor_knowledge_versions where source_id = $1::uuid and status = 'draft'`,
    [seed.sourceId],
  );
  assert.equal(draftCount.rows[0].n, 0);

  const stats = await sectionStats(client, seed.sourceId);
  assert.equal(stats.lo, 1);
  assert.equal(stats.hi, seed.pageCount);
  assert.equal(stats.n, seed.pageCount);

  // Historical incomplete note is covered by sibling ranges → not incomplete.
  const incomplete = await client.query(
    `select public.tutor_document_extraction_incomplete($1::uuid) as incomplete`,
    [seed.sourceId],
  );
  assert.equal(incomplete.rows[0].incomplete, false);

  return { prepared: premature.data, approved: approved.data, stats };
}

async function main() {
  console.log(`Using local DB ${dbUrl.replace(/:[^:@/]+@/, ":****@")}`);
  const client = new pg.Client({ connectionString: dbUrl });
  await client.connect();
  await client.query("begin");

  try {
    const { rows: defs } = await client.query(
      `select proname from pg_proc
       where pronamespace = 'public'::regnamespace
         and proname in (
           'admin_approve_tutor_knowledge_version',
           'admin_prepare_tutor_document_approval',
           'tutor_document_extraction_incomplete'
         )`,
    );
    assert.equal(defs.length, 3, "085 functions present");

    const { rows: prepareDef } = await client.query(
      `select pg_get_functiondef('public.admin_prepare_tutor_document_approval(uuid,uuid,text)'::regprocedure) as def`,
    );
    assert.doesNotMatch(prepareDef[0].def, /v_repair := null/);
    assert.match(prepareDef[0].def, /tutor_curriculum_files/);
    assert.match(prepareDef[0].def, /v_pending_unlinked/);
    assert.match(prepareDef[0].def, /requiresAcknowledgement/);

    const editor = await findOrSeedEditor(client);
    const mathsId = await resolveSubject(client, MATHS, "Mathematics");
    const geoId = await resolveSubject(client, GEO, "Geography");

    const math = await seedApprovedTailUnlinkedHead(client, editor, {
      title: "LM additional mathematics section 1 TV",
      subjectId: mathsId,
      approvedStart: 41,
      approvedEnd: 78,
      pendingStart: 1,
      pendingEnd: 40,
      pageCount: 78,
    });
    const mathResult = await approveDocumentJourney(client, editor, math, "a".repeat(64));

    const geo = await seedApprovedTailUnlinkedHead(client, editor, {
      title: "LM Geography Section 3",
      subjectId: geoId,
      approvedStart: 41,
      approvedEnd: 43,
      pendingStart: 1,
      pendingEnd: 40,
      pageCount: 43,
    });
    const geoResult = await approveDocumentJourney(client, editor, geo, "b".repeat(64));

    // Unique one-approved index still enforced.
    await client.query("savepoint clash_sp");
    let clashOk = true;
    try {
      await client.query(
        `insert into public.tutor_knowledge_versions
           (id, source_id, version_number, status, provenance_label, content_sha256, created_by, approved_by, approved_at)
         values ($1::uuid, $2::uuid, 99, 'approved', 'clash', repeat('e', 64), $3::uuid, $3::uuid, now())`,
        [uid(), math.sourceId, editor],
      );
    } catch {
      clashOk = false;
      await client.query("rollback to savepoint clash_sp");
    }
    await client.query("release savepoint clash_sp");
    assert.equal(clashOk, false, "unique approved index must still reject a second live approval");

    console.log("PASS 085 exact fragmented document prepare/approve journey");
    console.log(JSON.stringify({
      math: { sourceId: math.sourceId, outcome: mathResult.approved.outcome, pages: mathResult.stats },
      geography: { sourceId: geo.sourceId, outcome: geoResult.approved.outcome, pages: geoResult.stats },
    }));
    await client.query("rollback");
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
