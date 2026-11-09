import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { GHANA_WASSCE_CATALOGUE } from "../../content/ghana-wassce-catalogue.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const migrationPath = path.join(root, "supabase/migrations/20261109140000_082_activate_ghana_wassce_subjects.sql");

test("migration 082 activates every Ghana WASSCE catalogue slug without rewriting 081", () => {
  const sql = fs.readFileSync(migrationPath, "utf8");
  assert.match(sql, /set is_active = true/i);
  assert.match(sql, /is_active is distinct from true/i);
  assert.doesNotMatch(sql, /insert into public\.subjects/i);
  for (const entry of GHANA_WASSCE_CATALOGUE) {
    assert.match(sql, new RegExp(`'${entry.slug}'`));
  }
  assert.match(sql, /'economics'/);
  assert.match(sql, /'government'/);
  assert.match(sql, /'chemistry'/);
});
