#!/usr/bin/env node
/**
 * Local DB journey for migration 085:
 * fragmented Additional Mathematics / Geography → prepare → approve (supersede).
 * Does not touch hosted databases.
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
 * Seed one logical document with an approved late range and a draft early range
 * (the Additional Mathematics / Geography fragmentation pattern).
 */
async function seedFragmentedDocument(client, editor, {
  title,
  subjectId,
  approvedStart,
  approvedEnd,
  draftStart,
  draftEnd,
}) {
  const fileId = uid();
  const sourceId = uid();
  const approvedVer = uid();
  const draftVer = uid();
  const approvedOrig = uid();
  const draftOrig = uid();
  const fileSha = sha(`085-${title}-${fileId}`);
  const provenance = "085-local-verify";
  const pageCount = draftEnd;
  const placeholder = sha(`085-placeholder-${approvedVer}`);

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

  async function insertVersionWithPages(versionId, versionNumber, labelPrefix, start, end) {
    const rawSections = [];
    let order = 0;
    for (let page = start; page <= end; page += 1) {
      rawSections.push({
        sectionLabel: `PDF page ${page}`,
        pageStart: page,
        pageEnd: page,
        bodyText: `${title} ${labelPrefix} page ${page}`,
      });
      order += 1;
    }
    const cleaned = await client.query(
      `select public.tutor_knowledge_clean_sections($1::jsonb) as sections`,
      [JSON.stringify(rawSections)],
    );
    const hashRow = await client.query(
      `select public.tutor_knowledge_content_hash($1, null, null, $2::jsonb) as hash`,
      [provenance, JSON.stringify(cleaned.rows[0].sections)],
    );
    const contentHash = hashRow.rows[0].hash;
    await client.query(
      `insert into public.tutor_knowledge_versions
         (id, source_id, version_number, status, provenance_label, content_sha256, created_by)
       values ($1::uuid, $2::uuid, $3, 'draft', $4, $5, $6::uuid)`,
      [versionId, sourceId, versionNumber, provenance, contentHash, editor],
    );
    for (const section of cleaned.rows[0].sections) {
      await client.query(
        `insert into public.tutor_knowledge_sections
           (version_id, section_order, section_label, page_start, page_end, body_text)
         values ($1::uuid, $2, $3, $4, $5, $6)`,
        [versionId, section.order, section.label, section.pageStart, section.pageEnd, section.text],
      );
    }
    return contentHash;
  }

  const approvedHash = await insertVersionWithPages(approvedVer, 1, "approved", approvedStart, approvedEnd);
  await client.query(
    `update public.tutor_knowledge_versions
     set status = 'approved', approved_by = $2::uuid, approved_at = now()
     where id = $1::uuid`,
    [approvedVer, editor],
  );
  const draftHash = await insertVersionWithPages(draftVer, 2, "full", draftStart, draftEnd);

  const earlyEnd = approvedStart > draftStart ? approvedStart - 1 : draftEnd;
  await client.query(
    `insert into public.tutor_knowledge_originals
       (id, filename, content_sha256, byte_size, mime_type, original_bytes, curriculum_file_id, range_start, range_end, source_id, created_by)
     values
       ($1::uuid, $2, $3, 10, 'application/pdf', null, $4::uuid, $5, $6, $7::uuid, $8::uuid),
       ($9::uuid, $2, $3, 10, 'application/pdf', null, $4::uuid, $10, $11, $7::uuid, $8::uuid)`,
    [
      approvedOrig,
      `${title}.pdf`,
      fileSha,
      fileId,
      approvedStart,
      approvedEnd,
      sourceId,
      editor,
      draftOrig,
      draftStart,
      earlyEnd,
    ],
  );

  return {
    fileId,
    sourceId,
    approvedVer,
    draftVer,
    draftHash,
    approvedHash,
    pageCount,
  };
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
         and proname in ('admin_approve_tutor_knowledge_version','admin_prepare_tutor_document_approval')`,
    );
    assert.equal(defs.length, 2, "085 functions present");

    const { rows: guard } = await client.query(
      `select pg_get_functiondef('public.tutor_knowledge_versions_guard()'::regprocedure) as def`,
    );
    assert.match(guard[0].def, /old\.status = 'approved' and new\.status = 'withdrawn'/);

    const editor = await findOrSeedEditor(client);
    const mathsId = await resolveSubject(client, MATHS, "Mathematics");
    const geoId = await resolveSubject(client, GEO, "Geography");

    // Fragmentation pattern matching production (scaled to section limits for local seed):
    // Additional Mathematics style: late pages approved, early pages pending, full draft ready.
    const math = await seedFragmentedDocument(client, editor, {
      title: "LM additional mathematics section 1 TV",
      subjectId: mathsId,
      approvedStart: 21,
      approvedEnd: 30,
      draftStart: 1,
      draftEnd: 30,
    });

    // Naive approve of draft while approved exists MUST still hit unique protection if supersede fails;
    // with 085, approve should supersede.
    const naive = await rpc(client, editor, "admin_approve_tutor_knowledge_version", [
      math.draftVer,
      math.draftHash,
    ]);
    assert.equal(naive.ok, true, `math naive approve via supersede: ${naive.error}`);
    assert.equal(naive.data?.outcome, "replaced");
    assert.equal(naive.data?.status, "approved");

    const mathPrev = await client.query(
      `select status, withdrawal_reason from public.tutor_knowledge_versions where id = $1::uuid`,
      [math.approvedVer],
    );
    assert.equal(mathPrev.rows[0].status, "withdrawn");
    assert.match(mathPrev.rows[0].withdrawal_reason, /superseded_by_version_2_approval/);

    const mathLive = await client.query(
      `select count(*)::int as n from public.tutor_knowledge_versions
       where source_id = $1::uuid and status = 'approved'`,
      [math.sourceId],
    );
    assert.equal(mathLive.rows[0].n, 1);

    // Idempotent already_approved
    const again = await rpc(client, editor, "admin_approve_tutor_knowledge_version", [
      math.draftVer,
      math.draftHash,
    ]);
    assert.equal(again.ok, true, again.error);
    assert.equal(again.data?.outcome, "already_approved");

    const prepDone = await rpc(client, editor, "admin_prepare_tutor_document_approval", [
      math.sourceId,
      math.fileId,
      null,
    ]);
    assert.equal(prepDone.ok, true, prepDone.error);
    assert.equal(prepDone.data?.outcome, "already_approved");

    // --- Geography: 1–43 extracted, 41–43 approved; use prepare then approve ---
    const geo = await seedFragmentedDocument(client, editor, {
      title: "LM Geography Section 3",
      subjectId: geoId,
      approvedStart: 11,
      approvedEnd: 13,
      draftStart: 1,
      draftEnd: 13,
    });

    const prepared = await rpc(client, editor, "admin_prepare_tutor_document_approval", [
      geo.sourceId,
      geo.fileId,
      geo.draftHash,
    ]);
    assert.equal(prepared.ok, true, `geo prepare: ${prepared.error}`);
    assert.ok(["ready", "revision_changed"].includes(prepared.data?.outcome), JSON.stringify(prepared.data));
    const geoVersionId = prepared.data.versionId;
    const geoHash = prepared.data.contentSha256;

    // Simulate prepare-ok / approve-fail resume: first approve with WRONG hash → stale, then retry prepared hash.
    const staleTry = await rpc(client, editor, "admin_approve_tutor_knowledge_version", [
      geoVersionId,
      "0".repeat(64),
    ]);
    assert.equal(staleTry.ok, false);
    assert.match(staleTry.error || "", /TUTOR_STALE/);

    const resumePrep = await rpc(client, editor, "admin_prepare_tutor_document_approval", [
      geo.sourceId,
      geo.fileId,
      null,
    ]);
    assert.equal(resumePrep.ok, true, resumePrep.error);
    assert.ok(resumePrep.data?.contentSha256);

    const geoApprove = await rpc(client, editor, "admin_approve_tutor_knowledge_version", [
      resumePrep.data.versionId,
      resumePrep.data.contentSha256,
    ]);
    assert.equal(geoApprove.ok, true, `geo approve: ${geoApprove.error}`);
    assert.ok(["replaced", "approved"].includes(geoApprove.data?.outcome), JSON.stringify(geoApprove.data));

    const geoPrev = await client.query(
      `select status from public.tutor_knowledge_versions where id = $1::uuid`,
      [geo.approvedVer],
    );
    assert.equal(geoPrev.rows[0].status, "withdrawn");

    // Unique one-approved index still enforced (cannot insert a second approved row).
    await client.query("savepoint clash_sp");
    let clashOk = true;
    let clashError = "";
    try {
      await client.query(
        `insert into public.tutor_knowledge_versions
           (id, source_id, version_number, status, provenance_label, content_sha256, created_by, approved_by, approved_at)
         values ($1::uuid, $2::uuid, 99, 'approved', 'clash', repeat('e', 64), $3::uuid, $3::uuid, now())`,
        [uid(), geo.sourceId, editor],
      );
    } catch (error) {
      clashOk = false;
      clashError = error.message ?? String(error);
      await client.query("rollback to savepoint clash_sp");
    }
    await client.query("release savepoint clash_sp");
    assert.equal(clashOk, false, `unique approved index must still reject a second live approval (${clashError})`);

    // Section coverage: early + late pages retrievable on the new approved version.
    const pages = await client.query(
      `select min(page_start)::int as lo, max(page_end)::int as hi, count(*)::int as n
       from public.tutor_knowledge_sections s
       join public.tutor_knowledge_versions v on v.id = s.version_id
       where v.source_id = $1::uuid and v.status = 'approved'`,
      [math.sourceId],
    );
    assert.equal(pages.rows[0].lo, 1);
    assert.equal(pages.rows[0].hi, 30);
    assert.equal(pages.rows[0].n, 30);

    const geoPages = await client.query(
      `select min(page_start)::int as lo, max(page_end)::int as hi, count(*)::int as n
       from public.tutor_knowledge_sections s
       join public.tutor_knowledge_versions v on v.id = s.version_id
       where v.source_id = $1::uuid and v.status = 'approved'`,
      [geo.sourceId],
    );
    assert.equal(geoPages.rows[0].lo, 1);
    assert.equal(geoPages.rows[0].hi, 13);
    assert.equal(geoPages.rows[0].n, 13);

    console.log("PASS 085 fragmented Additional Mathematics + Geography prepare/approve supersede journey");
    console.log(JSON.stringify({
      math: { sourceId: math.sourceId, outcome: naive.data?.outcome, pages: pages.rows[0] },
      geography: { sourceId: geo.sourceId, outcome: geoApprove.data?.outcome, pages: geoPages.rows[0] },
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
