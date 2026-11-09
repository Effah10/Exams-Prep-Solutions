import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { GHANA_WASSCE_CATALOGUE } from "../../content/ghana-wassce-catalogue.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const migrationPath = path.join(root, "supabase/migrations/20261109120000_081_ghana_wassce_subject_catalogue.sql");

test("migration 081 inserts every non-core catalogue slug without renaming Phase One cores", () => {
  const sql = fs.readFileSync(migrationPath, "utf8");
  assert.match(sql, /on conflict \(slug\) do nothing/i);
  assert.match(sql, /where slug = 'english-language'/i);
  assert.match(sql, /where slug = 'mathematics'/i);
  assert.doesNotMatch(sql, /'Mathematics \(Core\)'/);

  const existing = new Set(["english-language", "mathematics", "integrated-science", "social-studies"]);
  for (const entry of GHANA_WASSCE_CATALOGUE) {
    if (existing.has(entry.slug)) continue;
    assert.match(sql, new RegExp(`'${entry.canonicalName.replace(/[()]/g, "\\$&")}'`));
    assert.match(sql, new RegExp(`'${entry.slug}'`));
  }
  assert.match(sql, /'Economics'/);
  assert.match(sql, /'Government'/);
  assert.match(sql, /'Chemistry'/);
  assert.match(sql, /'Mathematics \(Elective\)'/);
  assert.match(sql, /'mathematics-elective'/);
  const valuesBlock = sql.slice(sql.indexOf("values"), sql.indexOf("on conflict"));
  assert.doesNotMatch(valuesBlock, /'english-language'/);
  assert.doesNotMatch(valuesBlock, /'mathematics',/);
  assert.doesNotMatch(valuesBlock, /'additional-mathematics'/);
  assert.doesNotMatch(valuesBlock, /'elective-mathematics'/);
  // Inactive so listPublicSubjects does not advertise empty electives as learning subjects.
  assert.match(valuesBlock, /false,\s*\n\s*\d+/);
  assert.doesNotMatch(valuesBlock, /,\s*\n\s*true,\s*\n\s*\d+/);
});

test("migration 081 is idempotent by slug and keeps a single Mathematics Elective row", () => {
  const sql = fs.readFileSync(migrationPath, "utf8");
  const slugs = [...sql.matchAll(/^\s*'([a-z0-9-]+)',\s*$/gm)].map((match) => match[1]);
  assert.equal(new Set(slugs).size, slugs.length);
  assert.equal(slugs.filter((slug) => slug.includes("math")).length, 1);
  assert.equal(slugs.includes("mathematics-elective"), true);
  assert.match(sql, /on conflict \(slug\) do nothing/i);
});
