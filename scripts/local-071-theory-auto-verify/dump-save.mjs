import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const pg = createRequire(path.join(root, "scripts", "local-016-ticket-reads-verify", "package.json"))("pg");
const db = new pg.Client({ connectionString: process.env.LOCAL_SUPABASE_DB_URL || "postgresql://postgres:postgres@127.0.0.1:55422/postgres" });
await db.connect();
const def = await db.query("select pg_get_functiondef('public.admin_save_theory_assessment_question(uuid,uuid,jsonb,text,bigint)'::regprocedure) as d");
fs.writeFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "save-fn.sql"), def.rows[0].d);
console.log("wrote", def.rows[0].d.length);
await db.end();
