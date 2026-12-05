import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs";

const pg = createRequire(path.join(process.cwd(), "scripts/local-016-ticket-reads-verify/package.json"))("pg");
const result = JSON.parse(fs.readFileSync("tmp/verify-q9-separate-import.json", "utf8"));
const db = new pg.Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres" });
await db.connect();
const q3 = await db.query(
  `select id::text, working from import_batch_items where batch_id = $1 and source_number = 3`,
  [result.separateBatchId],
);
const working = q3.rows[0].working;
working.assets = [
  {
    id: "fd067dcc-29ff-417a-953b-377d3663e8b3",
    paragraph: 19,
    role: "question",
    alt: "Replacement figure for Q3 circuit",
    mime: "image/png",
    sourcePath: "staff-replacement.png",
    storagePath: `${result.separateBatchId}/assets/fd067dcc-29ff-417a-953b-377d3663e8b3.png`,
    recovered: false,
    staffReplacement: true,
  },
];
await db.query("begin");
await db.query(`select set_config('eps.import_item_internal', '1', true)`);
await db.query(`update import_batch_items set working = $2::jsonb, updated_at = now() where id = $1`, [
  q3.rows[0].id,
  JSON.stringify(working),
]);
await db.query("commit");
console.log(JSON.stringify(working.assets, null, 2));
await db.end();
