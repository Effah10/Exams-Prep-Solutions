import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const migrationsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations");

type FunctionState = { body: string; file: string; lockTimeout: boolean };

/**
 * SQLSTATE class 40 (transaction rollback: 40001 serialization_failure, 40P01 deadlock_detected, ...)
 * tells PostgREST the transaction is safe to retry. A deterministic business error raised with it
 * makes PostgREST retry forever, so business errors must use P0001 or another non-retryable code.
 */
const RETRYABLE_RAISE =
  /errcode\s*=\s*'(?:40[0-9A-Z]{3}|serialization_failure|deadlock_detected|transaction_rollback|transaction_integrity_constraint_violation|statement_completion_unknown)'|raise\s+sqlstate\s+'40|raise\s+(?:exception\s+)?(?:serialization_failure|deadlock_detected|transaction_rollback)\b/i;

const FUNCTION_DEF =
  /create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?(\w+)\s*\(([\s\S]*?)\$(\w*)\$([\s\S]*?)\$\3\$/gi;
const LOCK_TIMEOUT_ALTER = /alter\s+function\s+(?:public\.)?(\w+)\s*\([^;]*?\)\s*set\s+lock_timeout\b/gi;

function migrationFiles() {
  return fs.readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort();
}

/** Replays migrations in order: the last definition of each function is what the database runs. */
function effectiveFunctions() {
  const functions = new Map<string, FunctionState>();
  for (const file of migrationFiles()) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
    const events: { index: number; apply: () => void }[] = [];
    for (const match of sql.matchAll(FUNCTION_DEF)) {
      const [, name, header, , body] = match;
      events.push({
        index: match.index ?? 0,
        apply: () => functions.set(name.toLowerCase(), { body, file, lockTimeout: /set\s+lock_timeout\b/i.test(header) }),
      });
    }
    for (const match of sql.matchAll(LOCK_TIMEOUT_ALTER)) {
      const name = match[1].toLowerCase();
      events.push({
        index: match.index ?? 0,
        apply: () => {
          const current = functions.get(name);
          if (current) current.lockTimeout = true;
        },
      });
    }
    events.sort((a, b) => a.index - b.index).forEach((event) => event.apply());
  }
  return functions;
}

test("the retryable SQLSTATE scanner detects the superseded 023 conflict code", () => {
  const legacy = fs.readFileSync(path.join(migrationsDir, "20260930180000_023_question_import.sql"), "utf8");
  assert.match(legacy, RETRYABLE_RAISE);
  assert.doesNotMatch("raise exception 'IMPORT_CONFLICT' using errcode = 'P0001';", RETRYABLE_RAISE);
  assert.match("raise exception 'X' using errcode = '40P01';", RETRYABLE_RAISE);
  assert.match("raise exception 'X' using errcode = 'serialization_failure';", RETRYABLE_RAISE);
  assert.match("raise sqlstate '40001';", RETRYABLE_RAISE);
});

test("no current database function raises a retryable SQLSTATE (class 40)", () => {
  const offenders = [...effectiveFunctions()]
    .filter(([, state]) => RETRYABLE_RAISE.test(state.body))
    .map(([name, state]) => `${name} (${state.file})`);
  assert.deepEqual(offenders, []);
});

test("Import Centre stale-edit conflicts use non-retryable P0001", () => {
  const functions = effectiveFunctions();
  for (const name of ["admin_update_import_batch_item", "admin_resolve_import_item_warning"]) {
    const state = functions.get(name);
    assert.ok(state, `${name} is defined`);
    assert.match(state.body, /raise exception 'IMPORT_CONFLICT' using errcode = 'P0001'/);
  }
});

test("every Import Centre RPC that takes row locks has a lock_timeout after its last definition", () => {
  const missing = [...effectiveFunctions()]
    .filter(([name, state]) => name.startsWith("admin_") && name.includes("import") && /\bfor\s+update\b/i.test(state.body))
    .filter(([, state]) => !state.lockTimeout)
    .map(([name]) => name);
  assert.deepEqual(missing, []);
});

test("every AI theory marking RPC that takes row locks has a lock_timeout", () => {
  const functions = effectiveFunctions();
  const locking = [...functions]
    .filter(([name, state]) => name.includes("theory_ai") && /\bfor\s+(?:update|share)\b|theory_assessment_attempt\([^)]*,\s*true\)/i.test(state.body));
  assert.deepEqual(
    locking.map(([name]) => name).sort(),
    ["admin_accept_theory_ai_suggestion", "admin_begin_theory_ai_run", "admin_dismiss_theory_ai_suggestion", "theory_ai_complete_run"],
  );
  assert.deepEqual(locking.filter(([, state]) => !state.lockTimeout).map(([name]) => name), []);
});

test("AI grading authority requires an approval revision that matches the point's content", () => {
  const functions = effectiveFunctions();
  for (const name of ["theory_ai_authority", "theory_ai_question_state"]) {
    const state = functions.get(name);
    assert.ok(state, `${name} is defined`);
    assert.match(state.body, /mp\.approved_revision\s*=\s*public\.theory_marking_point_revision\(/);
  }
  const guard = functions.get("theory_marking_points_approval_guard");
  assert.ok(guard, "approval guard is defined");
  assert.doesNotMatch(guard.body, /current_setting\s*\(/i, "approval must not depend on a caller-settable session flag");
});

test("no migration after the approval guard grants clients write access to approval columns", () => {
  const files = migrationFiles();
  const guardIndex = files.findIndex((file) => /create trigger theory_marking_points_approval_guard\b/.test(fs.readFileSync(path.join(migrationsDir, file), "utf8")));
  assert.ok(guardIndex >= 0, "approval guard migration exists");
  const tableWrite = /grant\s+[^;]*\b(?:all|insert|update)\b(?![^;]*\()[^;]*\bon\s+(?:table\s+)?public\.theory_marking_points\b[^;]*\bto\b[^;]*\b(?:authenticated|anon|public)\b/i;
  const approvalColumns = /grant\s+[^;]*\b(?:insert|update)\s*\([^)]*\bapproved_(?:by|at|revision)\b[^;]*\bon\s+(?:table\s+)?public\.theory_marking_points\b/i;
  const offenders = files.slice(guardIndex).filter((file) => {
    const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
    return tableWrite.test(sql) || approvalColumns.test(sql);
  });
  assert.deepEqual(offenders, []);
});
