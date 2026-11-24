import { execFileSync } from "child_process";
import { parseTheoryWorking } from "../src/lib/import/theory-stage.ts";
import { theorySuggestionRevision } from "../src/lib/import/theory-review-status.ts";

const BATCH = "ca7836a0-3f94-4f56-818a-9c48ad18bb20";
const rowsJson = execFileSync(
  "docker",
  [
    "exec",
    "supabase_db_eps-local-isolated",
    "psql",
    "-U",
    "postgres",
    "-d",
    "postgres",
    "-t",
    "-A",
    "-c",
    `select json_agg(json_build_object('id', id, 'source_number', source_number, 'working', working, 'review_state', review_state)) from import_batch_items where batch_id='${BATCH}' and item_kind='theory';`,
  ],
  { encoding: "utf8" },
).trim();
const rows = JSON.parse(rowsJson || "[]");

const statements = ["begin;", "select set_config('eps.import_item_internal', '1', true);"];
for (const row of rows) {
  const tree = parseTheoryWorking(row.working);
  const revision = theorySuggestionRevision(tree, "root").replace(/'/g, "''");
  if (row.review_state === "saved" && tree.approvals.root?.by) {
    statements.push(`
update import_batch_items
set working = jsonb_set(
  working,
  '{approvals,root}',
  jsonb_build_object(
    'by', working->'approvals'->'root'->>'by',
    'at', coalesce(working->'approvals'->'root'->>'at', now()::text),
    'revision', '${revision}'
  ),
  true
),
updated_at = now()
where id = '${row.id}'::uuid;
`);
  }
}
statements.push("commit;");
execFileSync(
  "docker",
  ["exec", "-i", "supabase_db_eps-local-isolated", "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"],
  { input: statements.join("\n"), stdio: ["pipe", "inherit", "inherit"] },
);
console.log("refreshed saved approvals", rows.filter((r) => r.review_state === "saved").map((r) => r.source_number));
