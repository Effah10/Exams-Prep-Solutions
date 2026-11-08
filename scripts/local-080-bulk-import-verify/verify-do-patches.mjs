/**
 * Re-run the hardened 080 dynamic DO patches against local Postgres and assert
 * the expected function bodies contain tutor_resource_kind_allowed.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const sqlPath = path.join(root, "supabase", "migrations", "20261108120000_080_tutor_bulk_import_limits.sql");
const sql = fs.readFileSync(sqlPath, "utf8");
const embed = sql.slice(sql.indexOf("do $embed$"), sql.indexOf("$embed$;") + "$embed$;".length);
const convert = sql.slice(sql.indexOf("do $convert$"), sql.indexOf("$convert$;") + "$convert$;".length);
const databaseUrl = process.env.LOCAL_SUPABASE_DB_URL || "postgresql://postgres:postgres@127.0.0.1:55431/postgres";

const db = new pg.Client({ connectionString: databaseUrl });
await db.connect();
try {
  await db.query(embed);
  await db.query(convert);
  const match = await db.query(
    "select pg_get_functiondef('public.tutor_match_section_embeddings(text, text, uuid, text, text, integer, text, text, double precision[], double precision, integer)'::regprocedure) as def",
  );
  const list = await db.query(
    "select pg_get_functiondef('public.tutor_list_approved_embedding_chunks(text, text, uuid, text, text, text, text, integer, uuid, integer, integer)'::regprocedure) as def",
  );
  const conv = await db.query(
    "select pg_get_functiondef('public.admin_convert_tutor_workspace(uuid, text, uuid, text, text, text, text, text, text, text, text, jsonb, text)'::regprocedure) as def",
  );
  const oldGuard = "v_kind not in ('teaching_explanation', 'syllabus_objective')";
  const report = {
    matchHasAllowed: match.rows[0].def.includes("tutor_resource_kind_allowed"),
    matchLacksOldGuard: !match.rows[0].def.includes(oldGuard),
    listHasAllowed: list.rows[0].def.includes("tutor_resource_kind_allowed"),
    listLacksOldGuard: !list.rows[0].def.includes(oldGuard),
    convertHasAllowed: conv.rows[0].def.includes("tutor_resource_kind_allowed"),
  };
  console.log(JSON.stringify(report, null, 2));
  if (!Object.values(report).every(Boolean)) process.exit(1);
} finally {
  await db.end();
}
