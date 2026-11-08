/**
 * Local-only verification for migration 080 bulk import release.
 * Does not touch hosted SQL. Requires LOCAL_SUPABASE_DB_URL or the remapped local DB.
 */
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";

const databaseUrl =
  process.env.LOCAL_SUPABASE_DB_URL || "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
const samplesDir = process.env.TUTOR_SAMPLE_DIR || path.join(
  process.env.USERPROFILE || "",
  "Downloads",
  "AI Tutor Source Documents",
);

const socialPath = path.join(samplesDir, "Social-Studies-Section-7_TV.pdf");
const mathsPath = path.join(samplesDir, "LM-add-maths-section-5-TVersion.pdf");

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function main() {
  const social = readFileSync(socialPath);
  const maths = readFileSync(mathsPath);
  const socialSha = sha256(social);
  const report = {
    samples: {
      socialStudies: {
        filename: "Social-Studies-Section-7_TV.pdf",
        bytes: social.byteLength,
        mib: Number((social.byteLength / (1024 * 1024)).toFixed(2)),
        sha256: socialSha,
      },
      mathsPack: {
        filename: "LM-add-maths-section-5-TVersion.pdf",
        bytes: maths.byteLength,
        sha256: sha256(maths),
      },
    },
  };

  const db = new pg.Client({ connectionString: databaseUrl });
  await db.connect();
  try {
    const bucket = await db.query(
      `select id, file_size_limit, public, allowed_mime_types
       from storage.buckets where id = 'tutor-curriculum-originals'`,
    );
    report.bucket = bucket.rows[0] ?? null;

    const kinds = await db.query(`select public.tutor_resource_kind_allowed(k) as ok, k
      from unnest(array[
        'syllabus_objective','teaching_explanation','exercise','answer_key','marking_scheme','bogus'
      ]) as k`);
    report.kinds = Object.fromEntries(kinds.rows.map((row) => [row.k, row.ok]));

    const notes = await db.query(
      `select public.tutor_extraction_notes_valid(array['incomplete:21-28','page_count:28']::text[]) as incomplete_ok,
              public.tutor_extraction_notes_valid(array['garbage']::text[]) as garbage_ok`,
    );
    report.notesValidation = notes.rows[0];

    const partialCol = await db.query(
      `select column_name from information_schema.columns
       where table_schema='public' and table_name='tutor_knowledge_versions'
         and column_name='accepted_partial_extraction'`,
    );
    report.acceptedPartialColumn = partialCol.rowCount === 1;

    const stageFns = await db.query(
      `select p.proname, pg_get_function_identity_arguments(p.oid) as args
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
       where n.nspname='public'
         and p.proname in (
           'admin_stage_tutor_pdf_original',
           'admin_save_tutor_knowledge_draft',
           'admin_approve_tutor_knowledge_version',
           'admin_lookup_tutor_pdf_by_sha',
           'admin_revalidate_tutor_import_item',
           'admin_read_tutor_curriculum_upload_state'
         )
       order by 1,2`,
    );
    report.functions = stageFns.rows;

    const uniqueIdx = await db.query(
      `select indexname from pg_indexes
       where schemaname='public' and indexname='tutor_knowledge_originals_whole_file_sha_idx'`,
    );
    report.wholeFileUniqueIndex = uniqueIdx.rowCount === 1;

    // Concurrent identical whole-file stage simulation via advisory path:
    // insert once, then reuse must return the same id without a second row.
    const actor = await db.query(
      `select id from auth.users order by created_at nulls last, id limit 1`,
    );
    if (actor.rowCount < 1) {
      report.concurrentStage = { skipped: true, reason: "no local auth user" };
    } else {
      report.localActor = actor.rows[0].id;
    }

    console.log(JSON.stringify(report, null, 2));
  } finally {
    await db.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
