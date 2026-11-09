#!/usr/bin/env node
/**
 * Local regression checks for migration 083 (tutor curriculum document).
 * Connects to LOCAL Supabase Postgres only. Does not call hosted SQL.
 *
 *   CONFIRM_TUTOR_083_VERIFY=1 node scripts/verify-migration-083.mjs
 *
 * Optional:
 *   EPS_LOCAL_SUPABASE_DB_URL=postgresql://postgres:postgres@127.0.0.1:55431/postgres
 */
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
  try {
    const raw = execSync("npx supabase status -o env", { cwd: root, encoding: "utf8" });
    const match = raw.match(/^DB_URL=(.+)$/m);
    if (match) return match[1].trim().replace(/^"|"$/g, "");
  } catch {
    /* fall through */
  }
  return "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
}

const dbUrl = detectLocalDbUrl();

if (process.env.CONFIRM_TUTOR_083_VERIFY !== "1") {
  console.error("Refusing to run: set CONFIRM_TUTOR_083_VERIFY=1 to verify migration 083 against local Postgres.");
  process.exit(1);
}

let parsed;
try {
  parsed = new URL(dbUrl.replace(/^postgresql:/, "http:"));
} catch {
  console.error("Invalid EPS_LOCAL_SUPABASE_DB_URL");
  process.exit(1);
}

const host = parsed.hostname;
if (host !== "127.0.0.1" && host !== "localhost") {
  console.error(`Refusing non-local database host: ${host}`);
  process.exit(1);
}

const pg = createRequire(path.join(deps, "package.json"))("pg");

const MATHS = "22222222-2222-4222-8222-222222222222";
const ENGLISH = "11111111-1111-4111-8111-111111111111";
const sha = (s) => createHash("sha256").update(s).digest("hex");
const PDF_BYTES = 1_500_002;
const cryptoRandom = () => randomUUID();

async function insertCurriculumFile(client, id, filename, contentSha, pageCount, editor) {
  await client.query(
    `insert into public.tutor_curriculum_files
       (id, filename, content_sha256, byte_size, page_count, status, storage_path, created_by)
     values ($1::uuid, $2, $3, $4, $5, 'ready', ($1::uuid)::text || '/original.pdf', $6::uuid)`,
    [id, filename, contentSha, PDF_BYTES, pageCount, editor],
  );
}

const results = [];

