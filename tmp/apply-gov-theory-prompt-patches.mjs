import { readFileSync, writeFileSync } from "fs";
import { execFileSync } from "child_process";

const BATCH = "ca7836a0-3f94-4f56-818a-9c48ad18bb20";
const patches = JSON.parse(readFileSync("tmp/gov-theory-prompt-patches.json", "utf8"));

function esc(literal) {
  return String(literal).replace(/'/g, "''");
}

const statements = [
  "begin;",
  "select set_config('eps.import_item_internal', '1', true);",
];

for (const patch of patches) {
  const prompt = esc(patch.cleanPrompt);
  const lead = patch.leadIn ? esc(patch.leadIn) : null;
  statements.push(`
do $patch$
declare
  v_item public.import_batch_items%rowtype;
  v_working jsonb;
  v_extracted jsonb;
  v_suggestion jsonb;
  v_heading jsonb;
begin
  select * into v_item
  from public.import_batch_items
  where batch_id = '${BATCH}'::uuid
    and item_kind = 'theory'
    and source_number = ${Number(patch.sourceNumber)}
  for update;
  if not found then
    raise exception 'missing theory Q%', ${Number(patch.sourceNumber)};
  end if;

  v_working := v_item.working;
  v_extracted := v_item.extracted;
  v_working := jsonb_set(v_working, '{prompt}', to_jsonb('${prompt}'::text), true);
  v_extracted := jsonb_set(v_extracted, '{prompt}', to_jsonb('${prompt}'::text), true);

  v_suggestion := coalesce(v_working -> 'suggestion', '{}'::jsonb);
  ${
    lead
      ? `
  v_heading := jsonb_build_object(
    'kind', 'heading',
    'text', '${lead}',
    'paragraph', coalesce((v_suggestion -> 'heading' ->> 'paragraph')::int, 0),
    'listLabel', null,
    'unsupported', '[]'::jsonb
  );
  if v_suggestion -> 'heading' is null
     or coalesce(v_suggestion -> 'heading' ->> 'text', '') = ''
     or position(lower(coalesce(v_suggestion -> 'heading' ->> 'text', '')) in lower('${lead}')) = 0 then
    v_suggestion := jsonb_set(v_suggestion, '{heading}', v_heading, true);
  end if;
  v_working := jsonb_set(v_working, '{suggestion}', v_suggestion, true);
  v_extracted := jsonb_set(v_extracted, '{suggestion}', v_suggestion, true);
  `
      : ""
  }

  -- Pending items: drop stale root approval that baked answer prose into the prompt revision.
  if v_item.review_state is distinct from 'saved' and v_working -> 'approvals' ? 'root' then
    v_working := jsonb_set(v_working, '{approvals}', '{}'::jsonb, true);
  end if;

  update public.import_batch_items
  set working = v_working,
      extracted = v_extracted,
      updated_at = now()
  where id = v_item.id;

  if v_item.saved_question_id is not null then
    update public.questions
    set question_text = '${prompt}'
    where id = v_item.saved_question_id
      and status = 'draft'
      and question_type = 'theory';
  end if;
end;
$patch$;
`);
}

statements.push("commit;");
writeFileSync("tmp/apply-gov-theory-prompt-patches.sql", statements.join("\n"));
execFileSync(
  "docker",
  ["exec", "-i", "supabase_db_eps-local-isolated", "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"],
  { input: statements.join("\n"), stdio: ["pipe", "inherit", "inherit"] },
);
console.log("patched", patches.length, "theory items");
