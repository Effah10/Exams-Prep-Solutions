import fs from "node:fs";
import path from "node:path";
import pg from "pg";

const batchId = "0d375f82-dafa-4e5f-ada0-e0dbb6a66e06";
const client = new pg.Client({
  connectionString: "postgresql://postgres:postgres@127.0.0.1:55431/postgres",
});
await client.connect();

const batch = await client.query(
  `select id::text, source_filename, storage_path, status,
          summary->>'objectiveQuestions' as obj,
          summary->>'theoryQuestions' as theory
   from import_batches where id = $1`,
  [batchId],
);
console.log("BATCH", batch.rows[0] ?? null);

const counts = await client.query(
  `select coalesce(item_kind,'null') as kind, count(*)::int as n
   from import_batch_items where batch_id = $1 group by 1 order by 1`,
  [batchId],
);
console.log("COUNTS", counts.rows);

const theory = await client.query(
  `select source_number, sequence, review_state,
          left(coalesce(working->>'prompt', working->>'questionText', ''), 160) as text,
          jsonb_array_length(coalesce(warnings,'[]'::jsonb)) as warn_n,
          coalesce(warnings,'[]'::jsonb) as warnings
   from import_batch_items
   where batch_id = $1 and item_kind = 'theory'
   order by sequence`,
  [batchId],
);
console.log("THEORY_ITEMS", JSON.stringify(theory.rows, null, 2));

const sections = await client.query(
  `select kind, ordinal, source_label, source_title,
          left(coalesce(detected::text,''), 300) as detected
   from import_batch_sections where batch_id = $1 order by ordinal`,
  [batchId],
);
console.log("SECTIONS", sections.rows);

await client.end();

// locate docx
const roots = [
  process.cwd(),
  path.join(process.cwd(), "tmp"),
  path.join(process.cwd(), "scripts"),
  path.join(process.cwd(), "fixtures"),
];
const found = [];
function walk(dir, depth = 0) {
  if (depth > 5 || found.length >= 10) return;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === ".git" || entry.name === ".next") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, depth + 1);
    else if (/complete.*2025.*\.docx$/i.test(entry.name) || /COMPLETE 2025\.docx$/i.test(entry.name)) {
      found.push(full);
    }
  }
}
for (const root of roots) walk(root);
console.log("DOCX_CANDIDATES", found);
