import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";

const url = process.env.TUTOR_EMBEDDING_DATABASE_URL;
if (!url) {
  console.error("TUTOR_EMBEDDING_DATABASE_URL missing");
  process.exit(2);
}

const socialPath = path.join(
  process.env.USERPROFILE || "",
  "Downloads",
  "AI Tutor Source Documents",
  "Social-Studies-Section-7_TV.pdf",
);
const social = readFileSync(socialPath);
const sha = createHash("sha256").update(social).digest("hex");

const db = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await db.connect();
try {
  await db.query("begin");
  await db.query("set transaction read only");
  const originals = await db.query(
    `select id, filename, byte_size, curriculum_file_id, range_start, range_end, content_sha256, created_at
     from public.tutor_knowledge_originals
     where content_sha256 = $1 or filename ilike '%Social-Studies-Section-7%'
     order by created_at desc
     limit 20`,
    [sha],
  );
  const files = await db.query(
    `select id, filename, byte_size, status, page_count, content_sha256, storage_path, created_at, created_by
     from public.tutor_curriculum_files
     where content_sha256 = $1 or filename ilike '%Social-Studies-Section-7%'
     order by created_at desc
     limit 20`,
    [sha],
  );
  await db.query("rollback");
  console.log(JSON.stringify({
    readOnly: true,
    socialSha: sha,
    socialBytes: social.length,
    originals: originals.rows,
    curriculumFiles: files.rows,
  }, null, 2));
} finally {
  await db.end();
}
