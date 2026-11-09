import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const src = readFileSync(resolve("src/lib/content/ghana-wassce-catalogue.ts"), "utf8");
const slugs = [...src.matchAll(/slug: "([^"]+)"/g)].map((m) => m[1]);
const list = slugs.map((slug) => `  '${slug}'`).join(",\n");
const sql = `-- Migration 082: activate established Ghana WASSCE catalogue subjects for admin and tutor use.
-- Forward-only. Does not rewrite migration 081. Activates only canonical catalogue slugs.
-- Does not create topics, questions or exam papers. Active does not imply published exam content.

update public.subjects
set is_active = true
where slug in (
${list}
)
and is_active is distinct from true;
`;

const out = resolve("supabase/migrations/20261109140000_082_activate_ghana_wassce_subjects.sql");
writeFileSync(out, sql);
console.log(JSON.stringify({ count: slugs.length, path: out }, null, 2));
