import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const db = new pg.Client({
  connectionString:
    process.env.EPS_LOCAL_SUPABASE_DB_URL ||
    process.env.LOCAL_SUPABASE_DB_URL ||
    "postgresql://postgres:postgres@127.0.0.1:55431/postgres",
});
await db.connect();
const def = (
  await db.query(`select pg_get_functiondef('public.admin_publish_import_paper(uuid)'::regprocedure) as def`)
).rows[0].def;
fs.writeFileSync(path.join(root, "scripts/local-094-095-verify/publish-def.sql"), def);
console.log("wrote", def.length, "chars");
console.log("has review_state", /review_state/.test(def));
console.log("has <> saved", /review_state\s*<>\s*'saved'/.test(def));
await db.end();
