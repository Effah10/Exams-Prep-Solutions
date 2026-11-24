import { readFileSync, writeFileSync } from "fs";
import { extractPaperDocx } from "../src/lib/import/docx/index.ts";
import { workingFromExtracted } from "../src/lib/import/batch-rules.ts";

const BATCH = "0d375f82-dafa-4e5f-ada0-e0dbb6a66e06";
const buf = readFileSync("tmp/COMPLETE-2025-local.docx");
const out = extractPaperDocx(buf);
if (out.status !== "ok") throw new Error(JSON.stringify(out));
const obj = out.result.sections.find((s) => s.kind === "objective");
if (obj?.kind !== "objective") throw new Error("objective section missing");

function sqlLiteral(value) {
  return `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`;
}

const lines = [];
lines.push("begin;");
lines.push("select set_config('eps.import_item_internal', '1', true);");
lines.push("do $patch$");
lines.push("declare");
lines.push("  v_id uuid;");
lines.push("begin");

for (const n of [41, 45]) {
  const q = obj.extraction.questions.find((x) => x.sourceNumber === n);
  if (!q) throw new Error(`missing ${n}`);
  const working = workingFromExtracted(q);
  lines.push(`  -- objective Q${n}`);
  lines.push(`  select id into v_id from public.import_batch_items`);
  lines.push(`   where batch_id = '${BATCH}'::uuid and item_kind = 'objective' and source_number = ${n}`);
  lines.push(`     and review_state = 'pending' and saved_question_id is null for update;`);
  lines.push(`  if v_id is null then raise exception 'missing objective Q%', ${n}; end if;`);
  lines.push(`  update public.import_batch_items set`);
  lines.push(`    extracted = ${sqlLiteral(q)},`);
  lines.push(`    working = (coalesce(working, '{}'::jsonb) - 'options' - 'correctOptionLabel' - 'explanation' - 'questionText') || ${sqlLiteral(working)},`);
  lines.push(`    warnings = ${sqlLiteral(q.warnings)},`);
  lines.push(`    answer_candidate = ${sqlLiteral(q.answer)},`);
  lines.push(`    answer_confirmed = false,`);
  lines.push(`    resolved_warnings = '[]'::jsonb,`);
  lines.push(`    review_state = 'pending'`);
  lines.push(`  where id = v_id;`);
}

// Preserve part-only source structure: clear invented root labels ("3","4",…).
lines.push(`  update public.import_batch_items`);
lines.push(`     set working = jsonb_set(working, '{prompt}', '""'::jsonb, true),`);
lines.push(`         extracted = jsonb_set(coalesce(extracted, '{}'::jsonb), '{prompt}', '""'::jsonb, true)`);
lines.push(`   where batch_id = '${BATCH}'::uuid`);
lines.push(`     and item_kind = 'theory'`);
lines.push(`     and review_state = 'pending'`);
lines.push(`     and saved_question_id is null`);
lines.push(`     and coalesce(working->>'prompt','') ~ '^\\d{1,3}[.)]?$';`);

lines.push("end;");
lines.push("$patch$;");
lines.push("commit;");
lines.push("");
lines.push("select source_number, item_kind, working->>'correctOptionLabel' as ans,");
lines.push("       left(coalesce(working->>'prompt', working->>'questionText'),50) as text,");
lines.push("       (select string_agg(o->>'label','') from jsonb_array_elements(coalesce(working->'options','[]'::jsonb)) o) as opts,");
lines.push("       jsonb_array_length(coalesce(warnings,'[]'::jsonb)) as warn_n");
lines.push(`from import_batch_items where batch_id='${BATCH}'::uuid`);
lines.push("  and ((item_kind='objective' and source_number in (41,45))");
lines.push("    or (item_kind='theory' and source_number in (3,4,5,6,7,8)))");
lines.push("order by item_kind, source_number;");

writeFileSync("tmp/apply-complete-q41-q45-theory-roots.sql", lines.join("\n"));
console.log("wrote tmp/apply-complete-q41-q45-theory-roots.sql");