function assert(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? ` — ${detail}` : ""}`);
}

async function rpc(client, userId, fn, args = []) {
  const placeholders = args.map((_, i) => `$${i + 1}`).join(", ");
  const sp = `sp_${randomUUID().replace(/-/g, "")}`;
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
      /* transaction may already be aborted */
    }
    return { ok: false, error: error.message ?? String(error) };
  }
}

async function findOrSeedEditor(client) {
  const out = await client.query(`
    select m.user_id::text as id
    from public.admin_memberships m
    join public.profiles p on p.id = m.user_id
    where m.status = 'active'
      and m.level = 'super_admin'
      and p.role = 'admin'
      and p.is_active = true
    limit 1
  `);
  if (out.rows[0]?.id) return out.rows[0].id;

  const editor = cryptoRandom();
  await client.query(
    `insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
     values ($1::uuid, 'authenticated', 'authenticated', $2, crypt('local-verify', gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now())
     on conflict (id) do nothing`,
    [editor, `083-verify-${editor.slice(0, 8)}@example.local`],
  );
  await client.query(
    `insert into public.profiles (id, role, is_active, full_name)
     values ($1::uuid, 'admin', true, '083 Verify Admin')
     on conflict (id) do update set role = 'admin', is_active = true`,
    [editor],
  );
  try {
    await client.query(`select public.admin_bootstrap_membership($1::uuid, 'super_admin')`, [editor]);
  } catch {
    await client.query(
      `insert into public.admin_memberships (user_id, level, status, permissions, delegable, created_by)
       values ($1::uuid, 'super_admin', 'active', '{}', '{}', $1::uuid)
       on conflict (user_id) do update set level = 'super_admin', status = 'active'`,
      [editor],
    );
  }
  return editor;
}

async function main() {
  console.log(`Using local DB ${dbUrl.replace(/:[^:@/]+@/, ":****@")}`);
  const client = new pg.Client({ connectionString: dbUrl });
  await client.connect();

  const has083 = await client.query(`
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'admin_repair_tutor_curriculum_document'
    limit 1
  `);
  if (!has083.rowCount) {
    console.error("Migration 083 functions missing. Run: npx supabase migration up --local");
    await client.end();
    process.exit(1);
  }

  const maxSubject = await client.query(`
    select pg_get_functiondef(p.oid) as def
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_list_tutor_knowledge'
    order by p.oid desc
    limit 1
  `);
  assert(
    "0 list RPC does not use max(workspace.subject_id)",
    !String(maxSubject.rows[0]?.def ?? "").includes("max(workspace.subject_id)"),
  );

  await client.query("begin");

  try {
    const editor = await findOrSeedEditor(client);
    const tag = Date.now().toString(36);
    const fileSha = sha(`083-verify-${tag}`);
    const fileId = cryptoRandom();
    const origA = cryptoRandom();
    const origB = cryptoRandom();
    const origC = cryptoRandom();
    const sourceCanon = cryptoRandom();
    const sourceOther = cryptoRandom();
    const sourceUnrelated = cryptoRandom();
    const draftCanon = cryptoRandom();
    const draftOther = cryptoRandom();
    const fileShaDup = sha(`083-dup-${tag}`);
    const fileId1 = cryptoRandom();
    const fileId2 = cryptoRandom();
    const stagedFile = cryptoRandom();
    const stagedO1 = cryptoRandom();
    const stagedO2 = cryptoRandom();

    await insertCurriculumFile(client, fileId, `083-verify-${tag}.pdf`, fileSha, 10, editor);

    await client.query(
      `insert into public.tutor_knowledge_sources
         (id, country_code, curriculum_code, subject_id, level_code, language_code, document_title, resource_kind, curriculum_batch, created_by)
       values
         ($1, 'GH', 'wassce', $3, 'shs', 'en', 'Repair canon', 'syllabus_objective', true, $4::uuid),
         ($2, 'GH', 'wassce', $3, 'shs', 'en', 'Repair other', 'syllabus_objective', true, $4::uuid),
         ($5, 'GH', 'wassce', $3, 'shs', 'en', 'Unrelated', 'syllabus_objective', true, $4::uuid)`,
      [sourceCanon, sourceOther, MATHS, editor, sourceUnrelated],
    );

    await client.query(
      `insert into public.tutor_knowledge_versions
         (id, source_id, version_number, status, provenance_label, content_sha256, created_by)
       values
         ($1, $2, 1, 'draft', 'verify-publisher', repeat('a', 64), $4::uuid),
         ($3, $5, 1, 'draft', 'verify-publisher', repeat('b', 64), $4::uuid)`,
      [draftCanon, sourceCanon, draftOther, editor, sourceOther],
    );

    await client.query(
      `insert into public.tutor_knowledge_originals
         (id, filename, content_sha256, byte_size, mime_type, original_bytes, curriculum_file_id, range_start, range_end, source_id, created_by)
       values
         ($1, 'a.pdf', $7, 12, 'application/pdf', null, $6, 1, 3, $2, $8::uuid),
         ($3, 'b.pdf', $7, 12, 'application/pdf', null, $6, 4, 6, $4, $8::uuid),
         ($5, 'c.pdf', $7, 12, 'application/pdf', null, $6, 7, 10, null, $8::uuid)`,
      [origA, sourceCanon, origB, sourceOther, origC, fileId, fileSha, editor],
    );

    await client.query(
      `insert into public.tutor_knowledge_sections (version_id, section_order, section_label, page_start, page_end, body_text)
       values ($1, 0, 'Canon', 1, 3, 'canonical pages 1-3')`,
      [draftCanon],
    );

    await client.query(
      `insert into public.tutor_knowledge_sections (version_id, section_order, section_label, page_start, page_end, body_text)
       values ($1, 0, 'Sibling', 4, 6, 'sibling text A')`,
      [draftOther],
    );

    await client.query(
      `insert into public.tutor_knowledge_workspaces
         (original_id, document_title, subject_id, resource_kind, country_code, curriculum_code, level_code, language_code,
          sections, extraction_reviewed, content_sha256, created_by)
       values ($1, 'Workspace tail', $2, 'syllabus_objective', 'GH', 'wassce', 'shs', 'en',
         $3::jsonb, true, $4, $5::uuid)`,
      [
        origC,
        MATHS,
        JSON.stringify([{ sectionLabel: "Tail", bodyText: "workspace-only tail", pageStart: 7, pageEnd: 10 }]),
        sha("ws"),
        editor,
      ],
    );

    // 1. Unlinked workspace content included in repair draft
    const repair1 = await rpc(client, editor, "admin_repair_tutor_curriculum_document", [fileId, sourceCanon]);
    const sectionsAfter = await client.query(
      `select body_text from public.tutor_knowledge_sections s
       join public.tutor_knowledge_versions v on v.id = s.version_id
       where v.source_id = $1 and v.status = 'draft'
       order by s.section_order`,
      [sourceCanon],
    );
    assert(
      "1 unlinked workspace content included in repair draft",
      repair1.ok && sectionsAfter.rows.some((r) => String(r.body_text).includes("workspace-only tail")),
      repair1.ok ? JSON.stringify(sectionsAfter.rows.map((r) => r.body_text)) : repair1.error,
    );

    // 2. Conflicting overlapping pages on a fresh curriculum file
    const conflictFile = cryptoRandom();
    const conflictSha = sha(`083-conflict-${tag}`);
    const cCanon = cryptoRandom();
    const cSibling = cryptoRandom();
    const cDraftA = cryptoRandom();
    const cDraftB = cryptoRandom();
    const cOrigA = cryptoRandom();
    const cOrigB = cryptoRandom();
    await insertCurriculumFile(client, conflictFile, `083-conflict-${tag}.pdf`, conflictSha, 6, editor);
    await client.query(
      `insert into public.tutor_knowledge_sources
         (id, country_code, curriculum_code, subject_id, level_code, language_code, document_title, resource_kind, curriculum_batch, created_by)
       values
         ($1, 'GH', 'wassce', $3, 'shs', 'en', 'Conflict A', 'syllabus_objective', true, $4::uuid),
         ($2, 'GH', 'wassce', $3, 'shs', 'en', 'Conflict B', 'syllabus_objective', true, $4::uuid)`,
      [cCanon, cSibling, MATHS, editor],
    );
    await client.query(
      `insert into public.tutor_knowledge_versions
         (id, source_id, version_number, status, provenance_label, content_sha256, created_by)
       values
         ($1, $2, 1, 'draft', 'verify-publisher', repeat('d', 64), $5::uuid),
         ($3, $4, 1, 'draft', 'verify-publisher', repeat('e', 64), $5::uuid)`,
      [cDraftA, cCanon, cDraftB, cSibling, editor],
    );
    await client.query(
      `insert into public.tutor_knowledge_originals
         (id, filename, content_sha256, byte_size, mime_type, original_bytes, curriculum_file_id, range_start, range_end, source_id, created_by)
       values
         ($1, 'ca.pdf', $5, 12, 'application/pdf', null, $6, 1, 4, $2, $7::uuid),
         ($3, 'cb.pdf', $5, 12, 'application/pdf', null, $6, 3, 6, $4, $7::uuid)`,
      [cOrigA, cCanon, cOrigB, cSibling, conflictSha, conflictFile, editor],
    );
    await client.query(
      `insert into public.tutor_knowledge_sections (version_id, section_order, section_label, page_start, page_end, body_text)
       values
         ($1, 0, 'Left', 1, 4, 'overlap text left'),
         ($2, 0, 'Right', 3, 6, 'overlap text right DIFFERENT')`,
      [cDraftA, cDraftB],
    );
    const repair2 = await rpc(client, editor, "admin_repair_tutor_curriculum_document", [conflictFile, cCanon]);
    const unlinkedConflict = await client.query(
      `select count(*)::int as n from public.tutor_knowledge_originals where id = $1 and source_id is distinct from $2`,
      [cOrigB, cCanon],
    );
    assert(
      "2 conflicting overlapping pages returns conflicts and keeps originals unlinked",
      repair2.ok
        && Array.isArray(repair2.data?.conflicts)
        && repair2.data.conflicts.length > 0
        && unlinkedConflict.rows[0]?.n === 1,
      repair2.ok ? JSON.stringify(repair2.data?.conflicts) : repair2.error,
    );

    // 2b. Same page: canonical A vs linked sibling B; other pages covered.
    // Page coverage by canonical must NOT relink the sibling or withdraw its draft.
    const ownFile = cryptoRandom();
    const ownSha = sha(`083-own-${tag}`);
    const ownCanon = cryptoRandom();
    const ownSibling = cryptoRandom();
    const ownDraftA = cryptoRandom();
    const ownDraftB = cryptoRandom();
    const ownOrigA = cryptoRandom();
    const ownOrigB = cryptoRandom();
    await insertCurriculumFile(client, ownFile, `083-own-${tag}.pdf`, ownSha, 10, editor);
    await client.query(
      `insert into public.tutor_knowledge_sources
         (id, country_code, curriculum_code, subject_id, level_code, language_code, document_title, resource_kind, curriculum_batch, created_by)
       values
         ($1, 'GH', 'wassce', $3, 'shs', 'en', 'Own Canon', 'syllabus_objective', true, $4::uuid),
         ($2, 'GH', 'wassce', $3, 'shs', 'en', 'Own Sibling', 'syllabus_objective', true, $4::uuid)`,
      [ownCanon, ownSibling, MATHS, editor],
    );
    await client.query(
      `insert into public.tutor_knowledge_versions
         (id, source_id, version_number, status, provenance_label, content_sha256, created_by)
       values
         ($1, $2, 1, 'draft', 'verify-publisher', $6, $5::uuid),
         ($3, $4, 1, 'draft', 'verify-publisher', $7, $5::uuid)`,
      [ownDraftA, ownCanon, ownDraftB, ownSibling, editor, sha(`own-a-${tag}`), sha(`own-b-${tag}`)],
    );
    await client.query(
      `insert into public.tutor_knowledge_originals
         (id, filename, content_sha256, byte_size, mime_type, original_bytes, curriculum_file_id, range_start, range_end, source_id, created_by)
       values
         ($1, 'own-a.pdf', $5, 12, 'application/pdf', null, $6, 1, 10, $2, $7::uuid),
         ($3, 'own-b.pdf', $5, 12, 'application/pdf', null, $6, 1, 1, $4, $7::uuid)`,
      [ownOrigA, ownCanon, ownOrigB, ownSibling, ownSha, ownFile, editor],
    );
    await client.query(
      `insert into public.tutor_knowledge_sections (version_id, section_order, section_label, page_start, page_end, body_text)
       values
         ($1, 0, 'Page1', 1, 1, 'canonical-A'),
         ($1, 1, 'Rest', 2, 10, 'rest-covered'),
         ($2, 0, 'Page1', 1, 1, 'sibling-B')`,
      [ownDraftA, ownDraftB],
    );
    const repairOwn1 = await rpc(client, editor, "admin_repair_tutor_curriculum_document", [ownFile, ownCanon]);
    const ownSections = await client.query(
      `select section_order, body_text from public.tutor_knowledge_sections s
       join public.tutor_knowledge_versions v on v.id = s.version_id
       where v.source_id = $1 and v.status = 'draft'
       order by s.section_order`,
      [ownCanon],
    );
    const ownAssoc = await client.query(
      `select source_id::text as source_id from public.tutor_knowledge_originals where id = $1`,
      [ownOrigB],
    );
    const ownDraftStatus = await client.query(
      `select status from public.tutor_knowledge_versions where id = $1`,
      [ownDraftB],
    );
    assert(
      "2b sibling same-page conflict keeps canonical-A and sibling association",
      repairOwn1.ok
        && Array.isArray(repairOwn1.data?.conflicts)
        && repairOwn1.data.conflicts.length > 0
        && ownSections.rows.some((r) => r.body_text === "canonical-A")
        && !ownSections.rows.some((r) => r.body_text === "sibling-B")
        && ownAssoc.rows[0]?.source_id === ownSibling
        && ownDraftStatus.rows[0]?.status === "draft"
        && !(repairOwn1.data?.supersededDraftSourceIds ?? []).includes(ownSibling),
      repairOwn1.ok
        ? JSON.stringify({
          conflicts: repairOwn1.data?.conflicts,
          sections: ownSections.rows,
          assoc: ownAssoc.rows[0],
          draft: ownDraftStatus.rows[0],
          superseded: repairOwn1.data?.supersededDraftSourceIds,
          blocked: repairOwn1.data?.blockedOriginalIds,
        })
        : repairOwn1.error,
    );
    const repairOwn2 = await rpc(client, editor, "admin_repair_tutor_curriculum_document", [ownFile, ownCanon]);
    const ownAssoc2 = await client.query(
      `select source_id::text as source_id from public.tutor_knowledge_originals where id = $1`,
      [ownOrigB],
    );
    const ownDraftStatus2 = await client.query(
      `select status from public.tutor_knowledge_versions where id = $1`,
      [ownDraftB],
    );
    const ownSections2 = await client.query(
      `select body_text from public.tutor_knowledge_sections s
       join public.tutor_knowledge_versions v on v.id = s.version_id
       where v.source_id = $1 and v.status = 'draft'
       order by s.section_order`,
      [ownCanon],
    );
    assert(
      "2b repeated repair preserves sibling conflict results",
      repairOwn2.ok
        && repairOwn2.data?.outcome === "unchanged"
        && ownSections2.rows.some((r) => r.body_text === "canonical-A")
        && !ownSections2.rows.some((r) => r.body_text === "sibling-B")
        && ownAssoc2.rows[0]?.source_id === ownSibling
        && ownDraftStatus2.rows[0]?.status === "draft",
      repairOwn2.ok
        ? JSON.stringify({
          outcome: repairOwn2.data?.outcome,
          sections: ownSections2.rows,
          assoc: ownAssoc2.rows[0],
          draft: ownDraftStatus2.rows[0],
        })
        : repairOwn2.error,
    );

    // 2c. Same page conflict via unlinked workspace (not a sibling draft).
    const wsFile = cryptoRandom();
    const wsSha = sha(`083-ws-conflict-${tag}`);
    const wsCanon = cryptoRandom();
    const wsDraft = cryptoRandom();
    const wsOrigA = cryptoRandom();
    const wsOrigB = cryptoRandom();
    await insertCurriculumFile(client, wsFile, `083-ws-conflict-${tag}.pdf`, wsSha, 10, editor);
    await client.query(
      `insert into public.tutor_knowledge_sources
         (id, country_code, curriculum_code, subject_id, level_code, language_code, document_title, resource_kind, curriculum_batch, created_by)
       values ($1, 'GH', 'wassce', $2, 'shs', 'en', 'WS Canon', 'syllabus_objective', true, $3::uuid)`,
      [wsCanon, MATHS, editor],
    );
    await client.query(
      `insert into public.tutor_knowledge_versions
         (id, source_id, version_number, status, provenance_label, content_sha256, created_by)
       values ($1, $2, 1, 'draft', 'verify-publisher', $4, $3::uuid)`,
      [wsDraft, wsCanon, editor, sha(`ws-draft-${tag}`)],
    );
    await client.query(
      `insert into public.tutor_knowledge_originals
         (id, filename, content_sha256, byte_size, mime_type, original_bytes, curriculum_file_id, range_start, range_end, source_id, created_by)
       values
         ($1, 'ws-a.pdf', $4, 12, 'application/pdf', null, $5, 1, 10, $2, $6::uuid),
         ($3, 'ws-b.pdf', $4, 12, 'application/pdf', null, $5, 1, 1, null, $6::uuid)`,
      [wsOrigA, wsCanon, wsOrigB, wsSha, wsFile, editor],
    );
    await client.query(
      `insert into public.tutor_knowledge_sections (version_id, section_order, section_label, page_start, page_end, body_text)
       values
         ($1, 0, 'Page1', 1, 1, 'canonical-A'),
         ($1, 1, 'Rest', 2, 10, 'rest-covered')`,
      [wsDraft],
    );
    await client.query(
      `insert into public.tutor_knowledge_workspaces
         (original_id, document_title, subject_id, resource_kind, country_code, curriculum_code, level_code, language_code,
          sections, extraction_reviewed, content_sha256, created_by)
       values ($1, 'WS conflict', $2, 'syllabus_objective', 'GH', 'wassce', 'shs', 'en',
         $3::jsonb, true, $4, $5::uuid)`,
      [
        wsOrigB,
        MATHS,
        JSON.stringify([
          { sectionLabel: "Page1", bodyText: "workspace-B", pageStart: 1, pageEnd: 1 },
        ]),
        sha(`ws-conflict-${tag}`),
        editor,
      ],
    );
    const repairWs1 = await rpc(client, editor, "admin_repair_tutor_curriculum_document", [wsFile, wsCanon]);
    const wsSections = await client.query(
      `select body_text from public.tutor_knowledge_sections s
       join public.tutor_knowledge_versions v on v.id = s.version_id
       where v.source_id = $1 and v.status = 'draft'
       order by s.section_order`,
      [wsCanon],
    );
    const wsAssoc = await client.query(
      `select source_id from public.tutor_knowledge_originals where id = $1`,
      [wsOrigB],
    );
    assert(
      "2c workspace same-page conflict keeps canonical-A and leaves original unlinked",
      repairWs1.ok
        && Array.isArray(repairWs1.data?.conflicts)
        && repairWs1.data.conflicts.length > 0
        && wsSections.rows.some((r) => r.body_text === "canonical-A")
        && !wsSections.rows.some((r) => r.body_text === "workspace-B")
        && wsAssoc.rows[0]?.source_id === null,
      repairWs1.ok
        ? JSON.stringify({
          conflicts: repairWs1.data?.conflicts,
          sections: wsSections.rows,
          assoc: wsAssoc.rows[0],
          blocked: repairWs1.data?.blockedOriginalIds,
        })
        : repairWs1.error,
    );
    const repairWs2 = await rpc(client, editor, "admin_repair_tutor_curriculum_document", [wsFile, wsCanon]);
    const wsAssoc2 = await client.query(
      `select source_id from public.tutor_knowledge_originals where id = $1`,
      [wsOrigB],
    );
    const wsSections2 = await client.query(
      `select body_text from public.tutor_knowledge_sections s
       join public.tutor_knowledge_versions v on v.id = s.version_id
       where v.source_id = $1 and v.status = 'draft'
       order by s.section_order`,
      [wsCanon],
    );
    assert(
      "2c repeated repair preserves workspace conflict results",
      repairWs2.ok
        && repairWs2.data?.outcome === "unchanged"
        && wsSections2.rows.some((r) => r.body_text === "canonical-A")
        && !wsSections2.rows.some((r) => r.body_text === "workspace-B")
        && wsAssoc2.rows[0]?.source_id === null,
      repairWs2.ok
        ? JSON.stringify({
          outcome: repairWs2.data?.outcome,
          sections: wsSections2.rows,
          assoc: wsAssoc2.rows[0],
        })
        : repairWs2.error,
    );

    // 3. Unrelated canonical source → TUTOR_INVALID
    const badCanon = await rpc(client, editor, "admin_repair_tutor_curriculum_document", [fileId, sourceUnrelated]);
    assert(
      "3 unrelated canonical source rejected",
      !badCanon.ok && String(badCanon.error).includes("TUTOR_INVALID"),
      badCanon.error,
    );

    // 4. Repeated repair → unchanged
    const repair4a = await rpc(client, editor, "admin_repair_tutor_curriculum_document", [fileId, sourceCanon]);
    const countA = await client.query(
      `select count(*)::int as n from public.tutor_knowledge_sections s
       join public.tutor_knowledge_versions v on v.id = s.version_id
       where v.source_id = $1 and v.status = 'draft'`,
      [sourceCanon],
    );
    const repair4b = await rpc(client, editor, "admin_repair_tutor_curriculum_document", [fileId, sourceCanon]);
    const countB = await client.query(
      `select count(*)::int as n from public.tutor_knowledge_sections s
       join public.tutor_knowledge_versions v on v.id = s.version_id
       where v.source_id = $1 and v.status = 'draft'`,
      [sourceCanon],
    );
    assert(
      "4 repeated repair idempotent",
      repair4b.ok && repair4b.data?.outcome === "unchanged" && countA.rows[0]?.n === countB.rows[0]?.n,
      repair4b.ok ? repair4b.data?.outcome : repair4b.error,
    );

    // 5. Concurrent conversion simulation (two ranges → one source)
    const convFile = cryptoRandom();
    const convSha = sha(`083-conv-${tag}`);
    await insertCurriculumFile(client, convFile, `083-conv-${tag}.pdf`, convSha, 20, editor);
    const r1 = cryptoRandom();
    const r2 = cryptoRandom();
    await client.query(
      `insert into public.tutor_knowledge_originals
         (id, filename, content_sha256, byte_size, mime_type, original_bytes, curriculum_file_id, range_start, range_end, created_by)
       values
         ($1, 'r1.pdf', $3, 10, 'application/pdf', null, $4, 1, 10, $5::uuid),
         ($2, 'r2.pdf', $3, 10, 'application/pdf', null, $4, 11, 20, $5::uuid)`,
      [r1, r2, convSha, convFile, editor],
    );
    const mkWorkspace = async (originalId, sections, rev) => {
      const shaped = await client.query(
        `select public.tutor_workspace_sections($1::jsonb) as sections`,
        [JSON.stringify(sections)],
      );
      // Store the normalised workspace shape convert compares against.
      await client.query(
        `insert into public.tutor_knowledge_workspaces
           (original_id, document_title, subject_id, resource_kind, country_code, curriculum_code, level_code, language_code,
            provenance_label, sections, extraction_reviewed, content_sha256, created_by)
         values ($1, 'Conv doc', $2, 'syllabus_objective', 'GH', 'wassce', 'shs', 'en',
            'verify-publisher', $3::jsonb, true, $4, $5::uuid)`,
        [originalId, MATHS, JSON.stringify(shaped.rows[0].sections), rev, editor],
      );
      return shaped.rows[0].sections;
    };
    const sec1 = [{ sectionLabel: "Part", bodyText: "pages 1-10", pageStart: 1, pageEnd: 10 }];
    const sec2 = [{ sectionLabel: "Part", bodyText: "pages 11-20", pageStart: 11, pageEnd: 20 }];
    const rev1 = sha(`rev1-${tag}`);
    const rev2 = sha(`rev2-${tag}`);
    const shaped1 = await mkWorkspace(r1, sec1, rev1);
    const shaped2 = await mkWorkspace(r2, sec2, rev2);
    // Convert re-normalises client-shaped input; pass sectionLabel/bodyText and match workspace via pre-shaped store + expected revision only after aligning shapes.
    // Workspace already holds tutor_workspace_sections(output). Pass the same JSON back as p_sections by converting label/text → sectionLabel/bodyText.
    const toClient = (shaped) => (Array.isArray(shaped) ? shaped : []).map((row) => ({
      sectionLabel: row.sectionLabel ?? row.label ?? "Part",
      bodyText: row.bodyText ?? row.text ?? "body",
      pageStart: row.pageStart,
      pageEnd: row.pageEnd,
    }));
    const convertArgs = (orig, rev, shaped) => {
      const clientSections = toClient(shaped);
      return [
        orig,
        "Conv doc",
        MATHS,
        "syllabus_objective",
        "GH",
        "wassce",
        "shs",
        "en",
        "verify-publisher",
        null,
        null,
        JSON.stringify(clientSections),
        rev,
      ];
    };
    // Align workspace.sections to tutor_workspace_sections(clientSections) exactly.
    for (const [originalId, shaped] of [[r1, shaped1], [r2, shaped2]]) {
      const clientSections = toClient(shaped);
      const aligned = await client.query(
        `select public.tutor_workspace_sections($1::jsonb) as sections`,
        [JSON.stringify(clientSections)],
      );
      await client.query(
        `update public.tutor_knowledge_workspaces set sections = $2::jsonb where original_id = $1`,
        [originalId, JSON.stringify(aligned.rows[0].sections)],
      );
    }
    // Sequential merge path (same lock ordering as concurrent): both ranges → one source.
    const c1 = await rpc(client, editor, "admin_convert_tutor_workspace", convertArgs(r1, rev1, shaped1));
    const c2 = await rpc(client, editor, "admin_convert_tutor_workspace", convertArgs(r2, rev2, shaped2));
    const sameSource = await client.query(
      `select count(distinct source_id)::int as n from public.tutor_knowledge_originals where curriculum_file_id = $1 and source_id is not null`,
      [convFile],
    );
    assert(
      "5 concurrent conversion ends on same source",
      (c1.ok || String(c1.error).includes("TUTOR_BUSY"))
        && (c2.ok || String(c2.error).includes("TUTOR_BUSY"))
        && (c1.ok || c2.ok)
        && sameSource.rows[0]?.n === 1,
      `c1=${c1.ok ? "ok" : c1.error}; c2=${c2.ok ? "ok" : c2.error}; sources=${sameSource.rows[0]?.n}`,
    );

    // Retry after interrupted response: re-run convert on already-linked original → TUTOR_LINKED
    const retry = await rpc(client, editor, "admin_convert_tutor_workspace", convertArgs(r1, rev1, sec1));
    assert(
      "5b retry after convert is rejected as already linked (or busy)",
      !retry.ok && (String(retry.error).includes("TUTOR_LINKED") || String(retry.error).includes("TUTOR_BUSY")),
      retry.error,
    );

    // Convert + repair share curriculum-file FOR UPDATE lock (same ordering).
    const convertDef = await client.query(`
      select pg_get_functiondef(p.oid) as def
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'admin_convert_tutor_workspace'
      order by p.oid desc limit 1
    `);
    const repairDef = await client.query(`
      select pg_get_functiondef(p.oid) as def
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'admin_repair_tutor_curriculum_document'
      order by p.oid desc limit 1
    `);
    const reuseDef = await client.query(`
      select pg_get_functiondef(p.oid) as def
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'admin_reuse_tutor_curriculum_file'
      order by p.oid desc limit 1
    `);
    assert(
      "5c convert and repair lock curriculum file before canonical choice",
      /tutor_curriculum_files[\s\S]*for update/i.test(String(convertDef.rows[0]?.def ?? ""))
        && /tutor_curriculum_files[\s\S]*for update/i.test(String(repairDef.rows[0]?.def ?? "")),
    );
    assert(
      "5d upload reuse serialises on whole-PDF sha advisory lock",
      /pg_advisory_xact_lock\(\s*pg_catalog\.hashtextextended\(v_sha,\s*0\)\s*\)/.test(String(reuseDef.rows[0]?.def ?? "")),
    );

    // 6. Missing middle pages → gaps, complete=false
    const gapFile = cryptoRandom();
    const gapSha = sha(`083-gap-${tag}`);
    await insertCurriculumFile(client, gapFile, `083-gap-${tag}.pdf`, gapSha, 10, editor);
    await client.query(
      `insert into public.tutor_knowledge_originals
         (id, filename, content_sha256, byte_size, mime_type, original_bytes, curriculum_file_id, range_start, range_end, created_by)
       values
         ($1, 'g1.pdf', $3, 10, 'application/pdf', null, $4, 1, 2, $5::uuid),
         ($2, 'g2.pdf', $3, 10, 'application/pdf', null, $4, 5, 10, $5::uuid)`,
      [cryptoRandom(), cryptoRandom(), gapSha, gapFile, editor],
    );
    const list6 = await rpc(client, editor, "admin_list_tutor_knowledge", [
      "", "", null, "", "", "", "", "", 100, 0, "newest",
    ]);
    const row6 = list6.ok
      ? (list6.data?.items ?? []).find((it) => it.curriculumFileId === gapFile)
      : null;
    assert(
      "6 missing middle pages reports gaps and complete=false",
      row6
        && row6.extractedCoverage
        && row6.extractedCoverage.complete === false
        && Array.isArray(row6.extractedCoverage.gaps)
        && row6.extractedCoverage.gaps.length > 0,
      list6.ok ? JSON.stringify(row6?.extractedCoverage) : list6.error,
    );

    // 7. Mixed approved and staged ranges → mixedStatus / fragments
    const mixFile = cryptoRandom();
    const mixSha = sha(`083-mix-${tag}`);
    const mixApprovedOrig = cryptoRandom();
    const mixStagedOrig = cryptoRandom();
    const mixSource = cryptoRandom();
    const mixApprovedVer = cryptoRandom();
    await insertCurriculumFile(client, mixFile, `083-mix-${tag}.pdf`, mixSha, 20, editor);
    await client.query(
      `insert into public.tutor_knowledge_sources
         (id, country_code, curriculum_code, subject_id, level_code, language_code, document_title, resource_kind, curriculum_batch, created_by)
       values ($1, 'GH', 'wassce', $2, 'shs', 'en', 'Mixed', 'syllabus_objective', true, $3::uuid)`,
      [mixSource, MATHS, editor],
    );
    await client.query(
      `insert into public.tutor_knowledge_versions
         (id, source_id, version_number, status, provenance_label, content_sha256, created_by)
       values ($1, $2, 1, 'draft', 'verify-publisher', repeat('c', 64), $3::uuid)`,
      [mixApprovedVer, mixSource, editor],
    );
    await client.query(
      `insert into public.tutor_knowledge_sections (version_id, section_order, section_label, page_start, page_end, body_text)
       values ($1, 0, 'Approved span', 1, 10, 'approved mixed body')`,
      [mixApprovedVer],
    );
    await client.query(
      `update public.tutor_knowledge_versions
       set status = 'approved', approved_by = $2::uuid, approved_at = now()
       where id = $1`,
      [mixApprovedVer, editor],
    );
    await client.query(
      `insert into public.tutor_knowledge_originals
         (id, filename, content_sha256, byte_size, mime_type, original_bytes, curriculum_file_id, range_start, range_end, source_id, created_by)
       values
         ($1, 'ap.pdf', $3, 10, 'application/pdf', null, $4, 1, 10, $2, $5::uuid),
         ($6, 'st.pdf', $3, 10, 'application/pdf', null, $4, 11, 20, null, $5::uuid)`,
      [mixApprovedOrig, mixSource, mixSha, mixFile, editor, mixStagedOrig],
    );
    const list7 = await rpc(client, editor, "admin_list_tutor_knowledge", [
      "", "", null, "", "", "", "", "", 100, 0, "newest",
    ]);
    const row7 = list7.ok
      ? (list7.data?.items ?? []).find((it) => it.curriculumFileId === mixFile)
      : null;
    assert(
      "7 mixed approved and staged ranges expose mixedStatus and fragments",
      row7?.mixedStatus === true && Array.isArray(row7?.fragments) && row7.fragments.length >= 2,
      list7.ok ? JSON.stringify({ mixedStatus: row7?.mixedStatus, fragments: row7?.fragments }) : list7.error,
    );

    // 8. Cross-table duplicates
    await insertCurriculumFile(client, fileId1, "dup-a.pdf", fileShaDup, 5, editor);
    await insertCurriculumFile(client, fileId2, "dup-b.pdf", fileShaDup, 5, editor);
    const parentOnlySha = sha(`083-parent-only-${tag}`);
    await insertCurriculumFile(client, stagedFile, "parent.pdf", parentOnlySha, 20, editor);
    await client.query(
      `insert into public.tutor_knowledge_originals
         (id, filename, content_sha256, byte_size, mime_type, original_bytes, curriculum_file_id, range_start, range_end, created_by)
       values
         ($1, 'p1.pdf', $3, 10, 'application/pdf', null, $4, 1, 10, $5::uuid),
         ($2, 'p2.pdf', $3, 10, 'application/pdf', null, $4, 11, 20, $5::uuid)`,
      [stagedO1, stagedO2, parentOnlySha, stagedFile, editor],
    );
    const dup = await rpc(client, editor, "admin_report_tutor_duplicate_candidates");
    const dupRow = dup.ok
      ? (dup.data?.exactDuplicates ?? []).find((d) => d.contentSha256 === fileShaDup)
      : null;
    const parentNotDup = dup.ok
      ? !(dup.data?.exactDuplicates ?? []).some((d) => d.contentSha256 === parentOnlySha && d.count > 1)
      : false;
    assert(
      "8 duplicate report counts two files same sha",
      dupRow && dupRow.count >= 2,
      dup.ok ? JSON.stringify(dupRow) : dup.error,
    );
    assert(
      "8 parent plus ranges same sha not counted duplicate",
      parentNotDup,
      JSON.stringify((dup.data?.exactDuplicates ?? []).filter((d) => d.contentSha256 === parentOnlySha)),
    );

    // Concurrent / server-side identical-hash enforcement (not browser-local)
    const lookupA = await rpc(client, editor, "admin_lookup_tutor_pdf_by_sha", [fileShaDup]);
    const lookupB = await rpc(client, editor, "admin_lookup_tutor_pdf_by_sha", [fileShaDup]);
    assert(
      "8b server lookup finds identical whole-PDF hash across concurrent checks",
      lookupA.ok && lookupB.ok
        && lookupA.data?.kind === "curriculum"
        && lookupB.data?.kind === "curriculum"
        && lookupA.data?.curriculumFileId
        && lookupA.data.curriculumFileId === lookupB.data.curriculumFileId,
      `a=${JSON.stringify(lookupA)}; b=${JSON.stringify(lookupB)}`,
    );

    // 9. No max(subject_id); mixed workspace subjects → null + mixedMetadata
    const metaFile = cryptoRandom();
    await insertCurriculumFile(client, metaFile, `083-mixed-meta-${tag}.pdf`, sha(`meta-${tag}`), 8, editor);
    const mo1 = cryptoRandom();
    const mo2 = cryptoRandom();
    await client.query(
      `insert into public.tutor_knowledge_originals
         (id, filename, content_sha256, byte_size, mime_type, original_bytes, curriculum_file_id, range_start, range_end, created_by)
       values
         ($1, 'm1.pdf', $3, 10, 'application/pdf', null, $4, 1, 4, $5::uuid),
         ($2, 'm2.pdf', $3, 10, 'application/pdf', null, $4, 5, 8, $5::uuid)`,
      [mo1, mo2, sha(`meta-${tag}`), metaFile, editor],
    );
    await client.query(
      `insert into public.tutor_knowledge_workspaces
         (original_id, document_title, subject_id, resource_kind, country_code, curriculum_code, level_code, language_code,
          sections, extraction_reviewed, content_sha256, created_by)
       values
         ($1, 'Meta A', $3, 'syllabus_objective', 'GH', 'wassce', 'shs', 'en',
           $7::jsonb, false, $4, $5::uuid),
         ($2, 'Meta B', $6, 'syllabus_objective', 'GH', 'wassce', 'shs', 'en',
           $7::jsonb, false, $4, $5::uuid)`,
      [
        mo1,
        mo2,
        MATHS,
        sha("m1"),
        editor,
        ENGLISH,
        JSON.stringify([{ sectionLabel: "Placeholder", bodyText: "meta body", pageStart: 1, pageEnd: 1 }]),
      ],
    );
    const list9 = await rpc(client, editor, "admin_list_tutor_knowledge", [
      "", "", null, "", "", "", "staged", "", 100, 0, "newest",
    ]);
    const row9 = list9.ok
      ? (list9.data?.items ?? []).find((it) => it.curriculumFileId === metaFile)
      : null;
    assert(
      "9 mixed workspace subjects do not invent combined UUID",
      row9?.mixedMetadata === true && (row9?.subjectId === null || row9?.subjectId === undefined),
      list9.ok ? JSON.stringify({ mixedMetadata: row9?.mixedMetadata, subjectId: row9?.subjectId }) : list9.error,
    );

    if (!repair4a.ok) {
      assert("4 repair baseline", false, repair4a.error);
    }
  } finally {
    await client.query("rollback");
    await client.end();
  }

  // True concurrent phase (committed fixtures, two clients). Cleaned up afterwards.
  {
    const editorClient = new pg.Client({ connectionString: dbUrl });
    await editorClient.connect();
    let editor;
    let convFile;
    let r1;
    let r2;
    let rev1;
    let rev2;
    let shaped1;
    let shaped2;
    let lockSha;
    try {
      await editorClient.query("begin");
      editor = await findOrSeedEditor(editorClient);
      const tag = `par-${Date.now().toString(36)}`;
      convFile = cryptoRandom();
      r1 = cryptoRandom();
      r2 = cryptoRandom();
      const convSha = sha(`083-par-${tag}`);
      lockSha = sha(`083-lock-${tag}`);
      await insertCurriculumFile(editorClient, convFile, `083-par-${tag}.pdf`, convSha, 20, editor);
      await editorClient.query(
        `insert into public.tutor_knowledge_originals
           (id, filename, content_sha256, byte_size, mime_type, original_bytes, curriculum_file_id, range_start, range_end, created_by)
         values
           ($1, 'r1.pdf', $3, 10, 'application/pdf', null, $4, 1, 10, $5::uuid),
           ($2, 'r2.pdf', $3, 10, 'application/pdf', null, $4, 11, 20, $5::uuid)`,
        [r1, r2, convSha, convFile, editor],
      );
      const sec1 = [{ sectionLabel: "Part", bodyText: "pages 1-10", pageStart: 1, pageEnd: 10 }];
      const sec2 = [{ sectionLabel: "Part", bodyText: "pages 11-20", pageStart: 11, pageEnd: 20 }];
      rev1 = sha(`par-rev1-${tag}`);
      rev2 = sha(`par-rev2-${tag}`);
      const shape = async (originalId, sections, rev) => {
        const shaped = await editorClient.query(
          `select public.tutor_workspace_sections($1::jsonb) as sections`,
          [JSON.stringify(sections)],
        );
        await editorClient.query(
          `insert into public.tutor_knowledge_workspaces
             (original_id, document_title, subject_id, resource_kind, country_code, curriculum_code, level_code, language_code,
              provenance_label, sections, extraction_reviewed, content_sha256, created_by)
           values ($1, 'Par conv', $2, 'syllabus_objective', 'GH', 'wassce', 'shs', 'en',
              'verify-publisher', $3::jsonb, true, $4, $5::uuid)`,
          [originalId, MATHS, JSON.stringify(shaped.rows[0].sections), rev, editor],
        );
        return shaped.rows[0].sections;
      };
      shaped1 = await shape(r1, sec1, rev1);
      shaped2 = await shape(r2, sec2, rev2);
      await editorClient.query("commit");

      const toClient = (shaped) => (Array.isArray(shaped) ? shaped : []).map((row) => ({
        sectionLabel: row.sectionLabel ?? row.label ?? "Part",
        bodyText: row.bodyText ?? row.text ?? "body",
        pageStart: row.pageStart,
        pageEnd: row.pageEnd,
      }));
      const convertArgs = (orig, rev, shaped) => [
        orig,
        "Par conv",
        MATHS,
        "syllabus_objective",
        "GH",
        "wassce",
        "shs",
        "en",
        "verify-publisher",
        null,
        null,
        JSON.stringify(toClient(shaped)),
        rev,
      ];

      const runConvert = async (originalId, rev, shaped) => {
        const c = new pg.Client({ connectionString: dbUrl });
        await c.connect();
        try {
          await c.query("begin");
          const out = await rpc(c, editor, "admin_convert_tutor_workspace", convertArgs(originalId, rev, shaped));
          if (out.ok) await c.query("commit");
          else await c.query("rollback");
          return out;
        } catch (error) {
          try { await c.query("rollback"); } catch { /* ignore */ }
          return { ok: false, error: error.message ?? String(error) };
        } finally {
          await c.end();
        }
      };
      const [p1, p2] = await Promise.all([
        runConvert(r1, rev1, shaped1),
        runConvert(r2, rev2, shaped2),
      ]);
      const sources = await editorClient.query(
        `select count(distinct source_id)::int as n
         from public.tutor_knowledge_originals
         where curriculum_file_id = $1 and source_id is not null`,
        [convFile],
      );
      assert(
        "5e parallel conversion ends on one source",
        (p1.ok || String(p1.error).includes("TUTOR_BUSY"))
          && (p2.ok || String(p2.error).includes("TUTOR_BUSY"))
          && (p1.ok || p2.ok)
          && sources.rows[0]?.n === 1,
        `p1=${p1.ok ? "ok" : p1.error}; p2=${p2.ok ? "ok" : p2.error}; sources=${sources.rows[0]?.n}`,
      );

      // Concurrent upload enforcement: holding the sha advisory lock forces the peer to TUTOR_BUSY.
      const holder = new pg.Client({ connectionString: dbUrl });
      const waiter = new pg.Client({ connectionString: dbUrl });
      await holder.connect();
      await waiter.connect();
      try {
        await holder.query("begin");
        await holder.query(`select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended($1, 0))`, [lockSha]);
        await waiter.query("begin");
        await waiter.query(`select set_config('lock_timeout', '200ms', true)`);
        let busy = false;
        try {
          await waiter.query(`select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended($1, 0))`, [lockSha]);
        } catch (error) {
          busy = /lock_not_available|canceling statement due to lock timeout|TUTOR_BUSY/i.test(String(error.message));
        }
        await waiter.query("rollback");
        await holder.query("rollback");
        assert("8c concurrent sha advisory lock serialises upload peers", busy);
      } finally {
        await holder.end();
        await waiter.end();
      }
    } catch (error) {
      assert("5e parallel conversion ends on one source", false, String(error.message ?? error));
    } finally {
      try {
        if (convFile) {
          await editorClient.query("begin");
          await editorClient.query(`select set_config('eps.tutor_original_delete', '1', true)`);
          await editorClient.query(`delete from public.tutor_knowledge_workspaces where original_id in ($1, $2)`, [r1, r2]);
          await editorClient.query(`delete from public.tutor_knowledge_originals where curriculum_file_id = $1`, [convFile]);
          await editorClient.query(
            `delete from public.tutor_knowledge_sections where version_id in (
               select id from public.tutor_knowledge_versions where source_id in (
                 select distinct source_id from public.tutor_knowledge_originals where curriculum_file_id = $1
               )
             )`,
            [convFile],
          );
          // originals already deleted; clean orphaned versions/sources created by convert
          await editorClient.query(`
            delete from public.tutor_knowledge_sections s
            using public.tutor_knowledge_versions v
            where s.version_id = v.id
              and v.created_by = $1::uuid
              and v.provenance_label = 'verify-publisher'
              and not exists (select 1 from public.tutor_knowledge_originals o where o.source_id = v.source_id)
          `, [editor]);
          await editorClient.query(`
            delete from public.tutor_knowledge_versions v
            where v.created_by = $1::uuid
              and v.provenance_label = 'verify-publisher'
              and not exists (select 1 from public.tutor_knowledge_originals o where o.source_id = v.source_id)
          `, [editor]);
          await editorClient.query(`
            delete from public.tutor_knowledge_sources s
            where s.created_by = $1::uuid
              and s.document_title = 'Par conv'
              and not exists (select 1 from public.tutor_knowledge_originals o where o.source_id = s.id)
          `, [editor]);
          await editorClient.query(`update public.tutor_curriculum_files set status = 'deleting' where id = $1`, [convFile]);
          await editorClient.query(`delete from public.tutor_curriculum_files where id = $1`, [convFile]);
          await editorClient.query("commit");
        }
      } catch {
        try { await editorClient.query("rollback"); } catch { /* ignore */ }
      }
      await editorClient.end();
    }
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
