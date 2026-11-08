/**
 * Read-only hosted check for whole-file SHA duplicates before creating
 * tutor_knowledge_originals_whole_file_sha_idx. Does not mutate data.
 */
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
  const dupes = await db.query(`
    select content_sha256, count(*)::int as n
    from public.tutor_knowledge_originals
    where curriculum_file_id is null
      and range_start is null
      and range_end is null
    group by content_sha256
    having count(*) > 1
    order by n desc, content_sha256
  `);
  const totals = await db.query(`
    select
      count(*) filter (
        where curriculum_file_id is null and range_start is null and range_end is null
      )::int as whole_file_rows,
      count(distinct content_sha256) filter (
        where curriculum_file_id is null and range_start is null and range_end is null
      )::int as distinct_whole_file_sha,
      count(*)::int as all_original_rows
    from public.tutor_knowledge_originals
  `);
  await db.query("rollback");
  console.log(JSON.stringify({
    readOnly: true,
    predicate: "curriculum_file_id is null and range_start is null and range_end is null",
    totals: totals.rows[0],
    duplicateGroups: dupes.rowCount,
    duplicates: dupes.rows,
    canCreateUniqueIndexWithoutChangingRecords: dupes.rowCount === 0,
  }, null, 2));
} finally {
  await db.end();
}
