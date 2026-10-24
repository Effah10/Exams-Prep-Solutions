/**
 * Isolated proof for migration 065. The hosted database already has it. Do not apply it again.
 * No remote database and no embedding provider call.
 *
 *   node scripts/local-065-tutor-embedding-verify/run.mjs
 */
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..", "..");
const migrations = path.join(root, "supabase", "migrations");
const deps = path.join(root, "scripts", "local-016-ticket-reads-verify");
const dataDir = path.join(__dirname, ".pgdata");
const port = 55476;
const pg = createRequire(path.join(deps, "package.json"))("pg");

const EDITOR = "54000000-0000-4000-8000-000000000002";
const VIEWER = "54000000-0000-4000-8000-000000000003";
const MATHS = "22222222-2222-4222-8222-222222222222";
const NEAR = [1, 0, 0, 0, 0, 0, 0, 0];
const FAR = [0, 1, 0, 0, 0, 0, 0, 0];
const MODEL = "text-embedding-3-small";

function sha(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

function store(client, sectionId, versionId, chunkText, chunkIndex, vector) {
  return asService(
    client,
    "select public.tutor_store_section_embedding($1,$2,$3,$4,$5,$6,$7) as value",
    [sectionId, versionId, sha(chunkText), chunkIndex, chunkText, MODEL, vector],
  );
}

const results = [];
function check(name, condition, detail = "") {
  results.push(Boolean(condition));
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${!condition && detail ? ` — ${detail}` : ""}`);
}

async function as(client, userId, sql, params = []) {
  await client.query("begin");
  try {
    await client.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    await client.query("select set_config('request.jwt.claim.role', 'authenticated', true)");
    await client.query("set local role authenticated");
    const out = await client.query(sql, params);
    await client.query("commit");
    return { ok: true, rows: out.rows };
  } catch (error) {
    await client.query("rollback");
    return { ok: false, code: error.code, error: error.message };
  }
}

async function asService(client, sql, params = []) {
  return asServiceWith(client, sql, params, false);
}

async function asServiceOpen(client, sql, params = []) {
  return asServiceWith(client, sql, params, true);
}

async function asServiceWith(client, sql, params, openTimeout) {
  await client.query("begin");
  try {
    await client.query("set local role service_role");
    if (openTimeout) {
      await client.query("set local statement_timeout = 0");
      await client.query("set local lock_timeout = 0");
    }
    const out = await client.query(sql, params);
    await client.query("commit");
    return { ok: true, rows: out.rows };
  } catch (error) {
    await client.query("rollback");
    return { ok: false, code: error.code, error: error.message };
  }
}

function section(label, body, pageStart, pageEnd) {
  return { sectionLabel: label, bodyText: body, pageStart, pageEnd };
}

async function save(db, title, kind, body, country = "GH", curriculum = "wassce") {
  const saved = await as(
    db,
    EDITOR,
    "select public.admin_save_tutor_knowledge_draft($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) as value",
    [null, country, curriculum, MATHS, "shs", "en", title, kind, "Synthetic fixture", null, null, JSON.stringify([section("Section", body, 2, 3)]), null],
  );
  if (!saved.ok) return saved;
  const approved = await as(
    db,
    EDITOR,
    "select public.admin_approve_tutor_knowledge_version($1,$2) as value",
    [saved.rows[0].value.versionId, saved.rows[0].value.contentSha256],
  );
  if (!approved.ok) return approved;
  const row = await db.query(
    "select id, version_id, body_text from public.tutor_knowledge_sections where version_id = $1",
    [saved.rows[0].value.versionId],
  );
  return { ok: true, section: row.rows[0], versionId: saved.rows[0].value.versionId };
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
  await admin.query("create database eps_065 with encoding 'UTF8' template template0 lc_collate 'C' lc_ctype 'C'");
  await admin.end();
  const db = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_065" });
  await db.connect();
  let stopped = false;
  try {
    await db.query(fs.readFileSync(path.join(root, "scripts", "local-011-verify", "auth_stub.sql"), "utf8"));
    await db.query(`
      alter table auth.users add column if not exists raw_app_meta_data jsonb not null default '{}'::jsonb;
      alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
      alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
      alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    `);
    for (const file of fs.readdirSync(migrations).filter((name) => name.endsWith(".sql")).sort()) {
      if (file.includes("_013_")) {
        await db.query(fs.readFileSync(path.join(root, "scripts", "local-013-grants-verify", "storage_stub.sql"), "utf8"));
      }
      await db.query(fs.readFileSync(path.join(migrations, file), "utf8"));
    }
    await db.query("insert into auth.users (id, email) values ($1, $2)", [EDITOR, "editor065@test.local"]);
    await db.query("update public.profiles set role = 'admin', is_active = true, country_code = 'GH', full_name = 'Editor Admin' where id = $1", [EDITOR]);
    await db.query("insert into auth.users (id, email) values ($1, $2)", [VIEWER, "viewer065@test.local"]);
    await db.query("update public.profiles set role = 'admin', is_active = true, country_code = 'GH', full_name = 'Viewer Admin' where id = $1", [VIEWER]);
    await db.query(
      `insert into public.admin_memberships (user_id, level, status, permissions, delegable, created_by)
       values ($1, 'sub_admin', 'active', array['content.view','content.edit','content.publish'], '{}', $1)`,
      [EDITOR],
    );

    const body = "Plants make food using light in their leaves.";
    const nodeHash = sha(body);
    const sqlHash = await db.query("select public.tutor_section_body_sha($1) as hash", [body]);
    check("section hash matches node and postgres", sqlHash.rows[0].hash === nodeHash, sqlHash.rows[0].hash);

    const teaching = await save(db, "Synthetic embedding plant", "teaching_explanation", body);
    check("approved teaching section can be saved", teaching.ok, JSON.stringify(teaching));
    const syllabus = await save(db, "Synthetic embedding syllabus", "syllabus_objective", "Learners should describe how plants make food.");
    check("approved syllabus section can be saved", syllabus.ok, JSON.stringify(syllabus));
    const otherCountry = await save(db, "Synthetic embedding nigeria", "teaching_explanation", body, "NG");
    check("other-country teaching section can be saved", otherCountry.ok, JSON.stringify(otherCountry));
    const distractor = await save(db, "Synthetic embedding river", "teaching_explanation", "A power plant stands beside the river.");
    check("distractor teaching section can be saved", distractor.ok, JSON.stringify(distractor));

    const draftSave = await as(
      db,
      EDITOR,
      "select public.admin_save_tutor_knowledge_draft($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) as value",
      [null, "GH", "wassce", MATHS, "shs", "en", "Synthetic embedding draft", "teaching_explanation", "Synthetic fixture", null, null, JSON.stringify([section("Section", body, 2, 3)]), null],
    );
    const draftSection = draftSave.ok
      ? await db.query("select id from public.tutor_knowledge_sections where version_id = $1", [draftSave.rows[0].value.versionId])
      : { rows: [] };
    const draftStore = draftSection.rows[0]
      ? await store(db, draftSection.rows[0].id, draftSave.rows[0].value.versionId, body, 0, NEAR)
      : { ok: false, error: "no draft section" };
    check("a draft section cannot be indexed", !draftStore.ok && String(draftStore.error).includes("TUTOR_INVALID"), JSON.stringify(draftStore));

    const stored = teaching.ok ? await store(db, teaching.section.id, teaching.versionId, body, 0, NEAR) : { ok: false };
    check("service role stores an embedding for the approved chunk and its hash", stored.ok && stored.rows[0].value.contentSha256 === nodeHash, JSON.stringify(stored));
    const staleHash = teaching.ok
      ? await asService(db, "select public.tutor_store_section_embedding($1,$2,$3,$4,$5,$6,$7)", [teaching.section.id, teaching.versionId, "c".repeat(64), 0, body, MODEL, NEAR])
      : { ok: false };
    check("a vector is not stored under a hash that does not match the chunk", !staleHash.ok && String(staleHash.error).includes("TUTOR_INVALID"), JSON.stringify(staleHash));
    const wrongVersion = teaching.ok && syllabus.ok
      ? await store(db, teaching.section.id, syllabus.versionId, body, 0, NEAR)
      : { ok: false };
    check("a vector is not attached to a different revision", !wrongVersion.ok && String(wrongVersion.error).includes("TUTOR_INVALID"), JSON.stringify(wrongVersion));
    if (syllabus.ok) await store(db, syllabus.section.id, syllabus.versionId, syllabus.section.body_text, 0, NEAR);
    if (otherCountry.ok) await store(db, otherCountry.section.id, otherCountry.versionId, body, 0, NEAR);
    if (distractor.ok) await store(db, distractor.section.id, distractor.versionId, distractor.section.body_text, 0, FAR);

    const badVectors = teaching.ok ? [
      ["NaN", "ARRAY['NaN'::float8, 0, 0, 0, 0, 0, 0, 0]"],
      ["infinity", "ARRAY['Infinity'::float8, 0, 0, 0, 0, 0, 0, 0]"],
      ["null component", "ARRAY[1, NULL, 0, 0, 0, 0, 0, 0]::float8[]"],
      ["zero", "ARRAY[0, 0, 0, 0, 0, 0, 0, 0]::float8[]"],
      ["two dimensions", "ARRAY[[1,0,0,0,0,0,0,0],[0,1,0,0,0,0,0,0]]::float8[]"],
    ] : [];
    for (const [label, sqlArray] of badVectors) {
      const rejected = await asService(
        db,
        `select public.tutor_store_section_embedding($1,$2,$3,0,$4,'${MODEL}', ${sqlArray})`,
        [teaching.section.id, teaching.versionId, nodeHash, body],
      );
      check(`a ${label} vector is rejected`, !rejected.ok && String(rejected.error).includes("TUTOR_INVALID"), JSON.stringify(rejected));
    }
    const wider = Array.from({ length: 16 }, (_, index) => (index === 0 ? 1 : 0));
    const incompatible = teaching.ok
      ? await store(db, teaching.section.id, teaching.versionId, body, 0, wider)
      : { ok: false };
    check("a vector with a different dimension from the scope is rejected", !incompatible.ok && String(incompatible.error).includes("TUTOR_INVALID"), JSON.stringify(incompatible));

    const unindexed = await save(db, "Synthetic embedding unindexed", "teaching_explanation", "Unindexed approved teaching text.");
    const listedDenied = await as(
      db,
      EDITOR,
      "select public.tutor_list_approved_embedding_chunks($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
      ["GH", "wassce", MATHS, "shs", "en", "teaching_explanation", MODEL, 8, null, null, 40],
    );
    const chunksDenied = await asService(db, "select public.tutor_knowledge_chunks($1)", [body]);
    const listed = await asService(
      db,
      "select public.tutor_list_approved_embedding_chunks($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as value",
      ["GH", "wassce", MATHS, "shs", "en", "teaching_explanation", MODEL, 8, null, null, 40],
    );
    const listedChunks = listed.ok ? listed.rows[0].value.chunks : [];
    const storedChunk = listedChunks.find((item) => item.sectionId === teaching.section?.id);
    const freshChunk = listedChunks.find((item) => item.sectionId === unindexed.section?.id);
    check(
      "service role lists approved chunks with the exact revision and hash",
      listed.ok
        && storedChunk?.indexed === true
        && storedChunk.versionId === teaching.versionId
        && storedChunk.contentSha256 === nodeHash
        && storedChunk.chunkText === body
        && freshChunk?.indexed === false
        && freshChunk.contentSha256 === sha(freshChunk.chunkText),
      JSON.stringify({ storedChunk, freshChunk, listed: listed.ok ? listed.rows[0].value.chunks.length : listed }),
    );
    check(
      "raw chunk reads stay revoked and only the list function is granted to service role",
      !listedDenied.ok && listedDenied.code === "42501" && !chunksDenied.ok && chunksDenied.code === "42501",
      JSON.stringify({ listedDenied, chunksDenied }),
    );

    const dimLeft = await save(db, "Synthetic dim left", "teaching_explanation", "Left dimension fixture text.", "GH", "bece");
    const dimRight = await save(db, "Synthetic dim right", "teaching_explanation", "Right dimension fixture text.", "GH", "bece");
    const dimWide = Array.from({ length: 16 }, (_, index) => (index === 0 ? 1 : 0));
    const holdLeft = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_065" });
    const holdRight = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_065" });
    const runLeft = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_065" });
    const runRight = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_065" });
    await holdLeft.connect();
    await holdRight.connect();
    await runLeft.connect();
    await runRight.connect();
    const leftSource = dimLeft.ok
      ? (await db.query("select source_id from public.tutor_knowledge_versions where id = $1", [dimLeft.versionId])).rows[0].source_id
      : null;
    const rightSource = dimRight.ok
      ? (await db.query("select source_id from public.tutor_knowledge_versions where id = $1", [dimRight.versionId])).rows[0].source_id
      : null;
    if (dimLeft.ok && dimRight.ok) {
      await holdLeft.query("begin");
      await holdRight.query("begin");
      await holdLeft.query("select id from public.tutor_knowledge_sources where id = $1 for update", [leftSource]);
      await holdRight.query("select id from public.tutor_knowledge_sources where id = $1 for update", [rightSource]);
    }
    const dimRace = dimLeft.ok && dimRight.ok
      ? Promise.all([
        store(runLeft, dimLeft.section.id, dimLeft.versionId, dimLeft.section.body_text, 0, NEAR),
        store(runRight, dimRight.section.id, dimRight.versionId, dimRight.section.body_text, 0, dimWide),
      ])
      : Promise.resolve([ { ok: false }, { ok: false } ]);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await holdLeft.query("rollback").catch(() => {});
    await holdRight.query("rollback").catch(() => {});
    const [dimA, dimB] = await dimRace;
    const dimRows = await db.query(
      "select count(distinct dimensions)::int as widths, count(*)::int as rows from public.tutor_section_embeddings where curriculum_code = 'bece' and model = $1",
      [MODEL],
    );
    const dimOk = [dimA, dimB].filter((item) => item.ok).length;
    const dimInvalid = [dimA, dimB].filter((item) => !item.ok && String(item.error).includes("TUTOR_INVALID")).length;
    check(
      "simultaneous incompatible dimensions in one scope leave a single width",
      dimOk === 1 && dimInvalid === 1 && dimRows.rows[0].widths === 1 && dimRows.rows[0].rows === 1,
      JSON.stringify({ dimA, dimB, dimRows: dimRows.rows[0] }),
    );
    await holdLeft.end();
    await holdRight.end();
    await runLeft.end();
    await runRight.end();

    const userMatch = await as(
      db,
      EDITOR,
      "select public.tutor_match_section_embeddings($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
      ["GH", "wassce", MATHS, "shs", "en", null, "teaching_explanation", "text-embedding-3-small", NEAR, 0.72, 4],
    );
    check("an authenticated admin cannot call the embedding match", !userMatch.ok && userMatch.code === "42501", JSON.stringify(userMatch));

    const matched = await asService(
      db,
      "select public.tutor_match_section_embeddings($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as value",
      ["GH", "wassce", MATHS, "shs", "en", null, "teaching_explanation", "text-embedding-3-small", NEAR, 0.72, 4],
    );
    const passages = matched.ok ? matched.rows[0].value.passages : [];
    check(
      "in-scope teaching with a near vector is returned with its original text",
      matched.ok
        && matched.rows[0].value.answerConfidence == null
        && passages.length === 1
        && passages[0].sectionId === teaching.section.id
        && passages[0].chunkText === body
        && passages[0].pageStart === 2
        && passages[0].similarity >= 0.72,
      JSON.stringify(matched.ok ? matched.rows[0].value : matched),
    );

    const syllabusMatch = await asService(
      db,
      "select public.tutor_match_section_embeddings($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as value",
      ["GH", "wassce", MATHS, "shs", "en", null, "teaching_explanation", "text-embedding-3-small", NEAR, 0.72, 4],
    );
    check(
      "a syllabus vector is not returned as teaching",
      syllabusMatch.ok && !syllabusMatch.rows[0].value.passages.some((item) => item.sectionId === syllabus.section?.id),
      JSON.stringify(syllabusMatch.ok ? syllabusMatch.rows[0].value.passages : syllabusMatch),
    );

    const nigeriaMatch = await asService(
      db,
      "select public.tutor_match_section_embeddings($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as value",
      ["GH", "wassce", MATHS, "shs", "en", null, "teaching_explanation", "text-embedding-3-small", NEAR, 0.72, 4],
    );
    check(
      "another country is outside the scanned scope",
      nigeriaMatch.ok && !nigeriaMatch.rows[0].value.passages.some((item) => item.countryCode === "NG"),
    );

    const lateBody = `${"word ".repeat(160)}LATE_MARKER sits at the end.`;
    const late = await save(db, "Synthetic embedding late", "teaching_explanation", lateBody);
    const lateChunks = late.ok
      ? await db.query("select chunk_index, chunk_text from public.tutor_knowledge_chunks($1) order by chunk_index", [lateBody])
      : { rows: [] };
    if (late.ok) {
      await store(db, late.section.id, late.versionId, lateChunks.rows[0].chunk_text, lateChunks.rows[0].chunk_index, FAR);
      const last = lateChunks.rows[lateChunks.rows.length - 1];
      await store(db, late.section.id, late.versionId, last.chunk_text, last.chunk_index, NEAR);
    }
    const lateMatch = late.ok
      ? await asService(db, "select public.tutor_match_section_embeddings($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as value", ["GH", "wassce", MATHS, "shs", "en", null, "teaching_explanation", MODEL, NEAR, 0.72, 4])
      : { ok: false };
    const lateHit = lateMatch.ok ? lateMatch.rows[0].value.passages.find((item) => item.sectionId === late.section.id) : null;
    check(
      "a relevant chunk late in a long section is returned, not the opening",
      Boolean(lateHit)
        && lateHit.chunkIndex > 0
        && lateHit.chunkText.includes("LATE_MARKER")
        && lateHit.chunkText !== lateChunks.rows[0].chunk_text
        && lateHit.pageStart === 2,
      JSON.stringify(lateHit),
    );

    const oldest = await save(db, "Synthetic embedding oldest", "teaching_explanation", "Oldest approved teaching note.");
    if (oldest.ok) await store(db, oldest.section.id, oldest.versionId, oldest.section.body_text, 0, NEAR);
    for (let index = 0; index < 40; index += 1) {
      const pad = await save(db, `Synthetic embedding pad ${index}`, "teaching_explanation", `Pad note ${index}.`);
      if (pad.ok) await store(db, pad.section.id, pad.versionId, pad.section.body_text, 0, FAR);
    }
    const beyond = await asService(
      db,
      "select public.tutor_match_section_embeddings($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as value",
      ["GH", "wassce", MATHS, "shs", "en", null, "teaching_explanation", MODEL, NEAR, 0.99, 4],
    );
    const scopeCount = await db.query(
      "select count(*)::int as count from public.tutor_section_embeddings where country_code = 'GH' and resource_kind = 'teaching_explanation' and model = $1",
      [MODEL],
    );
    const matchSource = await db.query("select prosrc from pg_proc where proname = 'tutor_match_section_embeddings'");
    check(
      "a relevant section beyond the newest 40 is still found",
      beyond.ok
        && scopeCount.rows[0].count > 40
        && !matchSource.rows[0].prosrc.includes("limit 40")
        && beyond.rows[0].value.passages.some((item) => item.sectionId === oldest.section?.id),
      JSON.stringify({ count: scopeCount.rows[0], ids: beyond.ok ? beyond.rows[0].value.passages.map((item) => item.documentTitle) : beyond }),
    );

    async function timeMatch(label, country, curriculum, vector) {
      const counted = await db.query(
        "select count(*)::int as count from public.tutor_section_embeddings where country_code = $1 and curriculum_code = $2 and resource_kind = 'teaching_explanation' and model = $3",
        [country, curriculum, MODEL],
      );
      const started = Date.now();
      const matched = await asService(
        db,
        "select public.tutor_match_section_embeddings($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as value",
        [country, curriculum, MATHS, "shs", "en", null, "teaching_explanation", MODEL, vector, 0.99, 4],
      );
      const elapsed = Date.now() - started;
      console.log(`TIMING ${label} rows=${counted.rows[0].count} dimensions=${vector.length} ms=${elapsed}`);
      return { ok: matched.ok, rows: counted.rows[0].count, ms: elapsed };
    }
    const smallTiming = await timeMatch("small", "NG", "wassce", NEAR);
    const deskTiming = await timeMatch("desk", "GH", "wassce", NEAR);
    const wideBody = "Wide dimension timing note.";
    const wideSections = Array.from({ length: 40 }, (_, index) => section(`Wide ${index}`, `${wideBody} ${index}`, 1, 1));
    const wideSaved = await as(
      db,
      EDITOR,
      "select public.admin_save_tutor_knowledge_draft($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) as value",
      [null, "GH", "wide", MATHS, "shs", "en", "Synthetic wide timing", "teaching_explanation", "Synthetic fixture", null, null, JSON.stringify(wideSections), null],
    );
    const wideApproved = wideSaved.ok
      ? await as(db, EDITOR, "select public.admin_approve_tutor_knowledge_version($1,$2) as value", [wideSaved.rows[0].value.versionId, wideSaved.rows[0].value.contentSha256])
      : { ok: false };
    const wideRows = wideApproved.ok
      ? await db.query("select id, version_id, body_text from public.tutor_knowledge_sections where version_id = $1 order by id", [wideSaved.rows[0].value.versionId])
      : { rows: [] };
    const wideVector = Array.from({ length: 1536 }, () => 0);
    wideVector[0] = 1;
    for (const row of wideRows.rows) {
      await store(db, row.id, row.version_id, row.body_text, 0, wideVector);
    }
    const wideTiming = await timeMatch("model-width", "GH", "wide", wideVector);
    const widePlan = await db.query(
      `explain (analyze, format json)
       select public.tutor_embedding_cosine($1, embedding)
       from public.tutor_section_embeddings
       where country_code = 'GH' and curriculum_code = 'wide' and subject_id = $2 and level_code = 'shs' and language_code = 'en' and resource_kind = 'teaching_explanation' and model = $3`,
      [wideVector, MATHS, MODEL],
    );
    const planMs = widePlan.rows[0]["QUERY PLAN"]?.[0]?.["Execution Time"];
    const planNode = widePlan.rows[0]["QUERY PLAN"]?.[0]?.Plan?.["Node Type"] ?? "";
    const planIndex = widePlan.rows[0]["QUERY PLAN"]?.[0]?.Plan?.["Index Name"] ?? widePlan.rows[0]["QUERY PLAN"]?.[0]?.Plan?.Plans?.[0]?.["Index Name"] ?? "";
    console.log(`TIMING cosine-scan rows=${wideTiming.rows} dimensions=1536 explain_ms=${planMs} node=${planNode} index=${planIndex || "none"}`);
    const indexDefs = await db.query("select indexdef from pg_indexes where tablename = 'tutor_section_embeddings'");
    const matchBody = await db.query("select prosrc from pg_proc where proname = 'tutor_match_section_embeddings'");
    const approximate = indexDefs.rows.some((row) => /hnsw|ivfflat/i.test(row.indexdef));
    check(
      "the scope index narrows candidates and cosine still scores each vector",
      smallTiming.ok && deskTiming.ok && wideTiming.ok
        && smallTiming.rows === 1
        && deskTiming.rows > 40
        && wideTiming.rows === 40
        && !approximate
        && matchBody.rows[0].prosrc.includes("tutor_embedding_cosine")
        && indexDefs.rows.some((row) => row.indexdef.includes("tutor_section_embeddings_scope_idx")),
      JSON.stringify({ smallTiming, deskTiming, wideTiming, planMs, planNode, planIndex, approximate }),
    );

    const gate = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_065" });
    const caller = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_065" });
    await gate.connect();
    await caller.connect();
    await gate.query("begin");
    await gate.query("lock table public.tutor_section_embeddings in access exclusive mode");
    const boundStarted = Date.now();
    let released = false;
    const releaseGate = setTimeout(() => {
      released = true;
      gate.query("rollback").catch(() => {});
    }, 12000);
    const bounded = await asServiceOpen(
      caller,
      "select public.tutor_match_section_embeddings($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as value",
      ["GH", "wassce", MATHS, "shs", "en", null, "teaching_explanation", MODEL, NEAR, 0.72, 4],
    );
    const boundElapsed = Date.now() - boundStarted;
    clearTimeout(releaseGate);
    if (!released) await gate.query("rollback");
    console.log(`TIMING match-bound ms=${boundElapsed}`);
    check(
      "the match RPC stops a lock wait within three seconds",
      !bounded.ok
        && boundElapsed >= 1000
        && boundElapsed <= 8000
        && (String(bounded.error).includes("TUTOR_BUSY") || String(bounded.error).toLowerCase().includes("timeout")),
      JSON.stringify({ bounded, boundElapsed, released }),
    );
    await gate.end();
    await caller.end();

    const holder = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_065" });
    const racer = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_065" });
    await holder.connect();
    await racer.connect();
    const sourceId = teaching.ok
      ? (await db.query("select source_id from public.tutor_knowledge_versions where id = $1", [teaching.versionId])).rows[0].source_id
      : null;
    await holder.query("begin");
    await holder.query("select id from public.tutor_knowledge_sources where id = $1 for update", [sourceId]);
    const busyStarted = Date.now();
    const busy = await store(racer, teaching.section.id, teaching.versionId, body, 0, NEAR);
    const busyElapsed = Date.now() - busyStarted;
    await holder.query("rollback");
    check(
      "indexing waits on the same source lock as withdrawal and stops within three seconds",
      !busy.ok && String(busy.error).includes("TUTOR_BUSY") && busyElapsed >= 1000 && busyElapsed <= 8000,
      JSON.stringify({ busy, busyElapsed }),
    );
    await holder.end();
    await racer.end();

    const race = await save(db, "Synthetic embedding race", "teaching_explanation", body);
    if (race.ok) await store(db, race.section.id, race.versionId, body, 0, NEAR);
    const left = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_065" });
    const right = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_065" });
    await left.connect();
    await right.connect();
    if (race.ok) {
      await Promise.all([
        as(left, EDITOR, "select public.admin_withdraw_tutor_knowledge_version($1,$2)", [race.versionId, "Synthetic withdrawal racing the index."]),
        store(right, race.section.id, race.versionId, body, 0, NEAR),
      ]);
    }
    const raceLeft = race.ok
      ? await db.query("select count(*)::int as count from public.tutor_section_embeddings where version_id = $1", [race.versionId])
      : { rows: [{ count: -1 }] };
    const raceStore = race.ok ? await store(db, race.section.id, race.versionId, body, 0, NEAR) : { ok: true };
    check(
      "a withdrawal racing an index write leaves no embedding, and a later write is refused",
      raceLeft.rows[0].count === 0 && !raceStore.ok && String(raceStore.error).includes("TUTOR_INVALID"),
      JSON.stringify({ count: raceLeft.rows[0], raceStore }),
    );
    await left.end();
    await right.end();

    await db.query("update public.tutor_section_embeddings set content_sha256 = $2 where section_id = $1", [teaching.section.id, "b".repeat(64)]);
    const stale = await asService(
      db,
      "select public.tutor_match_section_embeddings($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as value",
      ["GH", "wassce", MATHS, "shs", "en", null, "teaching_explanation", "text-embedding-3-small", NEAR, 0.72, 4],
    );
    check(
      "a hash that does not match the chunk is ignored",
      stale.ok && !stale.rows[0].value.passages.some((item) => item.sectionId === teaching.section.id),
      JSON.stringify(stale.ok ? stale.rows[0].value.passages.map((item) => item.sectionId) : stale),
    );
    await db.query("update public.tutor_section_embeddings set content_sha256 = $2 where section_id = $1", [teaching.section.id, nodeHash]);

    const withdrawn = await as(db, EDITOR, "select public.admin_withdraw_tutor_knowledge_version($1,$2)", [teaching.versionId, "Synthetic withdrawal for the embedding test."]);
    const after = await db.query("select count(*)::int as count from public.tutor_section_embeddings where version_id = $1", [teaching.versionId]);
    const gone = await asService(
      db,
      "select public.tutor_match_section_embeddings($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as value",
      ["GH", "wassce", MATHS, "shs", "en", null, "teaching_explanation", "text-embedding-3-small", NEAR, 0.72, 4],
    );
    check(
      "withdrawal deletes the index and the passage disappears",
      withdrawn.ok && after.rows[0].count === 0 && gone.ok && !gone.rows[0].value.passages.some((item) => item.sectionId === teaching.section.id),
      JSON.stringify({ withdrawn, after: after.rows[0], gone: gone.ok ? gone.rows[0].value : gone }),
    );

    const matchConfig = await db.query("select proconfig, prosrc from pg_proc where proname = 'tutor_match_section_embeddings'");
    const configText = JSON.stringify(matchConfig.rows[0].proconfig ?? []);
    await db.query(`
      create or replace function public.tutor_embedding_cosine(p_left double precision[], p_right double precision[])
      returns double precision
      language plpgsql
      volatile
      set search_path = ''
      as $fn$
      begin
        perform pg_catalog.pg_sleep(8);
        return 1;
      end;
      $fn$;
    `);
    const slowCaller = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "eps_065" });
    await slowCaller.connect();
    const slowPid = await slowCaller.query("select pg_backend_pid() as pid");
    const cancelSlow = setTimeout(() => {
      db.query("select pg_cancel_backend($1)", [slowPid.rows[0].pid]).catch(() => {});
    }, 12000);
    const slowStarted = Date.now();
    await slowCaller.query("begin");
    let slow = { ok: false, code: "", error: "not started" };
    try {
      await slowCaller.query("set transaction read only");
      await slowCaller.query("set local role service_role");
      await slowCaller.query("set local lock_timeout = 0");
      await slowCaller.query("set local statement_timeout = '2s'");
      await slowCaller.query(
        "select public.tutor_match_section_embeddings($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as value",
        ["GH", "wassce", MATHS, "shs", "en", null, "teaching_explanation", MODEL, NEAR, 0.72, 4],
      );
      await slowCaller.query("commit");
      slow = { ok: true, code: "", error: "" };
    } catch (error) {
      await slowCaller.query("rollback");
      slow = { ok: false, code: error.code, error: error.message };
    }
    const slowElapsed = Date.now() - slowStarted;
    clearTimeout(cancelSlow);
    console.log(`TIMING compute-bound ms=${slowElapsed} code=${slow.code}`);
    check(
      "a slow match computation stops on the timeout set before the statement",
      !slow.ok
        && slowElapsed >= 1000
        && slowElapsed <= 5000
        && !configText.includes("statement_timeout")
        && !matchConfig.rows[0].prosrc.includes("statement_timeout")
        && (String(slow.error).includes("TUTOR_BUSY") || String(slow.error).toLowerCase().includes("statement timeout")),
      JSON.stringify({ slow, slowElapsed, configText }),
    );
    await slowCaller.end();
  } finally {
    await db.end().catch(() => {});
    if (!stopped) {
      stopped = true;
      await postgres.stop().catch(() => {});
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
  }

  const failed = results.filter((item) => !item).length;
  console.log(`${results.length - failed}/${results.length}`);
  if (failed) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
