/** Re-applies migration 030 to the running harness database. */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..", "..");
const deps = path.resolve(__dirname, "..", "local-016-ticket-reads-verify");
const pg = createRequire(path.join(deps, "package.json"))("pg");

const file = process.argv[2] ?? "20261002190000_030_exam_paper_publication.sql";
const db = new pg.Client({ connectionString: "postgres://postgres:postgres@127.0.0.1:55457/eps_026" });
await db.connect();
await db.query(fs.readFileSync(path.join(root, "supabase", "migrations", file), "utf8"));
await db.end();
console.log("applied", file);
