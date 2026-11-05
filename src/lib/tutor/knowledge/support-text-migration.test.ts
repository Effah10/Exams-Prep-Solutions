/**
 * Contract checks for migration 077: revision-bound supportText via search RPC only.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const migration = path.join(root, "supabase/migrations/20261105120000_077_tutor_search_support_text.sql");

test("migration 077 adds supportText through the approved scope search RPC only", () => {
  const sql = fs.readFileSync(migration, "utf8");
  assert.match(sql, /create or replace function public\.student_tutor_search_scope/);
  assert.match(sql, /'supportText',\s*packed\.body_text/);
  assert.match(sql, /version\.status = 'approved'/);
  assert.match(sql, /grant execute on function public\.student_tutor_search_scope/);
  assert.match(sql, /to service_role/);
  assert.doesNotMatch(sql, /grant (select|all) on table public\.tutor_knowledge_sections/i);
  assert.match(sql, /create or replace function public\.tutor_knowledge_excerpt/);
});

test("student tutor server still never selects section tables directly", () => {
  const server = fs.readFileSync(path.join(root, "src/lib/tutor/student/server.ts"), "utf8");
  assert.equal(server.includes('from("tutor_knowledge_sections")'), false);
  assert.match(server, /realignTutorPassageExcerpts/);
  assert.match(server, /student_tutor_search_scope/);
});
