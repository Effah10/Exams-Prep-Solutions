/**
 * Generates migration 081 from GHANA_WASSCE_CATALOGUE.
 * Preserves the four existing Phase One subject rows by slug (on conflict do nothing).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const src = readFileSync(resolve("src/lib/content/ghana-wassce-catalogue.ts"), "utf8");
const entries = [...src.matchAll(/\{ slug: "([^"]+)", canonicalName: "([^"]+)", isCore: (true|false)/g)].map((m, i) => ({
  slug: m[1],
  name: m[2],
  isCore: m[3] === "true",
  order: i + 1,
}));

const existing = new Set(["english-language", "mathematics", "integrated-science", "social-studies"]);
const inserts = entries.filter((e) => !existing.has(e.slug));

function sqlString(value) {
  return `'${value.replace(/'/g, "''")}'`;
}

const values = inserts
  .map(
    (e) => `  (
    gen_random_uuid(),
    ${sqlString(e.name)},
    ${sqlString(e.slug)},
    'Ghana WASSCE catalogue subject for admin classification and learning content.',
    ${e.isCore},
    false,
    ${e.order}
  )`,
  )
  .join(",\n");

const sql = `-- Migration 081: ensure Ghana WASSCE system subjects exist for Tutor sources admin classification.
-- Idempotent by slug. Preserves the four existing Phase One subject IDs and names.
-- New rows are inactive so public/student discovery keeps treating them as catalogue-only
-- until learning content is intentionally published. Admin listSubjects(true) still loads them.
-- Does not change student tutor pilot allowlisting or create topics/questions.

insert into public.subjects (id, name, slug, description, is_core, is_active, display_order)
values
${values}
on conflict (slug) do nothing;

-- Keep core display order stable for the existing Phase One rows without renaming them.
update public.subjects set display_order = 1, is_core = true where slug = 'english-language';
update public.subjects set display_order = 2, is_core = true where slug = 'mathematics';
update public.subjects set display_order = 3, is_core = true where slug = 'integrated-science';
update public.subjects set display_order = 4, is_core = true where slug = 'social-studies';
`;

const out = resolve("supabase/migrations/20261109120000_081_ghana_wassce_subject_catalogue.sql");
writeFileSync(out, sql);
console.log(JSON.stringify({ catalogue: entries.length, insert: inserts.length, path: out }, null, 2));
