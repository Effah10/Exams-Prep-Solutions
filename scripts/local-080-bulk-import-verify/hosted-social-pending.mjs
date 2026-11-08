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
const mathPath = path.join(
  process.env.USERPROFILE || "",
  "Downloads",
  "AI Tutor Source Documents",
  "EPS Core Mathematics Teaching Pack 01_ Linear Equations in One Variable (1).pdf",
);
const social = readFileSync(socialPath);
const math = readFileSync(mathPath);
const socialSha = createHash("sha256").update(social).digest("hex");
const mathSha = createHash("sha256").update(math).digest("hex");

const db = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
await db.connect();
try {
  await db.query("begin");
  await db.query("set transaction read only");
  const curriculum = await db.query(
    `select id, filename, byte_size, status, page_count, content_sha256, storage_path, created_at, created_by
     from public.tutor_curriculum_files
     where filename ilike $1
        or filename ilike $2
        or content_sha256 = $3
        or content_sha256 = $4
        or byte_size = $5
        or byte_size = $6
     order by created_at desc
     limit 40`,
    [
      "%Social-Studies-Section-7%",
      "%Linear Equations%",
      socialSha,
      mathSha,
      social.length,
      math.length,
    ],
  );
  const originals = await db.query(
    `select id, filename, byte_size, content_sha256, curriculum_file_id, range_start, range_end, created_at
     from public.tutor_knowledge_originals
     where filename ilike $1
        or filename ilike $2
        or content_sha256 = $3
        or content_sha256 = $4
        or byte_size = $5
        or byte_size = $6
     order by created_at desc
     limit 40`,
    [
      "%Social-Studies-Section-7%",
      "%Linear Equations%",
      socialSha,
      mathSha,
      social.length,
      math.length,
    ],
  );
  const recentPending = await db.query(
    `select id, filename, byte_size, status, content_sha256, storage_path, created_at
     from public.tutor_curriculum_files
     where status in ('pending', 'uploading', 'ready')
       and created_at > now() - interval '2 days'
     order by created_at desc
     limit 30`,
  );
  await db.query("rollback");
  console.log(JSON.stringify({
    readOnly: true,
    socialSha,
    socialBytes: social.length,
    mathSha,
    mathBytes: math.length,
    curriculum: curriculum.rows,
    originals: originals.rows,
    recentPending: recentPending.rows,
  }, null, 2));
} finally {
  await db.end();
}
