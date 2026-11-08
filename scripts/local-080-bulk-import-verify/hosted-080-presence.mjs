/** Read-only check whether migration 080 objects exist on the hosted database. */
import pg from "pg";

const url = process.env.TUTOR_EMBEDDING_DATABASE_URL;
if (!url) {
  console.error("TUTOR_EMBEDDING_DATABASE_URL missing");
  process.exit(2);
}

const db = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await db.connect();
try {
  await db.query("begin");
  await db.query("set transaction read only");
  const bucket = await db.query(
    `select id, file_size_limit::bigint as file_size_limit, public
     from storage.buckets where id = 'tutor-curriculum-originals'`,
  );
  const partial = await db.query(
    `select 1 from information_schema.columns
     where table_schema='public' and table_name='tutor_knowledge_versions'
       and column_name='accepted_partial_extraction'`,
  );
  const kindFn = await db.query(
    `select public.tutor_resource_kind_allowed('exercise') as exercise_ok,
            public.tutor_resource_kind_allowed('teaching_explanation') as teaching_ok`,
  ).catch((error) => ({ rows: [{ error: error.message }] }));
  const idx = await db.query(
    `select indexname from pg_indexes
     where schemaname='public' and indexname='tutor_knowledge_originals_whole_file_sha_idx'`,
  );
  const recentPending = await db.query(
    `select id, filename, byte_size, status, created_at
     from public.tutor_curriculum_files
     where created_at > now() - interval '2 days'
     order by created_at desc
     limit 20`,
  );
  await db.query("rollback");
  console.log(JSON.stringify({
    readOnly: true,
    bucket: bucket.rows[0] ?? null,
    acceptedPartialColumn: partial.rowCount > 0,
    kindFn: kindFn.rows[0],
    wholeFileIndex: idx.rowCount > 0,
    recentCurriculumFiles: recentPending.rows,
  }, null, 2));
} finally {
  await db.end();
}
